"use strict";
/**
 * Z-Library source for VyseTV (LNReader-compatible novel plugin).
 * Contract: popular(page) / search(query, page) / parseNovel(path) / parseChapter(path).
 * Path format we hand back: /book/<id>/<hash>/<slug>
 * The hash lets parseNovel reach the app API; if it is "-" we fall back to the web page.
 */

const SITE = "https://z-library.bz";
const API_HOSTS = [
  "https://z-lib.gl",
  "https://z-library.sk",
  "https://z-lib.fm",
  "https://z-library.bz"
];
const UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const FILE_RE = /\.(epub|pdf|mobi|azw3|fb2|djvu|txt)$/i;

function headers(extra) {
  const h = {
    "User-Agent": UA,
    "Accept": "application/json, text/html;q=0.9, */*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9"
  };
  if (extra) Object.assign(h, extra);
  return h;
}

async function fetchText(url, opts) {
  opts = opts || {};
  const init = {
    method: opts.method || "GET",
    headers: headers(opts.headers),
    body: opts.body || null,
    redirect: "follow"
  };
  const doFetch = typeof fetchApi === "function" ? fetchApi : fetch;
  const res = await doFetch(url, init);
  const text = await res.text();
  return {
    ok: res.ok !== false && (!res.status || res.status < 400),
    status: res.status || 200,
    text: text,
    url: res.url || url
  };
}

function dec(s) {
  return String(s || "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'").replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
}

function strip(html) {
  return dec(String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s{2,}/g, " ")
    .trim();
}

function parseList(html) {
  const out = [];
  const seen = {};
  const re = /\/book\/([A-Za-z0-9]+)\/([^"?#]+)[\s\S]{0,1200}?alt="([^"]*)"/g;
  let m;
  while ((m = re.exec(html)) && out.length < 40) {
    const id = m[1];
    const slug = m[2];
    if (seen[id]) continue;
    seen[id] = true;
    const block = html.slice(m.index, m.index + 1200);
    const cov = block.match(/https:\/\/[^"'\s)]*covers\d+\/[^"'\s)]+\.(?:jpe?g|png|webp)/i);
    const alt = dec(m[3]);
    const parts = alt.split(" \u2014 ");
    out.push({
      name: (parts[1] || alt || slug).trim(),
      path: "/book/" + id + "/-/" + slug,
      cover: cov ? cov[0] : "",
      author: (parts[0] || "").trim()
    });
  }
  return out;
}

async function apiSearch(host, query) {
  const body = "message=" + encodeURIComponent(query) +
    "&order=popular&page=1&limit=30" +
    "&extensions[]=EPUB&extensions[]=PDF&extensions[]=MOBI&extensions[]=AZW3&extensions[]=FB2";
  const r = await fetchText(host + "/eapi/book/search", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body
  });
  if (!r.ok || r.text.charAt(0) === "<") throw new Error("api search failed");
  const j = JSON.parse(r.text);
  const books = (j && j.books) || [];
  return books.map(function (b) {
    const slug = (b.href || "").split("/").pop() || "book.html";
    return {
      name: dec(b.title || slug),
      path: "/book/" + b.id + "/" + (b.hash || "-") + "/" + slug,
      cover: b.cover || "",
      author: dec(b.author || "")
    };
  });
}

async function popular(page) {
  page = page || 1;
  try {
    const r = await fetchText(SITE + "/popular?page=" + page);
    const list = parseList(r.text);
    if (list.length) return list;
  } catch (e) {}
  return search("bestseller", page);
}

async function search(query, page) {
  page = page || 1;
  for (let i = 0; i < API_HOSTS.length; i++) {
    try {
      const list = await apiSearch(API_HOSTS[i], query);
      if (list.length) return list;
    } catch (e) {}
  }
  const r = await fetchText(SITE + "/s/?q=" + encodeURIComponent(query) + "&page=" + page);
  return parseList(r.text);
}

async function bookMeta(id, hash) {
  for (let i = 0; i < API_HOSTS.length; i++) {
    const host = API_HOSTS[i];
    try {
      const r = await fetchText(host + "/eapi/book/" + id + "/" + hash + "?switchLanguage=en");
      if (!r.ok || r.text.charAt(0) === "<") continue;
      const j = JSON.parse(r.text);
      const b = j.book || j;
      const file = j.file || b.file || {};
      const dl = file.download || file.full || file.url || "";
      return {
        host: host,
        name: dec(b.title || ""),
        author: dec(b.author || ""),
        cover: b.cover || "",
        summary: strip(b.description || b.summary || ""),
        ext: (file.extension || b.extension || "").toLowerCase(),
        size: file.filesize || "",
        download: dl
      };
    } catch (e) {}
  }
  return null;
}

async function parseNovel(novelPath) {
  const p = String(novelPath || "");
  const m = p.match(/\/book\/([A-Za-z0-9]+)(?:\/([^/]+))?(?:\/([^/?#]+))?/);
  const id = m && m[1];
  let hash = m && m[2] !== "-" ? m[2] : "";
  const slug = (m && m[3]) || "book";

  let meta = null;
  if (id && hash) meta = await bookMeta(id, hash);

  const pageUrl = SITE + "/book/" + id + "/" + slug;

  if (!meta) {
    let name = dec(slug.replace(/\.html?$/i, "").replace(/-/g, " "));
    let author = "";
    let cover = "";
    let summary = "";
    try {
      const r = await fetchText(pageUrl);
      const t = r.text.match(/property="og:title"\s+content="([^"]+)"/);
      const a = r.text.match(/property="og:description"\s+content="([^"]+)"/);
      const c = r.text.match(/property="og:image"\s+content="([^"]+)"/);
      if (t) name = dec(t[1]);
      if (a) summary = dec(a[1]);
      if (c) cover = c[1];
    } catch (e) {}
    const chapterPath = FILE_RE.test(pageUrl) ? pageUrl : pageUrl;
    return {
      name: name,
      author: author,
      cover: cover,
      summary: summary || "Z-Library book page. Use the link in the chapter to download the file.",
      status: "Unknown",
      genres: "",
      chapters: [{ name: "Open book page (download)", path: chapterPath }]
    };
  }

  const chapters = [];
  if (meta.download) {
    const label = [meta.ext ? meta.ext.toUpperCase() : "FILE", meta.size].filter(Boolean).join(" \u00b7 ");
    chapters.push({ name: "Download " + (label || "book"), path: meta.download });
  }
  chapters.push({ name: "Open book page", path: pageUrl });

  return {
    name: meta.name || dec(slug.replace(/-/g, " ")),
    author: meta.author || "",
    cover: meta.cover || "",
    summary: meta.summary || "Z-Library book. Download the file, then open it in your reader.",
    status: "Unknown",
    genres: "",
    chapters: chapters
  };
}

async function parseChapter(chapterPath) {
  const url = String(chapterPath || "");
  if (FILE_RE.test(url)) {
    const ext = (url.match(FILE_RE) || [])[1].toUpperCase();
    return (
      '<div style="line-height:1.6">' +
      "<p><strong>Z-Library file (" + ext + ")</strong></p>" +
      '<p><a href="' + url + '" target="_blank" rel="noreferrer">Tap to download / open</a></p>' +
      "<p>EPUB and PDF do not render inline here. Download it, then open it in your reader app.</p>" +
      "</div>"
    );
  }
  try {
    const r = await fetchText(url);
    const t = r.text.match(/property="og:title"\s+content="([^"]+)"/);
    const d = r.text.match(/property="og:description"\s+content="([^"]+)"/);
    const img = r.text.match(/property="og:image"\s+content="([^"]+)"/);
    let html = '<div style="line-height:1.6">';
    if (img) html += '<p><img src="' + img[1] + '" style="max-width:100%"></p>';
    if (t) html += "<h3>" + dec(t[1]) + "</h3>";
    if (d) html += "<p>" + dec(d[1]) + "</p>";
    html += '<p><a href="' + url + '" target="_blank" rel="noreferrer">Open on Z-Library</a></p></div>';
    return html;
  } catch (e) {
    return '<p><a href="' + url + '">Open on Z-Library</a></p>';
  }
}

module.exports = {
  id: "zlib",
  name: "Z-Library",
  site: SITE,
  lang: "en",
  version: "1.0.0",
  icon: "",
  popular: popular,
  search: search,
  parseNovel: parseNovel,
  parseChapter: parseChapter
};

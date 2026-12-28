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
const UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const FILE_RE = /\.(epub|pdf|mobi|azw3|fb2|djvu|txt)(?:$|\?|#)/i;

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
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function strip(html) {
  return dec(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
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
      path: "/

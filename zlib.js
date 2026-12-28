/**
 * Z-Library -> Nuvio provider
 * Promise-chain style on purpose: Hermes cannot run async/await inside plugins.
 * Endpoints used are Z-Library's own app API (/eapi), with an HTML fallback.
 */

var UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";

var HOSTS = [
  "https://z-lib.gl",
  "https://z-library.sk",
  "https://z-lib.fm",
  "https://z-library.bz",
  "https://z-lib.gs"
];

// Optional: TMDB v3 key. Improves title lookup if the TMDB page scrape gets blocked.
var TMDB_KEY = "";
// Optional: your own Z-Library session values, lifts anonymous limits on the download step.
var REMIX_USERID = "";
var REMIX_USERKEY = "";

var TIMEOUT = 12000;
var MAX_RESULTS = 8;

function baseHeaders(extra) {
  var h = {
    "User-Agent": UA,
    "Accept": "application/json, text/html;q=0.9, */*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9"
  };
  if (REMIX_USERID) h["remix-userid"] = REMIX_USERID;
  if (REMIX_USERKEY) h["remix-userkey"] = REMIX_USERKEY;
  if (extra) { for (var k in extra) h[k] = extra[k]; }
  return h;
}

function req(url, opts) {
  opts = opts || {};
  return new Promise(function (resolve, reject) {
    var done = false;
    var timer = setTimeout(function () {
      if (done) return;
      done = true;
      reject(new Error("timeout: " + url));
    }, opts.timeout || TIMEOUT);

    fetch(url, {
      method: opts.method || "GET",
      headers: baseHeaders(opts.headers),
      body: opts.body || null,
      redirect: "follow"
    }).then(function (res) {
      if (done) return;
      return res.text().then(function (text) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ status: res.status, ok: res.ok, text: text, url: res.url || url });
      });
    }).catch(function (e) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(e);
    });
  });
}

function getJson(url, opts) {
  return req(url, opts).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status + " " + url);
    if (r.text.charAt(0) === "<") throw new Error("challenge page instead of JSON");
    return JSON.parse(r.text);
  });
}

function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'").replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
}

function cleanTitle(t) {
  t = decodeEntities(t);
  t = t.replace(/\s*[|\u2014\u2013-]\s*The Movie Database.*$/i, "");
  t = t.replace(/\s*\(\d{4}\)\s*$/, "");
  return t.trim();
}

function fromImdb(imdbId, mediaType) {
  var url = "https://v3-cinemeta.strem.io/meta/" + (mediaType === "tv" ? "series" : "movie") + "/" + imdbId + ".json";
  return getJson(url).then(function (j) {
    var name = j && j.meta && j.meta.name;
    if (!name) throw new Error("no title from cinemeta");
    return { title: name, year: (j.meta.year || "").slice(0, 4) };
  });
}

function fromTmdbApi(tmdbId, mediaType) {
  if (!TMDB_KEY) return Promise.reject(new Error("no TMDB key set"));
  var url = "https://api.tmdb.org/3/" + (mediaType === "tv" ? "tv" : "movie") + "/" + tmdbId + "?api_key=" + TMDB_KEY;
  return getJson(url).then(function (j) {
    var title = j.title || j.name || j.original_title || j.original_name;
    if (!title) throw new Error("no title in TMDB payload");
    return { title: title, year: (j.release_date || j.first_air_date || "").slice(0, 4) };
  });
}

function fromTmdbPage(tmdbId, mediaType) {
  var url = "https://www.themoviedb.org/" + (mediaType === "tv" ? "tv" : "movie") + "/" + tmdbId;
  return req(url).then(function (r) {
    if (!r.ok) throw new Error("TMDB page HTTP " + r.status);
    var m = r.text.match(/property="og:title"\s+content="([^"]+)"/) ||
            r.text.match(/<title>([^<]+)<\/title>/);
    if (!m) throw new Error("no title in TMDB page");
    var title = cleanTitle(m[1]);
    if (!title || /^the movie database/i.test(title)) throw new Error("unusable title");
    var y = m[1].match(/\((\d{4})\)/);
    return { title: title, year: y ? y[1] : "" };
  });
}

function resolveTitle(id, mediaType) {
  if (/^tt\d+/.test(id)) return fromImdb(id, mediaType);
  return fromTmdbApi(id, mediaType).catch(function () {
    return fromTmdbPage(id, mediaType);
  });
}

function searchEapi(host, query) {
  var body = "message=" + encodeURIComponent(query) +
    "&order=popular&page=1&limit=20" +
    "&extensions[]=EPUB&extensions[]=PDF&extensions[]=MOBI&extensions[]=AZW3";
  return getJson(host + "/eapi/book/search", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body
  }).then(function (j) {
    var books = (j && j.books) || [];
    return books.map(function (b) {
      return {
        id: b.id,
        hash: b.hash || "",
        title: decodeEntities(b.title || ""),
        author: decodeEntities(b.author || ""),
        ext: (b.extension || "").toLowerCase(),
        size: b.filesize || "",
        pageUrl: b.href ? host + b.href : host + "/book/" + b.id
      };
    }).filter(function (b) { return !!b.id; });
  });
}

function searchHtml(host, query) {
  return req(host + "/s/?q=" + encodeURIComponent(query)).then(function (r) {
    if (!r.ok) throw new Error("search HTML " + r.status);
    if (r.text.indexOf("/book/") === -1) throw new Error("no results in HTML");
    var out = [];
    var re = /href="https?:\/\/[^"]*\/book\/([A-Za-z0-9]+)\/([^"?]+)[^"]*"[\s\S]{0,1500}?alt="([^"]*)"/g;
    var m;
    while ((m = re.exec(r.text)) && out.length < MAX_RESULTS) {
      var alt = decodeEntities(m[3]);
      var parts = alt.split(" \u2014 ");
      out.push({
        id: m[1],
        hash: "",
        title: parts[1] || alt,
        author: parts[0] || "",
        ext: "",
        size: "",
        pageUrl: host + "/book/" + m[1] + "/" + m[2]
      });
    }
    return out;
  });
}

function bookFile(host, book) {
  var url = host + "/eapi/book/" + book.id + (book.hash ? "/" + book.hash : "") + "?switchLanguage=en";
  return getJson(url).then(function (j) {
    var file = (j && j.file) || {};
    var dl = file.download || file.full || file.url;
    if (!dl) throw new Error("no download link");
    return {
      url: dl,
      ext: (file.extension || book.ext || "").toLowerCase(),
      size: file.filesize || book.size || ""
    };
  }).catch(function () {
    return { url: book.pageUrl, ext: book.ext || "", size: book.size || "" };
  });
}

function firstSuccess(i, tasks) {
  if (i >= tasks.length) return Promise.reject(new Error("every host failed"));
  return tasks[i]().catch(function (e) {
    console.log("[ZLib] " + e.message);
    return firstSuccess(i + 1, tasks);
  });
}

function getStreams(tmdbId, mediaType) {
  var type = mediaType === "tv" ? "tv" : "movie";

  return resolveTitle(String(tmdbId), type).then(function (meta) {
    console.log("[ZLib] searching: " + meta.title + (meta.year ? " (" + meta.year + ")" : ""));
    var tasks = HOSTS.map(function (host) {
      return function () {
        return searchEapi(host, meta.title).catch(function () {
          return searchHtml(host, meta.title);
        }).then(function (books) {
          if (!books || !books.length) throw new Error("no hits on " + host);
          return { host: host, books: books };
        });
      };
    });
    return firstSuccess(0, tasks);
  }).then(function (ctx) {
    var picks = ctx.books.slice(0, MAX_RESULTS);
    return Promise.all(picks.map(function (b) {
      return bookFile(ctx.host, b).then(function (f) {
        var bits = [f.ext ? f.ext.toUpperCase() : "BOOK", b.author, f.size].filter(Boolean);
        return {
          name: "Z-Library",
          title: bits.join(" \u00b7 ") || b.title,
          url: f.url,
          quality: f.ext ? f.ext.toUpperCase() : "BOOK",
          headers: { "User-Agent": UA, "Referer": ctx.host + "/" }
        };
      });
    }));
  }).then(function (streams) {
    return streams.filter(function (s) { return s && s.url; });
  }).catch(function (e) {
    console.log("[ZLib] fatal: " + e.message);
    return [];
  });
}

module.exports = { getStreams };

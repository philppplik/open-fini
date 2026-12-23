// A single page and the files it loads (ui/code/linked-files.js, engine/web/preview.js `files.resolve`; ADR 0040).
import test from "node:test";
import assert from "node:assert/strict";
import { LinkedFiles, localKey, webReader } from "../../app/src/ui/code/linked-files.js";
import { buildPreview } from "../../app/src/engine/web/index.js";
import { WebProject } from "../../app/src/core/web.js";

const enc = new TextEncoder();

test("local keys count from the folder of the page", () => {
  const cases = [["", "css/a.css?v=1#x", "css/a.css"], ["css/a.css", "../img/x.png", "img/x.png"], ["", "../up.css", "../up.css"], ["../up.css", "b.css", "../b.css"], ["../s/up.css", "../../t.css", "../../t.css"], ["css/a.css", "/r.js", "r.js"], ["", "./a%20b.png", "a b.png"], ["", "dir/", null]];
  for (const [from, ref, want] of cases) assert.equal(localKey(from, ref), want, `${from} ${ref}`);
});

test("a page loads its files, nested ones too, local and from the web", async () => {
  const html = `<!doctype html><html><head><link rel="stylesheet" href="css/a.css"><link rel="stylesheet" href="https://cdn.example/lib/x.css?v=2"><link rel="stylesheet" href="http://plain.example/x.css"></head><body><img src="../up.png"><img src="gone.png"><script src="js/m.js" type="module"></script></body></html>`;
  const web = WebProject.fromFiles({ "page.html": html }, { entry: "page.html" });
  const disk = { "css/a.css": "@import 'b.css'; a{background:url(../img/x.png)}", "css/b.css": "b{color:red}", "img/x.png": "PNG", "../up.png": "UP", "js/m.js": "import './n.js'; m()", "js/n.js": "n()" };
  const remote = { "https://cdn.example/lib/x.css?v=2": "@font-face{src:url(f.woff2)} @import '/base.css';", "https://cdn.example/lib/f.woff2": "FONT", "https://cdn.example/base.css": "i{}" };
  const asked = [];
  let wake;
  const linked = new LinkedFiles({
    page: "page.html",
    project: web.source,
    readLocal: async (from, ref) => {
      const key = localKey(from, ref);
      asked.push(`${from}>${ref}`);
      if (!disk[key]) throw new Error("does not exist");
      return { bytes: enc.encode(disk[key]), id: key };
    },
    readWeb: async (url) => (asked.push(url), { bytes: enc.encode(remote[url]), mime: "" }),
    onload: () => wake?.(),
  });
  let res;
  const build = () => (res = buildPreview(linked.source, "page.html", { makeScriptUrl: (c) => `data:text/javascript,${encodeURIComponent(c)}` }));
  build();
  assert.ok(!res.diagnostics.length, "files on their way are no problem yet");
  while (linked.running) {
    await new Promise((r) => (wake = r));
    build();
  }
  build();
  assert.deepEqual(linked.list.filter((f) => f.state === "ok").map((f) => f.key).sort(), ["../up.png", "css/a.css", "css/b.css", "https://cdn.example/base.css", "https://cdn.example/lib/f.woff2", "https://cdn.example/lib/x.css?v=2", "img/x.png", "js/m.js", "js/n.js"]);
  assert.match(res.html, /b\{color:red\}/);
  assert.match(res.html, /i\{\}/);
  assert.ok(res.html.includes(`url("data:font/woff2;base64,${btoa("FONT")}")`), "font from the web");
  assert.ok(res.html.includes(btoa("UP")));
  assert.match(decodeURIComponent(res.html), /n\(\)/);
  assert.ok(res.html.includes('href="http://plain.example/x.css"'), "no request without https");
  assert.deepEqual(res.diagnostics.map((d) => d.message), ['File "gone.png" does not exist.']);
  assert.equal(new Set(asked).size, asked.length, "everything is read once");
  assert.ok(asked.includes("css/a.css>../img/x.png"));
  assert.deepEqual([...web.files.keys()], ["page.html"], "the document stays one page");
});

test("web files: https on every hop, limits, no web pages", async () => {
  const res = (status, body = "", head = {}, extra = {}) => ({ ok: status < 300, status, headers: { get: (k) => head[k] ?? null }, arrayBuffer: async () => enc.encode(body).buffer, body: null, ...extra });
  const pages = { "https://a/x.css": res(302, "", { location: "https://b/y.css" }), "https://b/y.css": res(200, "ok", { "content-type": "text/css; charset=utf-8" }), "https://a/down.css": res(302, "", { location: "http://b/y.css" }), "https://a/loop": res(302, "", { location: "/loop" }), "https://a/404": res(404), "https://a/page": res(200, "<p>", { "content-type": "text/html" }), "https://a/big": res(200, "x".repeat(20)) };
  const read = webReader({ native: async (u) => pages[u], limits: { file: 10, total: 100, files: 50, redirects: 3 } });
  const r = await read("https://a/x.css");
  assert.deepEqual([new TextDecoder().decode(r.bytes), r.mime], ["ok", "text/css"]);
  for (const bad of ["https://a/down.css", "https://a/loop", "https://a/404", "https://a/page", "https://a/big", "http://a/x"]) await assert.rejects(read(bad), undefined, bad);
  // a browser: nothing but the address is sent
  let init;
  await webReader({ fetcher: async (u, i) => ((init = i), res(200, "ok", {}, { url: u })) })("https://a/x.js");
  assert.deepEqual([init.credentials, init.referrerPolicy], ["omit", "no-referrer"]);
  await assert.rejects(webReader({ fetcher: async () => res(200, "ok", {}, { url: "http://b/x.js" }) })("https://a/x.js"));
  const few = webReader({ native: async () => res(200, "ok"), limits: { file: 10, total: 100, files: 1, redirects: 3 } });
  await few("https://a/1");
  await assert.rejects(few("https://a/2"));
});

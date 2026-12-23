// Sources: the Iconify adapter against a fake server, the cache, the registry, and the included icons.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { iconifySource, normalizeServer, ICONIFY_URL } from "../../app/src/assets/iconify.js";
import { createAssetCache } from "../../app/src/assets/cache.js";
import { createSources, describeItem } from "../../app/src/assets/sources.js";
import { BUNDLED, bundledSource, searchNames } from "../../app/src/assets/bundled.js";
import { cleanSvg } from "../../app/src/assets/svg.js";
import { createNetwork } from "../../app/src/core/network.js";

const memory = () => {
  let v = null;
  return { get: async () => v, set: async (x) => void (v = x), clear: async () => void (v = null) };
};
const cacheOf = (o) => createAssetCache({ store: memory(), delay: 0, ...o });
const SETS = {
  lucide: { name: "Lucide", author: { name: "Lucide Contributors", url: "https://github.com/lucide-icons/lucide" }, license: { title: "ISC", spdx: "ISC", url: "https://example.com/l" }, palette: false },
  fa: { name: "Font Awesome", author: { name: "Dave Gandy" }, license: { title: "CC BY 4.0", spdx: "CC-BY-4.0" }, palette: false },
};
function server(handler = {}) {
  const calls = [];
  const reply = (body, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  const send = async (url, init) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (handler.any) return handler.any(u, reply, init);
    if (u.pathname === "/search") return reply({ icons: ["lucide:house", "fa:house", "lucide:../x", "ghost:house"], total: 4, limit: 64, collections: SETS });
    if (u.pathname === "/collections") return reply(Object.fromEntries(Object.entries(SETS).filter(([k]) => u.searchParams.get("prefixes").split(",").includes(k))));
    const names = u.searchParams.get("icons").split(",");
    return reply({ prefix: u.pathname.slice(1, -5), width: 24, height: 24, icons: Object.fromEntries(names.map((n) => [n, { body: `<path fill="currentColor" d="M0 0h${n.length}v5z"/>` }])) });
  };
  return { calls, send };
}
const source = (s, o = {}) => iconifySource({ cache: cacheOf(), url: () => ICONIFY_URL, fetch: s.send, ...o });
const find = { query: "House", filter: "all", limit: 64 };

test("Iconify: search returns icons with their license; the request carries only the words", async () => {
  const s = server();
  const src = source(s);
  const { items } = await src.search(find);
  assert.deepEqual(items.map((i) => [i.ref, i.credit.license]), [["lucide:house", "ISC"], ["fa:house", "CC-BY-4.0"]]);
  assert.equal(s.calls[0].url, `${ICONIFY_URL}/search?query=house&limit=64`);
  const { credentials, referrerPolicy, redirect, headers, body } = s.calls[0].init;
  assert.deepEqual({ credentials, referrerPolicy, redirect, headers, body }, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", headers: undefined, body: undefined });
  assert.deepEqual((await src.search({ ...find, filter: "simple" })).items.map((i) => i.ref), ["lucide:house"]);
  await src.search(find);
  assert.equal(s.calls.length, 2, "the same search is answered from the cache");
  assert.deepEqual((await src.search({ ...find, query: "h" })).items, []);
});

test("Iconify: icons of a set are fetched together, and names are checked", async () => {
  const s = server();
  const src = source(s);
  const names = ["house", "star", "sun"];
  const got = await Promise.all(names.map((n) => src.load({ ref: `lucide:${n}` })));
  assert.equal(s.calls.length, 1);
  assert.equal(new URL(s.calls[0].url).searchParams.get("icons"), "house,star,sun");
  assert.match(cleanSvg(got[1].svg).svg, /<path/);
  for (const ref of ["../../etc:x", "lucide:a/b", "a:b:c", "x", "lucide:a?x=1"]) await assert.rejects(src.load({ ref }), (e) => e.code === "not-found");
  assert.equal(s.calls.length, 1);
  // long lists are split so that addresses stay short
  await Promise.all(Array.from({ length: 60 }, (_, i) => src.load({ ref: `lucide:a-rather-long-icon-name-${i}` })));
  assert.ok(s.calls.length > 3 && s.calls.every((c) => c.url.length < 520));
});

test("Iconify: errors are sentences, not status codes alone", async () => {
  const fails = async (any, code) => assert.rejects(source(server({ any }), { timeout: 20 }).search(find), (e) => e.code === code && e.message.length > 15);
  await fails(() => { throw new TypeError("Failed to fetch"); }, "network");
  await fails((u, r) => r("x", 429), "busy");
  await fails((u, r) => r("x", 500), "server");
  await fails((u, r) => r("not found", 404), "format");
  await fails((u, r) => r("<html>"), "format");
  await fails((u, r) => r("x".repeat(5 * 1024 * 1024)), "too-large");
  await fails((u, r, init) => new Promise((_, no) => init.signal.addEventListener("abort", () => no(new Error("aborted")))), "timeout");
});

test("Iconify: Offline mode stops requests but not cached answers", async () => {
  const s = server();
  let offline = false;
  const network = { assert() { if (offline) throw new Error("Offline mode is on"); } };
  const src = source(s, { network });
  await src.search(find);
  offline = true;
  assert.equal((await src.search(find)).items.length, 2);
  await assert.rejects(src.search({ ...find, query: "other" }), /Offline/);
  assert.equal(s.calls.length, 1);
});

test("server addresses: https, or http on this computer", () => {
  assert.equal(normalizeServer(" https://icons.example.com/api/ "), "https://icons.example.com/api");
  assert.equal(normalizeServer("http://localhost:3000"), "http://localhost:3000");
  for (const bad of ["", "icons", "http://icons.example.com", "https://a:b@icons.example.com", "https://x.example/?k=1", "file:///c:/x", "javascript:alert(1)"]) assert.throws(() => normalizeServer(bad), (e) => e.code === "address", bad);
});

test("the cache drops the least recently used entries and expired ones", async () => {
  let now = 1000;
  const c = cacheOf({ limit: 1000, now: () => now });
  for (const k of ["a", "b", "c", "d"]) await c.set(k, "x".repeat(200));
  await c.get("a");
  await c.set("e", "x".repeat(200));
  assert.equal(await c.get("b"), undefined);
  assert.equal((await c.get("a")).length, 200);
  assert.ok((await c.size()) <= 1000);
  await c.set("big", "x".repeat(900));
  assert.equal(await c.get("big"), undefined, "one entry cannot push out everything");
  await c.set("t", 1, { ttl: 50 });
  assert.equal(await c.get("t"), 1);
  now += 60;
  assert.equal(await c.get("t"), undefined);
  await c.clear();
  assert.equal(await c.size(), 0);
});

test("the cache survives a restart and damaged data", async () => {
  const store = memory();
  const a = createAssetCache({ store, delay: 0 });
  await a.set("k", { n: 1 });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(await createAssetCache({ store }).get("k"), { n: 1 });
  await store.set([["k", "{broken"], 5, null, [1, 2]]);
  assert.equal(await createAssetCache({ store }).get("k"), undefined);
  assert.equal(await createAssetCache({ store: { get: async () => { throw new Error("blocked"); }, set: async () => {}, clear: async () => {} } }).get("k"), undefined);
});

function appWith(prefs = {}) {
  const app = { prefs, setPref(k, v) { this.prefs[k] = v; } };
  app.network = { on: true, allowed: () => app.network.on, assert() {} };
  return app;
}
const fake = (o = {}) => ({ id: "web", name: "Web", online: true, defaultUrl: "https://x.example", search: async () => ({ items: [{ ref: "a", credit: { name: "a", set: "S", license: "MIT" } }] }), load: async () => ({ svg: '<svg viewBox="0 0 2 2"><path d="M0 0h1v1z"/></svg>', mono: true }), ...o });

test("registry: an online source is off until the person switches it on", async () => {
  const app = appWith();
  const r = createSources(app, { builtin: false, cache: cacheOf() });
  let asked = 0;
  r.register(fake({ search: async () => (asked++, { items: [] }) }));
  assert.equal(r.blocked("web"), "off");
  assert.deepEqual(await r.search({ query: "a" }), []);
  await assert.rejects(r.asset({ source: "web", ref: "a" }), (e) => e.code === "off");
  await assert.rejects(r.find("web:a"), (e) => e.code === "off");
  assert.equal(asked, 0);
  r.configure("web", { on: true });
  await r.search({ query: "a" });
  assert.equal(asked, 1);
  app.network.on = false;
  assert.equal(r.blocked("web"), "offline");
});

test("registry: one failing source does not hide the others; results are checked", async () => {
  const r = createSources(appWith({ assetSources: { web: { on: true }, bad: { on: true } } }), { builtin: false, cache: cacheOf() });
  r.register(fake({ search: async () => ({ items: [{ ref: "a", credit: { name: "a", license: "CC-BY-4.0", source: "spoofed" } }, { ref: 5 }, null, { ref: "x", credit: null }] }) }));
  const off = r.register(fake({ id: "bad", search: async () => { throw new Error("Broken"); } }));
  const [web, bad] = await r.search({ query: "a" });
  assert.deepEqual(web.items.map((i) => [i.id, i.credit.source]), [["web:a", "web"]]);
  assert.equal(bad.error, "Broken");
  assert.equal((await r.search({ query: "a", filter: "simple", source: "web" }))[0].items.length, 0);
  assert.match(describeItem(web.items[0]), /^a, CC BY 4.0$/);
  off();
  assert.equal(r.get("bad"), null);
  assert.throws(() => r.register({ id: "Bad Id", search() {}, load() {} }), TypeError);
});

test("included icons: every file exists, passes the gate, and is found by other words", async () => {
  assert.ok(BUNDLED.length > 300);
  const src = bundledSource({ load: (n) => readFile(`app/vendor/shoelace/assets/icons/${n}.svg`, "utf8") });
  for (const n of BUNDLED) assert.ok(existsSync(`app/vendor/shoelace/assets/icons/${n}.svg`), n);
  for (const n of BUNDLED) {
    const r = cleanSvg((await src.load({ ref: n })).svg, { color: "#112233", mono: true });
    assert.ok(r.mono && r.svg.includes("#112233") && !r.notes.length, n);
  }
  assert.equal(searchNames("star")[0], "star");
  assert.ok(searchNames("Haus").includes("house-door"));
  assert.ok(searchNames("Einstellungen").includes("gear"));
  assert.ok(searchNames("arrow left").every((n) => /arrow|chevron/.test(n)));
  assert.deepEqual(searchNames("zzzz"), []);
  await assert.rejects(src.load({ ref: "../../x" }), (e) => e.code === "not-found");
});

test("Offline mode covers asset sources, except a server on this computer", () => {
  const net = createNetwork(() => true);
  assert.equal(net.allowed("assets", ICONIFY_URL), false);
  assert.equal(net.allowed("assets", "http://localhost:3000"), true);
});

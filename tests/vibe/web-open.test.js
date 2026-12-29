// Search without a key, robots.txt for single pages, and honest approvals (vibe/web-open.js, web-scrape.js, web-hosts.js).
import test from "node:test";
import assert from "node:assert/strict";
import { webSearch } from "../../app/src/vibe/web-access.js";
import { hostsOf, openHosts } from "../../app/src/vibe/web-hosts.js";
import { assertRobots, fetchPolitely } from "../../app/src/vibe/web-scrape.js";

const json = (o) => ({ ok: true, status: 200, json: async () => o });
const page = (body, status = 200, headers = {}) => new Response(status === 404 ? "no" : body, { status, headers: { "content-type": "text/plain", ...headers } });
const web = { enabled: true, searchBackend: "open" };

test("the approval names exactly the hosts a search contacts", async () => {
  for (const about of ["general", "technical", "research"]) {
    const asked = [];
    await webSearch("x", web, { about, lang: "de", fetchImpl: async (u) => (asked.push(new URL(u).hostname), json({})) });
    assert.deepEqual(asked, openHosts(about, "de"));
  }
  assert.deepEqual(openHosts("general", "de"), ["de.wikipedia.org", "en.wikipedia.org"]);
  assert.deepEqual(openHosts("general", "en"), ["en.wikipedia.org"]);
  assert.deepEqual(openHosts("general", "../evil"), ["en.wikipedia.org"]);
  assert.deepEqual(hostsOf("web_search", { query: "x" }, { searchBackend: "duckduckgo" }, { native: true }), ["html.duckduckgo.com"]);
  assert.deepEqual(hostsOf("web_search", { query: "x" }, { searchBackend: "duckduckgo" }, { native: false }), ["en.wikipedia.org"]);
});

test("results of several services are mixed, cleaned, and say what was searched", async () => {
  const fetchImpl = async (u) => json(u.includes("stackexchange") ? { items: [{ title: "How &amp; why", link: "https://stackoverflow.com/q/1", is_answered: true, score: 3, tags: ["css"] }], backoff: 10 } : { query: { search: [{ title: "Flex box", snippet: "<b>layout</b>" }] } });
  const r = await webSearch("flex", web, { about: "technical", fetchImpl });
  assert.deepEqual(r.map((x) => [x.title, x.url]), [["How & why", "https://stackoverflow.com/q/1"], ["Flex box", "https://en.wikipedia.org/wiki/Flex_box"]]);
  assert.equal(r[1].snippet, "layout");
  assert.match(r.note, /not the whole web/);
  // the service asked for a pause: it is not contacted again meanwhile
  const asked = [];
  const again = await webSearch("flex", web, { about: "technical", fetchImpl: async (u) => (asked.push(new URL(u).hostname), json({ query: { search: [{ title: "A" }] } })) });
  assert.deepEqual(asked, ["en.wikipedia.org"]);
  assert.match(again.note, /Not reached: api\.stackexchange\.com: it asked for a pause/);
  await assert.rejects(webSearch("x", web, { fetchImpl: async () => ({ ok: false, status: 500 }) }), /No search service could be reached/);
});

test("a page is read only when robots.txt allows it, also after a redirect", async () => {
  const asked = [];
  const fetchImpl = async (u) => {
    asked.push(u);
    const { hostname, pathname } = new URL(u);
    if (pathname === "/robots.txt") return hostname === "open.example" ? page("", 404) : page("User-agent: *\nDisallow: /private");
    if (pathname === "/go") return page("", 302, { location: "https://strict.example/private/x" });
    return page("hello");
  };
  const w = { enabled: true };
  assert.equal(new TextDecoder().decode((await fetchPolitely("https://strict.example/ok", w, { fetchImpl })).bytes), "hello");
  asked.length = 0;
  await assert.rejects(fetchPolitely("https://strict.example/private/a", w, { fetchImpl }), /robots\.txt/);
  assert.deepEqual(asked, [], "remembered, and the page itself was never requested");
  await assert.rejects(fetchPolitely("https://open.example/go", w, { fetchImpl }), /strict\.example does not want programs/);
  await assert.rejects(assertRobots("http://127.0.0.1/", w, { fetchImpl }), /private/);
});

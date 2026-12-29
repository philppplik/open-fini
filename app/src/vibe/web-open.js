// Search without a key: open knowledge services whose rules allow programs to ask them. Each gets one request per search,
// one after the other, and only the services in openHosts() (web-hosts.js), which the approval names.
//   Wikipedia (the user's language and English)   https://www.mediawiki.org/wiki/API:Etiquette
//   Stack Exchange (about: technical)             up to 300 requests a day and address without a key; its pauses are kept
//   Crossref (about: research)                    public pool, one request at a time
// This is not a search of the whole web, and the result says so. For that: DuckDuckGo in the desktop app, an own SearXNG, or
// a service with a key.
import { openHosts } from "./web-hosts.js";

export const OPEN_NOTE = "Searched open knowledge services without a key (encyclopedia, questions and answers, papers), not the whole web. For something they do not have, open a likely address with fetch_page, or tell the user that a full web search can be chosen under Settings ▸ Artificial intelligence ▸ Web access.";

const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
const pause = new Map(); // host -> time before which it wants no request

const SERVICES = {
  "api.stackexchange.com": {
    url: (query, n) => `https://api.stackexchange.com/2.3/search/advanced?${q({ order: "desc", sort: "relevance", q: query, site: "stackoverflow", pagesize: n })}`,
    read: (j) => (j.items || []).map((x) => ({ title: x.title, url: x.link, snippet: `${x.is_answered ? "answered" : "no accepted answer"}, score ${x.score}, tags ${(x.tags || []).join(", ")}`, source: "Stack Overflow (CC BY-SA)" })),
  },
  "api.crossref.org": {
    url: (query, n) => `https://api.crossref.org/works?${q({ query, rows: n, select: "title,URL,author,issued,container-title" })}`,
    read: (j) => (j.message?.items || []).filter((x) => x.title?.[0]).map((x) => ({ title: x.title[0], url: x.URL, snippet: [(x.author || []).slice(0, 3).map((a) => a.family || a.name).filter(Boolean).join(", "), x["container-title"]?.[0], x.issued?.["date-parts"]?.[0]?.[0]].filter(Boolean).join(", "), source: "Crossref" })),
  },
};
const wikipedia = (host) => ({
  url: (query, n) => `https://${host}/w/api.php?${q({ action: "query", list: "search", srsearch: query, srlimit: n, format: "json", origin: "*" })}`,
  read: (j) => (j.query?.search || []).map((x) => ({ title: x.title, url: `https://${host}/wiki/${encodeURIComponent(String(x.title).replace(/ /g, "_"))}`, snippet: x.snippet, source: "Wikipedia (CC BY-SA)" })),
});

/** @param {(url:string)=>Promise<any>} getJson goes through the address guard of web-access.js */
export async function openSearch(query, { getJson, about, lang, limit = 8, now = Date.now, clean = String } = {}) {
  const lists = [];
  const failed = [];
  for (const host of openHosts(about, lang)) {
    const service = SERVICES[host] || wikipedia(host);
    try {
      if ((pause.get(host) || 0) > now()) throw new Error("it asked for a pause");
      const j = await getJson(service.url(query, limit));
      if (j?.backoff > 0) pause.set(host, now() + j.backoff * 1000);
      lists.push(service.read(j));
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      failed.push(`${host}: ${String(e?.message || e).slice(0, 100)}`);
    }
  }
  if (!lists.length) throw new Error(`No search service could be reached. ${failed.join("; ")}`);
  const out = [];
  for (let i = 0; out.length < limit && lists.some((l) => l[i]); i++) for (const l of lists) if (l[i] && out.length < limit) out.push({ ...l[i], title: clean(l[i].title).slice(0, 300), snippet: clean(l[i].snippet).slice(0, 600) });
  out.note = `${OPEN_NOTE}${failed.length ? ` Not reached: ${failed.join("; ")}.` : ""}`;
  return out;
}

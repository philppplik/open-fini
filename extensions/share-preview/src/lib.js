// How a web page looks in search results and as a shared link, what is missing, and the tags for it.
import { tr } from "../../_shared/text.js";
import { projectPaths, readProject, writeProject } from "../../_shared/project.js";
import {} from "../../_shared/tools.js";

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, x, name) => (d || x ? String.fromCodePoint(Math.min(0x10ffff, parseInt(d || x, d ? 10 : 16))) : ENT[name.toLowerCase()] ?? m));
const enc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const words = (s) => decode(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
/** Comments and scripts hold text that looks like tags: same length, but blank. */
const blank = (html) => html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, (m) => m.replace(/[^\n]/g, " "));
const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)].map((m) => [m[1].toLowerCase(), decode(m[2] ?? m[3] ?? m[4])]));

/** What a page says about itself. */
export function readPage(html) {
  const code = blank(html);
  const tags = (name) => [...code.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|'[^']*'|[^"'>])*>`, "gi"))].map((m) => ({ at: m.index, len: m[0].length, ...attrs(m[0]) }));
  const metas = tags("meta");
  const meta = (key) => metas.find((m) => (m.name || m.property || "").toLowerCase() === key)?.content?.trim() || "";
  const links = tags("link");
  const link = (rel) => links.find((l) => ` ${l.rel || ""} `.toLowerCase().includes(` ${rel} `))?.href || "";
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(code);
  return {
    title: title ? words(title[1]) : "", description: meta("description"), image: meta("og:image"), shareTitle: meta("og:title"), shareText: meta("og:description"), url: link("canonical") || meta("og:url"), site: meta("og:site_name"),
    lang: /<html\b[^>]*\blang\s*=\s*["']?([\w-]+)/i.exec(code)?.[1] || "", icon: link("icon") || link("shortcut"), viewport: meta("viewport"), hidden: /\bnoindex\b/i.test(meta("robots")), alt: meta("og:image:alt"),
    h1: [...code.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => words(m[1])), text: words(code.replace(/^[\s\S]*<body\b[^>]*>/i, "").replace(/<(nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ")).slice(0, 5000), data: /application\/ld\+json/i.test(html),
  };
}

export function check(p, html) {
  const notes = [];
  const say = (kind, text) => notes.push({ kind, text });
  if (!p.title) say("error", tr("The page has no title. It is the headline in search results."));
  else if (p.title.length > 60) say("warning", tr("The title has {n} characters. After about 60 it is cut off.", { n: p.title.length }));
  else if (p.title.length < 10) say("warning", tr("The title is very short. Say what the page offers."));
  if (!p.description) say("warning", tr("There is no description. Search engines then pick any text."));
  else if (p.description.length > 160) say("warning", tr("The description has {n} characters. After about 160 it is cut off.", { n: p.description.length }));
  else if (p.description.length < 50) say("warning", tr("The description is short. One or two sentences work best."));
  if (!p.image) say("warning", tr("There is no preview picture. Shared links look empty without one (1200 × 630 pixels)."));
  else if (!/^https?:\/\//i.test(p.image)) say("warning", tr("The preview picture needs its full address with https://, otherwise other apps cannot load it."));
  if (p.hidden) say("warning", tr("This page asks search engines not to show it (noindex)."));
  if (html !== undefined) {
    if (p.h1.length !== 1) say("warning", p.h1.length ? tr("There are {n} main headings (h1). One is best.", { n: p.h1.length }) : tr("There is no main heading (h1)."));
    if (!p.lang) say("warning", tr("The language of the page is not given (lang)."));
    if (!p.viewport) say("warning", tr("The page does not adapt to phones: the viewport tag is missing."));
    if (!p.icon) say("warning", tr("There is no icon for the browser tab."));
  }
  if (!notes.length) say("ok", tr("Search results and shared links are well prepared."));
  return notes;
}

/** Title and description from the content, when the person has not written any. */
export function suggest(p) {
  const title = p.title || p.h1[0] || "";
  let description = p.description;
  if (!description) {
    const body = p.h1[0] ? p.text.replace(p.h1[0], "").trim() : p.text;
    description = body.length <= 155 ? body : body.slice(0, body.lastIndexOf(" ", 154)).replace(/[\s,;:–-]+$/, "") + "…";
  }
  return { title, description };
}

/** The tags for a page: [{ key, tag }]; `key` finds an older tag of the same kind. */
export function tagsFor(v) {
  const out = [];
  const meta = (kind, key, content) => content && out.push({ key, tag: `<meta ${kind}="${key}" content="${enc(content)}">` });
  if (v.title) out.push({ key: "title", tag: `<title>${enc(v.title)}</title>` });
  meta("name", "description", v.description);
  if (v.url) out.push({ key: "canonical", tag: `<link rel="canonical" href="${enc(v.url)}">` });
  meta("property", "og:type", v.type === "article" ? "article" : "website");
  meta("property", "og:title", v.title);
  meta("property", "og:description", v.description);
  meta("property", "og:url", v.url);
  meta("property", "og:image", v.image);
  if (v.image) meta("name", "twitter:card", "summary_large_image");
  if (v.type !== "none") {
    const kinds = { article: { "@type": "Article", headline: v.title }, business: { "@type": "LocalBusiness", name: v.title }, product: { "@type": "Product", name: v.title }, event: { "@type": "Event", name: v.title }, person: { "@type": "Person", name: v.title }, website: { "@type": "WebSite", name: v.title } };
    const extra = { article: { author: v.author && { "@type": "Person", name: v.author }, datePublished: v.date }, business: { address: v.address, telephone: v.phone }, event: { startDate: v.date, location: v.address && { "@type": "Place", name: v.address, address: v.address } } }[v.type] || {};
    const data = { "@context": "https://schema.org", ...kinds[v.type], description: v.description, url: v.url, image: v.image, ...extra };
    out.push({ key: "ld", tag: `<script type="application/ld+json">\n${JSON.stringify(Object.fromEntries(Object.entries(data).filter(([, x]) => x)), null, 2).replace(/</g, "\\u003c")}\n</script>` });
  }
  return out;
}

/** The page with the tags: older ones are replaced where they stand, new ones go to the end of the head. */
export function writeTags(html, tags) {
  let out = html;
  const fresh = [];
  for (const { key, tag } of tags) {
    const code = blank(out);
    const all = /<title\b[^>]*>[\s\S]*?<\/title>|<(?:meta|link)\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi;
    let hit = null;
    if (key === "ld") {
      // only the block this extension wrote is replaced: another one may describe something else
      const m = /<script type="application\/ld\+json">\n[\s\S]*?\n<\/script>/i.exec(out);
      if (m && JSON.parse(tag.replace(/^[^\n]*\n|\n[^\n]*$/g, ""))["@type"] === (/"@type":\s*"(\w+)"/.exec(m[0]) || [])[1]) hit = [m.index, m[0].length];
    } else {
      for (const m of code.matchAll(all)) {
        const a = attrs(m[0]);
        const found = /^<title/i.test(m[0]) ? "title" : /^<link/i.test(m[0]) ? (/\bcanonical\b/i.test(a.rel || "") ? "canonical" : "") : (a.name || a.property || "").toLowerCase();
        if (found === key) {
          hit = [m.index, m[0].length];
          break;
        }
      }
    }
    if (hit) out = out.slice(0, hit[0]) + tag + out.slice(hit[0] + hit[1]);
    else fresh.push(tag);
  }
  if (!fresh.length) return out;
  const code = blank(out);
  const end = code.search(/<\/head\s*>/i);
  const add = fresh.map((t) => `  ${t}`).join("\n");
  if (end >= 0) return `${out.slice(0, end).replace(/[ \t]*$/, "")}${/\n[ \t]*$/.test(out.slice(0, end)) ? "" : "\n"}${add}\n${out.slice(end)}`;
  throw new Error(tr("This page has no <head>, so the tags have no place. Copy them instead."));
}

/** The HTML pages of the open website, the start page first. */
export async function pages(api) {
  const list = (await projectPaths(api)).filter((p) => /\.html?$/i.test(p));
  if (!list.length) throw new Error(tr("This website has no HTML page yet."));
  return list.sort((a, b) => (b === "index.html") - (a === "index.html") || a.localeCompare(b));
}
const FIELDS = ["title", "description", "image", "url"];
/** What the person wrote wins over what the page has, and that over a suggestion. */
export const merged = (v, p) => ({ ...v, ...Object.fromEntries(FIELDS.map((k) => [k, v[k].trim() || p[k] || suggest(p)[k] || ""])) });

export async function run(v, api) {
  let html = v.html;
  let page = null;
  if (!html.trim() && api) {
    const list = await pages(api);
    page = v.page ? list.find((p) => p === v.page) : list[0];
    if (!page) throw new Error(tr("There is no page {name}.", { name: v.page }));
    html = await readProject(api, page);
  }
  if (!html.trim() && !v.title.trim()) throw new Error(tr("Open a website in Code, or paste the HTML of a page."));
  const p = readPage(html);
  const m = merged(v, p);
  const tags = tagsFor(m);
  const before = check(html.trim() ? p : { ...p, ...m }, html.trim() ? html : undefined);
  if (v.write && page) await writeProject(api, page, writeTags(html, tags));
  return { text: tags.map((t) => t.tag).join("\n"), name: "head.html", notes: v.write && page ? [{ kind: "ok", text: tr("Written into {name}.", { name: page }) }] : before, data: { page, found: { title: p.title, description: p.description, image: p.image, url: p.url, lang: p.lang, h1: p.h1 }, used: Object.fromEntries(FIELDS.map((k) => [k, m[k]])) } };
}

export const CONTROLS = [
  { name: "page", label: "Page", type: "text", default: "", about: "HTML file of the open website (default: the start page)" },
  { name: "html", label: "HTML", type: "textarea", default: "", about: "HTML of a page, when no website is open" },
  { name: "title", label: "Title", type: "text", default: "", about: "Default: the title of the page" },
  { name: "description", label: "Description", type: "textarea", rows: 3, default: "", about: "Default: the description of the page, or its first sentences" },
  { name: "image", label: "Address of the preview picture", type: "text", default: "", placeholder: "https://example.com/preview.jpg" },
  { name: "url", label: "Address of the page", type: "text", default: "", placeholder: "https://example.com/" },
  { name: "type", label: "What is the page about?", type: "select", default: "website", options: [{ value: "website", label: "A website" }, { value: "business", label: "A shop or company" }, { value: "article", label: "An article" }, { value: "event", label: "An event" }, { value: "product", label: "A product" }, { value: "person", label: "A person" }, { value: "none", label: "Leave this out" }], hint: "Search engines use this for richer results.", about: "Kind of structured data (JSON-LD)" },
  { name: "address", label: "Address or place", type: "text", default: "", when: (v) => ["business", "event"].includes(v.type) },
  { name: "phone", label: "Phone number", type: "text", default: "", when: (v) => v.type === "business" },
  { name: "author", label: "Author", type: "text", default: "", when: (v) => v.type === "article" },
  { name: "date", label: "Date", type: "text", default: "", placeholder: "2027-03-14", when: (v) => ["article", "event"].includes(v.type) },
  { name: "write", label: "Write into the page", type: "switch", default: false, about: "Put the tags into the page of the open website" },
];
export const TOOLS = { run: { description: "Checks how a web page looks in search results and as a shared link (title, description, picture, language, heading, icon) and writes the tags: title, description, canonical, Open Graph and JSON-LD. Changes the page only when `write` is true.", controls: CONTROLS, run } };

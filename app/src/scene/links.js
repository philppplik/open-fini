// Scene Studio data links (docs/scene-studio.md ▸ Data): where the table of a chart came from, and reading it again.
// A film stores a copy of the numbers, so it plays and exports without the source; nothing is read by itself.
//   sheetTable(app, { doc, sheet, range, id }) → { table, link }     an open spreadsheet of ours
//   urlTable(app, url, { loc }) → { table, link }                    CSV or JSON from an address the user entered
//   linkedTables(model) → [{ seq, clip, control, link }]             refreshTable(app, link, { loc }) → table
//   setLink(model, seqId, clipId, control, link | null) → model
// Invariants: only http(s); no cookies and no referrer are sent; offline mode blocks it; at most 2 MB are read. A
// link that arrives in a file from somebody else is only read after the user confirmed its address (`trusted`).
import * as M from "./model.js";
import { normLink } from "./extras.js";
import { normTable, parseTable } from "./table.js";

const N_ = (s) => s; // the dialogs translate these messages; this file also runs without the i18n runtime
const LIMIT = 2e6;
const trust = new Set(); // addresses the user entered or confirmed since the app started
export const trusted = (url) => trust.has(url);
export const confirmUrl = (url) => trust.add(url);

export function checkUrl(url) {
  let u = null;
  try {
    u = new URL(String(url || "").trim());
  } catch {
    /* reported below */
  }
  if (!u || !/^https?:$/.test(u.protocol)) throw new Error(N_("Enter a full address that starts with https://."));
  if (u.username || u.password) throw new Error(N_("An address with a password is not used. Take the name and the password out."));
  if (u.protocol === "http:" && !/^(localhost|127(\.\d+){3}|\[::1\])$/.test(u.hostname)) throw new Error(N_("Only https:// addresses are read, or http:// on this computer."));
  return u.href;
}

/** Table of a fetched text: CSV, [[…]], [{ name: value }], or { cols, rows } / { data: […] }. */
export function tableOf(text, { loc = "en" } = {}) {
  const src = String(text);
  if (/^\s*[[{]/.test(src)) {
    let j = null;
    try {
      j = JSON.parse(src);
    } catch {
      /* not JSON: tried as CSV below */
    }
    const list = Array.isArray(j) ? j : j?.rows ? null : Object.values(j || {}).find(Array.isArray);
    if (j?.rows) return normTable(j);
    if (list?.length && Array.isArray(list[0])) {
      const head = list[0].slice(1).every((x) => typeof x === "string" && !Number.isFinite(+x));
      return normTable({ cols: head ? list[0] : [], rows: head ? list.slice(1) : list });
    }
    if (list?.length && typeof list[0] === "object") {
      const keys = Object.keys(list[0]);
      const names = keys.filter((k) => list.some((r) => typeof r[k] !== "number" && !Number.isFinite(parseFloat(r[k]))) || /date|time|name|label|month|year/i.test(k));
      const first = names[0] ?? keys[0];
      const nums = keys.filter((k) => k !== first && list.some((r) => r[k] !== null && r[k] !== "" && Number.isFinite(+r[k])));
      return normTable({ cols: ["", ...nums], rows: list.map((r) => [String(r[first] ?? "").replace(/T.*$/, ""), ...nums.map((k) => r[k])]) });
    }
  }
  return parseTable(src, { loc });
}

/** The text of an answer, given up as soon as it is longer than the limit. */
async function readText(res) {
  const big = () => new Error(N_("The data is larger than 2 MB."));
  if (+res.headers.get("content-length") > LIMIT) throw big();
  if (!res.body?.getReader) {
    const text = await res.text();
    if (text.length > LIMIT) throw big();
    return text;
  }
  const reader = res.body.getReader();
  const parts = [];
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
    if ((size += value.length) > LIMIT) {
      reader.cancel().catch(() => {});
      throw big();
    }
    parts.push(value);
  }
}

export async function urlTable(app, url, { loc, get = globalThis.fetch } = {}) {
  const href = checkUrl(url);
  app?.network?.assert?.("other", href);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20000);
  try {
    let res;
    try {
      res = await get(href, { signal: stop.signal, credentials: "omit", referrerPolicy: "no-referrer", redirect: "follow", cache: "no-store" });
    } catch (err) {
      throw new Error(stop.signal.aborted ? N_("The address did not answer within 20 seconds.") : N_("The address could not be read. The server is not reachable, or it does not allow other pages to read it. Save the data as a CSV file and choose that instead."), { cause: err });
    }
    if (!res.ok) throw Object.assign(new Error(N_("The address answered with an error. Check it in the browser.")), { status: res.status });
    if (res.url) checkUrl(res.url); // a redirect may not lead to an address that would be refused
    const text = await readText(res);
    const table = tableOf(text, { loc });
    if (!table) throw new Error(N_("No table was found at this address. It should give CSV or JSON with names and numbers."));
    trust.add(href);
    return { table, link: { kind: "url", url: href } };
  } finally {
    clearTimeout(timer);
  }
}

export async function sheetTable(app, { doc, sheet = "", range = "", id = "" }) {
  const { chartFromSheet } = await import("../office/slides/sheet-link.js");
  const r = await chartFromSheet(app, { spreadsheet: doc, sheet, range, id });
  const { categories, series } = r.chart.data;
  const table = normTable({ cols: ["", ...series.map((s) => s.name)], rows: categories.map((c, i) => [c, ...series.map((s) => s.values[i] ?? null)]) });
  if (!table) throw new Error(N_("This range of the spreadsheet has no numbers."));
  return { table, link: { kind: "sheet", ...r.source } };
}

export async function refreshTable(app, link, { loc, get } = {}) {
  const l = normLink(link);
  if (!l) throw new Error(N_("This table has no source to read again."));
  return (l.kind === "url" ? await urlTable(app, l.url, { loc, get }) : await sheetTable(app, l)).table;
}

/** Every linked table of the project. */
export function linkedTables(model) {
  const out = [];
  for (const [seq, s] of [["main", model], ...Object.entries(model.comps || {})]) for (const c of Object.values(s.clips)) for (const [control, link] of Object.entries(c.links || {})) out.push({ seq, clip: c.id, control, link });
  return out;
}
export function setLink(model, seqId, clipId, control, link) {
  const m = M.sequence(model, seqId);
  const { links: was, ...c } = m.clips[clipId];
  const links = { ...was };
  const l = link && normLink(link);
  if (l) links[control] = l;
  else delete links[control];
  return M.commitSequence(model, seqId, { ...m, clips: { ...m.clips, [clipId]: Object.keys(links).length ? { ...c, links } : c } });
}
/** What a link is called in the interface. */
export const linkName = (l) => (l.kind === "url" ? l.url.replace(/^https?:\/\//, "") : [l.doc, [l.sheet, l.range].filter(Boolean).join(" ")].filter(Boolean).join(" · "));

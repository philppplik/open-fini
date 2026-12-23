// Comments of Office files (DOCX, ODT, XLSX, ODS, PPTX, ODP): the neutral form the readers and writers exchange, its
// conversion to and from the document's comment threads (collab/comments.js), and the text markers that carry the
// commented range through the word processor codecs. Pure (no DOM); tests/office/comments-io.test.js.
//
//   FileComment = { anchor, author, ts, text, resolved?, replies?: [{ author, ts, text }] }
//     anchor  the thread anchor of collab/protocol.js: text (Document), item "cell:<sheet>!B3", "obj:<slide>/<id>" …
//
// Public API
//   commentsForFile(threads) → FileComment[]      messages that were deleted are left out
//   threadsFromFile(comments) → Thread[]          stable ids; authors that are nobody's own (see fileAuthor)
//   markComments(doc, comments) → doc             the document with a marker at the start and end of every range
//   splitMarkers(runs) → runs                     markers inside text become { type: "cstart" | "cend", n }
//   marker(n, end?) → string                      for readers
//   unmarkComments(doc, comments)                 takes the markers out again and sets the anchors
//   odfAnnotations(comment, name) / addOdfComment(el, comments, names, anchor) / annotationText(el)   ODT, ODS, ODP
//   isoTime(ts) / parseTime(text)                 second precision
// Invariants: markers use Unicode noncharacters, which no document contains; the returned documents never hold any.
import { normalizeThreads } from "../../collab/comments.js";
import { cleanText, COLORS, LIMITS } from "../../collab/protocol.js";
import { attr, child, esc, findAll, textOf } from "./xml.js";
import { HF_KEYS, getBlock, insertRuns, isText, mergeRuns, paragraphs, paraLength, paraText, setBlock } from "./model.js";

const START = "\uFDD0";
const END = "\uFDD1";
const CLOSE = "\uFDD2";
const MARK = /([\uFDD0\uFDD1])(\d{1,6})\uFDD2/g;
export const marker = (n, end = false) => `${end ? END : START}${n}${CLOSE}`;

export const isoTime = (ts) => new Date(Number.isFinite(ts) ? ts : 0).toISOString().replace(/\.\d+Z$/, "Z");
/** Local time without a zone (classic PowerPoint comments). */
export const localTime = (ts) => isoTime(ts - new Date(ts || 0).getTimezoneOffset() * 60000).slice(0, -1);
/** `zone` applies to times that name none: "" is local time, "Z" is UTC. */
export function parseTime(s, zone = "") {
  const text = String(s || "").trim();
  const v = Date.parse(/(Z|[+-]\d\d:?\d\d)$/i.test(text) ? text : text + zone);
  return Number.isFinite(v) && v >= 0 && v < 1e14 ? v : 0;
}

export function commentsForFile(threads) {
  const out = [];
  for (const th of normalizeThreads(threads)) {
    const msgs = th.messages.filter((m) => !m.deleted && m.text);
    if (!msgs.length) continue;
    const [first, ...rest] = msgs.map((m) => ({ author: m.nick || th.nick || "", ts: m.ts, text: m.text }));
    out.push({ anchor: th.anchor, ...first, ...(th.resolved ? { resolved: true } : {}), ...(rest.length ? { replies: rest } : {}) });
  }
  return out;
}

const hash = (s, seed = 7) => {
  let x = seed;
  for (const ch of String(s)) x = (Math.imul(x, 31) + ch.codePointAt(0)) >>> 0;
  return x;
};
/** A member id for a name in a file: the same name gives the same id, and no device ever has it. */
export const fileAuthor = (name) => `file-${hash(name).toString(36)}${hash(name, 99).toString(36)}`.padEnd(22, "_").slice(0, 22);

export function threadsFromFile(comments) {
  const person = (name) => {
    const nick = cleanText(name, LIMITS.nick).trim();
    return { author: fileAuthor(nick), nick, color: COLORS[hash(nick) % COLORS.length] };
  };
  const clean = (s) => cleanText(s, LIMITS.commentText).trim();
  return normalizeThreads(
    (comments || []).map((c, i) => {
      const all = [c, ...(c.replies || [])].filter((m) => clean(m.text));
      const messages = all.slice(0, 200).map((m, k) => ({ id: `f${i}-${k}`, ...person(m.author), text: clean(m.text), ts: m.ts || 0 }));
      return { id: `f${i}-${hash(`${c.author}|${c.ts}|${c.text}`).toString(36)}`, anchor: c.anchor || { kind: "doc" }, ...person(c.author), ts: c.ts || 0, resolved: !!c.resolved, messages };
    }).filter((th) => th.messages.length),
  );
}

// ------------------------------------------------------------------------------------- ranges in a text document

const parsePath = (p) => {
  try {
    const v = JSON.parse(p);
    return Array.isArray(v) && v.length && v.every(Number.isInteger) ? v : null;
  } catch {
    return null;
  }
};

/** Comments without a place in the text (their paragraph is gone, or they belong to the document) go to its start. */
export function markComments(doc, comments) {
  const paras = new Map([...paragraphs(doc)].map(({ path, para }) => [JSON.stringify(path), { path, para }]));
  const home = paras.keys().next().value;
  if (home === undefined || !comments?.length) return doc;
  const at = new Map(); // paragraph → offset → [ends, starts]
  const put = (key, offset, text, start) => {
    if (!at.has(key)) at.set(key, new Map());
    const m = at.get(key);
    if (!m.has(offset)) m.set(offset, ["", ""]);
    m.get(offset)[start ? 1 : 0] += text;
  };
  comments.forEach((c, n) => {
    const path = c.anchor?.kind === "text" ? parsePath(c.anchor.path) : null;
    const known = path && paras.has(JSON.stringify(path));
    const key = known ? JSON.stringify(path) : home;
    const len = paraLength(paras.get(key).para);
    const from = known ? Math.min(c.anchor.from || 0, len) : 0;
    const to = known ? Math.min(Math.max(from, c.anchor.to ?? from), len) : 0;
    if (to > from) {
      put(key, from, marker(n), true);
      put(key, to, marker(n, true), false);
    } else put(key, from, marker(n) + marker(n, true), true);
  });
  for (const [key, points] of at) {
    const { path, para } = paras.get(key);
    let runs = para.runs;
    for (const [offset, [ends, starts]] of [...points].sort((a, b) => b[0] - a[0])) runs = insertRuns(runs, offset, [{ text: ends + starts }]);
    doc = setBlock(doc, path, { ...para, runs });
  }
  return doc;
}

export function splitMarkers(runs) {
  if (!runs.some((r) => isText(r) && r.text.includes(CLOSE))) return runs;
  const out = [];
  for (const r of runs) {
    if (!isText(r)) {
      out.push(r);
      continue;
    }
    let i = 0;
    for (const m of r.text.matchAll(MARK)) {
      if (m.index > i) out.push({ ...r, text: r.text.slice(i, m.index) });
      out.push({ type: m[1] === START ? "cstart" : "cend", n: Number(m[2]) });
      i = m.index + m[0].length;
    }
    if (i < r.text.length) out.push({ ...r, text: r.text.slice(i) });
  }
  return out;
}

// ------------------------------------------------------------------------------------- OpenDocument annotations

/** The annotation elements of a thread. Replies carry loext:parent-name, which LibreOffice Writer understands. */
export function odfAnnotations(c, name, attrs = "") {
  return [c, ...(c.replies || [])]
    .map((m, k) => {
      const own = `${attrs} office:name="${name}${k ? `-${k}` : ""}"${k ? ` loext:parent-name="${name}"` : ""}${c.resolved ? ' loext:resolved="true"' : ""}`;
      return `<office:annotation${own}><dc:creator>${esc(m.author || "")}</dc:creator><dc:date>${isoTime(m.ts)}</dc:date>${String(m.text).split("\n").map((x) => `<text:p>${esc(x)}</text:p>`).join("")}</office:annotation>`;
    })
    .join("");
}

/** Text of the paragraphs and lists of an annotation. */
export function annotationText(el) {
  const line = (n) => n.children.map((c) => (typeof c === "string" ? c : c.name === "text:line-break" ? "\n" : c.name === "text:tab" ? "\t" : c.name === "text:s" ? " ".repeat(Math.min(100, Number(c.attrs["text:c"]) || 1)) : line(c))).join("");
  return findAll(el, "text:p").map(line).join("\n").trim();
}

/** Adds an annotation to `comments` as a new thread (returns its number) or as a reply (returns null). */
export function addOdfComment(el, comments, names, anchor = { kind: "doc" }) {
  const msg = { author: textOf(child(el, "dc:creator")).trim(), ts: parseTime(textOf(child(el, "dc:date"))), text: annotationText(el) };
  if (!msg.text) return null;
  const parent = names.get(attr(el, "parent-name"));
  const name = attr(el, "office:name");
  if (parent) {
    (comments[parent.n].replies ||= []).push(msg);
    if (name) names.set(name, { n: parent.n, root: false });
    return null;
  }
  const n = comments.push({ anchor, ...msg, ...(attr(el, "resolved") === "true" ? { resolved: true } : {}) }) - 1;
  if (name) names.set(name, { n, root: true });
  return n;
}

const bare = (list) => list.map((p) => (p.runs ? { ...p, runs: mergeRuns(splitMarkers(p.runs).filter((r) => r.type !== "cstart" && r.type !== "cend")) } : p));

/** `comments` are in marker order. A range that ends in a later paragraph is kept up to the end of its first one. */
export function unmarkComments(doc, comments) {
  if (!comments.length) return doc;
  const open = new Map();
  for (const { path, para } of [...paragraphs(doc)]) {
    const parts = splitMarkers(para.runs);
    if (parts === para.runs) continue;
    const runs = [];
    let offset = 0;
    for (const r of parts) {
      if (r.type === "cstart") open.set(r.n, { path, from: offset, to: null });
      else if (r.type === "cend") {
        const o = open.get(r.n);
        if (o) o.to = o.path === path ? offset : Infinity;
      } else {
        runs.push(r);
        offset += isText(r) ? r.text.length : 1;
      }
    }
    doc = setBlock(doc, path, { ...para, runs: mergeRuns(runs) });
  }
  comments.forEach((c, n) => {
    const o = open.get(n);
    if (!o) return void (c.anchor = { kind: "doc" });
    const text = paraText(getBlock(doc, o.path));
    const to = Math.max(o.from, Math.min(o.to ?? o.from, text.length)); // a start without an end marks a point
    const quote = text.slice(o.from, Math.min(to, o.from + 200)).trim();
    c.anchor = { kind: "text", path: JSON.stringify(o.path), from: o.from, to, ...(quote ? { quote } : {}) };
  });
  const footnotes = Object.fromEntries(Object.entries(doc.footnotes || {}).map(([k, v]) => [k, bare(v)]));
  return { ...doc, ...Object.fromEntries(HF_KEYS.filter((k) => doc[k]).map((k) => [k, bare(doc[k])])), footnotes };
}

// Follows elements of a page through edits of its source. Element numbers (data-of in the preview, ids in the parse) are
// positions in document order, so they change with every element that is added or removed before them.
//
// Public API
//   mapElement(before, after, id, changes?) -> the id of the same element in `after` (both from parseHtml), or null when
//                                       it is gone. `changes` = the CodeMirror ChangeDesc between the two sources; without
//                                       it equal neighbors (three identical cards) cannot be told apart for certain.
//   startTagRange(source, el)        -> { from, to, own } the start tag; own: no other element begins on its lines
//   findMadeSource(files, hints)     -> { file, from, to } | null   where a script writes an element: `hints` describe it
//                                       and its parents as the page shows them, `files` = [{ path, text, skip? }]
// Pure: no DOM, no CodeMirror import (a ChangeDesc is only asked for mapPos). docs/code-studio.md ▸ "Preview and code".
import { changedRange } from "./live-patch.js";

const NAME = (el) => 1 + el.tag.length; // "<" and the tag name
const signature = (P, el) => P.source.slice(el.open.start, el.open.end);

/** The element of `P` that starts exactly at `offset`, or null (elements are in document order). */
function elementStartingAt(P, offset) {
  let lo = 0;
  let hi = P.elements.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = P.elements[mid].start;
    if (s === offset) return P.elements[mid];
    if (s < offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}

/** Pairs of equal entries of two lists (longest common subsequence), as a Map index → index. */
function align(a, b) {
  const out = new Map();
  if (a.length * b.length > 4e6) return out;
  const w = b.length + 1;
  const len = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out.set(i++, j++);
    else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
    else j++;
  }
  return out;
}

export function mapElement(before, after, id, changes = null) {
  const el = before?.elements[id];
  if (!el || !after) return null;
  if (before === after || before.source === after.source) return after.elements[id] ? id : null;
  // 1. the "<name" was not touched: the element is where the edit moved it
  if (changes) {
    const from = changes.mapPos(el.start, 1);
    if (changes.mapPos(el.start + NAME(el), -1) - from === NAME(el)) {
      const hit = elementStartingAt(after, from);
      if (hit?.tag === el.tag) return hit.id;
    }
  }
  // 2. the same elements in the same order (formatting, a renamed class): the number stays
  const A = before.elements;
  const B = after.elements;
  if (A.length === B.length && A.every((e, i) => e.tag === B[i].tag)) return id;
  // 3. the elements before and after the changed text keep their distance to the start and to the end
  const r = changedRange(before.source, after.source);
  if (!changes && el.open.end <= r.from) return B[id]?.start === el.start && B[id].tag === el.tag ? id : null;
  const shift = after.source.length - before.source.length;
  if (!changes && el.start >= r.oldTo) return elementStartingAt(after, el.start + shift)?.id ?? null;
  // 4. inside the changed text: pair the elements by their start tags
  let lo = 0;
  while (lo < A.length && A[lo].open.end <= r.from) lo++;
  let hiA = A.length;
  while (hiA > lo && A[hiA - 1].start >= r.oldTo) hiA--;
  const hiB = Math.max(lo, B.length - (A.length - hiA));
  const a = A.slice(lo, hiA);
  const b = B.slice(lo, hiB);
  if (id < lo || id >= hiA) return null;
  if (a.length === b.length && a.every((e, i) => e.tag === b[i].tag)) return id;
  const hit = align(a.map((e) => signature(before, e)), b.map((e) => signature(after, e))).get(id - lo);
  return hit === undefined ? null : lo + hit;
}

export function startTagRange(source, el) {
  const s = String(source ?? "");
  const { start, end } = el.open;
  const lineStart = s.lastIndexOf("\n", start - 1) + 1;
  let lineEnd = s.indexOf("\n", Math.max(start, end - 1));
  if (lineEnd < 0) lineEnd = s.length;
  const own = !s.slice(lineStart, start).trim() && (el.end >= lineEnd || !s.slice(el.end, lineEnd).trim()) && !s.slice(end, Math.min(lineEnd, el.end)).match(/<[a-z]/i);
  return { from: start, to: end, own };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const squash = (s) => s.replace(/\s+/g, " ").trim();
const MAX_TEXT = 600000;

/** Every place in `text` where the start tag described by `hint` is written out. */
function placesOf(text, hint) {
  const out = [];
  if (!/^[a-z][\w-]*$/i.test(hint.tag || "")) return out;
  const re = new RegExp(`<${escapeRe(hint.tag)}(?=[\\s>/])[^<>]*>`, "gi");
  for (let m; (m = re.exec(text)); ) {
    const attr = (name) => squash(new RegExp(`\\s(?:${name})\\s*=\\s*\\\\?["'\`]([^"'\`\\\\]*)`, "i").exec(m[0])?.[1] || "");
    if (hint.id ? attr("id") !== hint.id : hint.cls ? attr("class|className") !== squash(hint.cls) : !hint.text || !squash(text.slice(re.lastIndex, re.lastIndex + 200)).startsWith(squash(hint.text).slice(0, 40))) continue;
    out.push({ from: m.index, to: m.index + m[0].length });
  }
  return out;
}

export function findMadeSource(files, hints) {
  for (const hint of hints || []) {
    if (!hint || typeof hint !== "object") continue;
    const found = [];
    for (const f of files) {
      if (typeof f.text !== "string" || f.text.length > MAX_TEXT) continue;
      for (const p of placesOf(f.text, hint)) if (!f.skip?.(p.from)) found.push({ file: f.path, ...p });
    }
    if (found.length === 1) return found[0];
    if (found.length) return null; // written in several places: any of them could be the wrong one
  }
  return null;
}

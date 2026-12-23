// Keeps the anchors of Office comments on their text and cells while the document changes. Pure (no DOM); used by
// ui/collab/comments-host.js; tests/collab/office-follow.test.js.
//
// Public API
//   mapTextAnchor(before, after, anchor) → anchor   word processor: compares the two models (they share unchanged
//                                                   blocks), so it works for typing, paste, undo and remote edits alike
//   mapCellAnchor(anchor, move) → anchor            spreadsheet: move = { sid, axis: "row"|"col", at, n } for inserted
//                                                   (n > 0) and deleted (n < 0) rows or columns, or
//                                                   { sid, range, to: { sid, r, c } } for cells that were cut and pasted
// Both return the same object when nothing changes. When the commented text is deleted the anchor stays as a point
// and keeps its quote; it takes hold again when that text comes back nearby (cut and paste). A comment on a deleted
// row moves to the row that took its place.
import { paraText } from "../engine/office/model.js";
import { colName, parseRef } from "../office/toolkit/selection.js";

const parsePath = (p) => {
  try {
    const v = JSON.parse(p);
    return Array.isArray(v) && v.length && v.every(Number.isInteger) ? v : null;
  } catch {
    return null;
  }
};

/** Paragraphs of blocks [from, to) with their start in the joined text. */
function flatten(blocks, from, to) {
  const list = [];
  let start = 0;
  const add = (path, para) => {
    const text = paraText(para);
    list.push({ path, para, text, start });
    start += text.length + 1;
  };
  for (let i = from; i < to; i++) {
    const b = blocks[i];
    if (b.type === "paragraph") add([i], b);
    else if (b.type === "table") b.rows.forEach((row, r) => row.cells.forEach((cell, c) => cell.blocks.forEach((p, j) => add([i, r, c, j], p))));
  }
  return { list, text: list.map((x) => x.text).join("\n") };
}

/** Moves the range from..to of text `a` to text `b`, which differ in one place. */
function mapRange(a, b, from, to) {
  const max = Math.min(a.length, b.length);
  let pre = 0;
  while (pre < max && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < max - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const tail = a.length - suf;
  const delta = b.length - a.length;
  const end = (o) => (o <= pre ? o : o >= tail ? o + delta : b.length - suf);
  if (from === to) return [end(from), end(from)];
  const start = from >= tail ? from + delta : from <= pre ? from : pre;
  return [start, Math.max(start, end(to))];
}

export function mapTextAnchor(before, after, anchor) {
  const path = anchor?.kind === "text" ? parsePath(anchor.path) : null;
  if (!path || before === after || !before?.blocks || !after?.blocks) return anchor;
  const A = before.blocks;
  const B = after.blocks;
  if (A === B) return anchor;
  const max = Math.min(A.length, B.length);
  let pre = 0;
  while (pre < max && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < max - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const place = (p, from, to) => {
    const next = { ...anchor, path: JSON.stringify(p), from, to };
    return next.path === anchor.path && from === anchor.from && to === anchor.to ? anchor : next;
  };
  const from0 = anchor.from || 0;
  const to0 = Math.max(from0, anchor.to ?? from0);
  if (path[0] < pre) return anchor;
  if (path[0] >= A.length - suf) return place([path[0] + B.length - A.length, ...path.slice(1)], from0, to0);
  const a = flatten(A, pre, A.length - suf);
  const b = flatten(B, pre, B.length - suf);
  const k = a.list.findIndex((x) => x.path.join() === path.join());
  if (k < 0) return anchor;
  if (!b.list.length) return B.length ? place([Math.min(pre, B.length - 1)], 0, 0) : anchor; // the paragraph is gone: the one that follows
  const own = a.list[k];
  const same = b.list.find((x) => x.para === own.para); // moved, but not edited
  if (same) return place(same.path, from0, to0);
  let hit;
  if (a.list.length === b.list.length) {
    const [from, to] = mapRange(own.text, b.list[k].text, from0, to0);
    hit = place(b.list[k].path, from, to);
    if (to > from || !anchor.quote) return hit;
  } else {
    const [from, to] = mapRange(a.text, b.text, own.start + from0, own.start + to0);
    const e = b.list.find((x) => from <= x.start + x.text.length) || b.list[b.list.length - 1];
    const f = Math.max(0, Math.min(from - e.start, e.text.length));
    hit = place(e.path, f, Math.max(f, Math.min(to - e.start, e.text.length)));
    if (hit.to > hit.from || !anchor.quote) return hit;
  }
  // the text is gone from its place: did it move within the changed part?
  const q = anchor.quote;
  const found = q ? b.list.filter((x) => x.text.includes(q)) : [];
  if (found.length === 1) {
    const i = found[0].text.indexOf(q);
    return place(found[0].path, i, i + q.length);
  }
  return hit;
}

const CELL = /^cell:(.+)!([A-Z]{1,3}\d+)$/;

export function mapCellAnchor(anchor, move) {
  const m = anchor?.kind === "item" ? CELL.exec(anchor.item || "") : null;
  if (!m || m[1] !== move.sid) return anchor;
  let { r, c } = parseRef(m[2]);
  let sid = m[1];
  if (move.range) {
    const g = move.range;
    if (r < g.r0 || r > g.r1 || c < g.c0 || c > g.c1) return anchor;
    r += move.to.r - g.r0;
    c += move.to.c - g.c0;
    sid = move.to.sid;
  } else {
    const shift = (i) => (i < move.at ? i : move.n < 0 && i < move.at - move.n ? move.at : i + move.n);
    if (move.axis === "row") r = shift(r);
    else c = shift(c);
  }
  const item = `cell:${sid}!${colName(c)}${r + 1}`;
  return item === anchor.item ? anchor : { ...anchor, item };
}

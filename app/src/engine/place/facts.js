// What is wrong with a finished layout, measured on boxes and the same for every studio. Pure.
//   findFaults(layout) → [{ kind, ids, page, px, ...words }]     worst first; only things a person would see as a mistake
//   faultKey(f) → string                                         the same fault before and after a change
//   sayFault(f, t) → string                                      one plain sentence, for the model (English) and the person
//   brokenWord(text, lines) → string | ""                        a word that a line break cuts in two
//
// layout: { space: { w, h } | null, screens?, items: [{ id, name, type, box, rows?, text?, size?, z, page?, screen?, parent?,
//           from?, to?, link?, points?, solid?, seen?, broken?, turned?, box3? }] }        made by vibe/place/boxes.js
//   rows   where the words really are, one tight box per line      seen   the box has a fill or an outline
//   solid  the fill hides what is below                            turned rotated: its box says little
//
// Every rule leans to silence: words on a photo, a badge on a corner and shapes that overlap on purpose are design.
const right = (b) => b.x + b.w;
const bottom = (b) => b.y + b.h;
const r1 = (v) => Math.round(v * 10) / 10;
const area = (b) => Math.max(0, b.w) * Math.max(0, b.h);
export const cut = (a, b) => ({ w: Math.min(right(a), right(b)) - Math.max(a.x, b.x), h: Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) });
const cutArea = (a, b) => ((c) => Math.max(0, c.w) * Math.max(0, c.h))(cut(a, b));
/** How far a sticks out of b, in px. */
export const over = (a, b) => Math.max(0, b.x - a.x, b.y - a.y, right(a) - right(b), bottom(a) - bottom(b));
const inside = (a, b, tol = 1) => over(a, b) <= tol;

export function union(list) {
  const l = list.filter((b) => b && Number.isFinite(b.x + b.y + b.w + b.h));
  if (!l.length) return null;
  const x = Math.min(...l.map((b) => b.x));
  const y = Math.min(...l.map((b) => b.y));
  return { x, y, w: Math.max(...l.map(right)) - x, h: Math.max(...l.map(bottom)) - y };
}

const LETTER = /[\p{L}\p{N}]/u;
// scripts that may break between any two characters
const ANYWHERE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

export function brokenWord(text, lines) {
  const s = String(text || "");
  let at = 0;
  for (const raw of lines.slice(0, -1)) {
    const line = String(raw || "").trim();
    if (!line) continue;
    const i = s.indexOf(line, at);
    if (i < 0) continue; // hyphenated or changed by the layout
    at = i + line.length;
    const [a, b] = [s[at - 1], s[at]];
    if (b && LETTER.test(a) && LETTER.test(b) && !ANYWHERE.test(a) && !ANYWHERE.test(b)) return `${/[^\s]*$/.exec(s.slice(0, at))[0]}|${/^[^\s]*/.exec(s.slice(at))[0]}`;
  }
  return "";
}

/** Does the line from p to q cross the box, a little inside its edge? */
export function crosses(p, q, b, inset = 4) {
  let [t0, t1] = [0, 1];
  for (const [k, lo, hi] of [[0, b.x + inset, right(b) - inset], [1, b.y + inset, bottom(b) - inset]]) {
    const d = q[k] - p[k];
    if (Math.abs(d) < 1e-9) {
      if (p[k] < lo || p[k] > hi) return false;
      continue;
    }
    const [u, v] = [(lo - p[k]) / d, (hi - p[k]) / d].sort((x, y) => x - y);
    [t0, t1] = [Math.max(t0, u), Math.min(t1, v)];
  }
  return t0 < t1;
}

const LINES = new Set(["line", "arrow", "pen", "highlighter", "connector"]);
const NO_CARD = new Set([...LINES, "text", "group", "frame", "table", "chart"]);
const WEIGHT = { broken: 6, outside: 5, leaves: 5, words: 5, covered: 5, through: 4, label: 4, spill: 3, stacked: 3 };
export const LIMIT = 1500; // things on one page; more is a drawing, not a layout

export function findFaults({ space = null, screens = [], items = [] } = {}) {
  const out = [];
  const pages = new Map();
  for (const i of items) {
    if (!i.box || !Number.isFinite(i.box.x + i.box.y + i.box.w + i.box.h)) continue;
    const key = `${i.page ?? 0}/${i.screen ?? ""}`;
    if (!pages.has(key)) pages.set(key, []);
    pages.get(key).push(i);
  }
  for (const list of pages.values()) {
    if (list.length > LIMIT) continue;
    const screen = screens.find((s) => s.id === list[0].screen);
    const page = screen || (space && { x: 0, y: 0, ...space });
    out.push(...onPage(list, page));
  }
  out.push(...inSpace(items.filter((i) => i.box3)));
  return out.sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind] || b.px - a.px);
}

/** 3D: the same box twice means one object inside the other. Everything else has world_lint. */
function inSpace(list) {
  const seen = new Map();
  const out = [];
  if (list.length > LIMIT) return out;
  for (const i of list) {
    const key = i.box3.flat().map((v) => Math.round(v * 1000)).join();
    const o = seen.get(key);
    if (o && o.parent !== i.id && i.parent !== o.id) out.push({ kind: "stacked", ids: [o.id, i.id], page: 0, px: 1, a: nameOf(o), b: nameOf(i) });
    else seen.set(key, i);
  }
  return out;
}

function onPage(list, page) {
  const out = [];
  const add = (kind, things, px, more = {}) => out.push({ kind, ids: things.map((i) => i.id), page: things[0].page ?? 0, px: r1(px), ...more });
  const byId = new Map(list.map((i) => [i.id, i]));
  const above = (a, b) => {
    for (let p = byId.get(b.id)?.parent; p; p = byId.get(p)?.parent) if (p === a.id) return true;
    return false;
  };
  const together = (a, b) => a.from === undefined || b.from === undefined || (a.to > b.from && b.to > a.from);
  const arrows = list.filter((i) => LINES.has(i.type));
  const words = list.filter((i) => i.text?.trim() && i.rows?.length && !i.turned && !LINES.has(i.type));
  const shapes = list.filter((i) => !NO_CARD.has(i.type) && !i.turned && area(i.box) > 0);
  const slack = (i) => Math.max(2, (i.size || 12) * 0.12);

  for (const i of words) {
    const ink = union(i.rows);
    if (i.broken) add("broken", [i], 0, { a: nameOf(i), word: i.broken.replace("|", "") });
    if (page && ink && over(ink, page) > slack(i)) add("outside", [i], over(ink, page), { a: nameOf(i) });
    if (i.type !== "text" || i.seen) {
      const px = over(ink, i.box);
      if (i.seen && px > slack(i)) add("spill", [i], px, { a: nameOf(i) });
    } else {
      // the card below: the smallest shape that holds most of the words
      const card = shapes.filter((s) => s !== i && s.seen && s.z < i.z && together(s, i) && cutArea(ink, s.box) >= area(ink) * 0.55 && !(page && area(s.box) >= area(page) * 0.9)).sort((a, b) => area(a.box) - area(b.box))[0];
      const px = card ? over(ink, card.box) : 0;
      if (px > slack(i)) add("leaves", [i, card], px, { a: nameOf(i), b: nameOf(card) });
    }
  }
  for (let n = 0; n < words.length; n++) {
    const a = words[n];
    for (const b of words.slice(n + 1)) {
      if (!together(a, b)) continue;
      const need = 0.2 * Math.min(a.size || 12, b.size || 12);
      const px = Math.max(0, ...a.rows.flatMap((p) => b.rows.map((q) => ((c) => (c.w > 2 && c.h > need ? Math.min(c.w, c.h) : 0))(cut(p, q)))));
      if (px) add("words", [a, b], px, { a: nameOf(a), b: nameOf(b) });
    }
    for (const s of shapes) {
      if (s === a || !s.solid || s.z < a.z || above(s, a) || !together(s, a)) continue;
      const hidden = a.rows.reduce((sum, r) => sum + cutArea(r, s.box), 0);
      if (hidden > a.rows.reduce((sum, r) => sum + area(r), 0) * 0.15) add("covered", [a, s], Math.sqrt(hidden), { a: nameOf(a), b: nameOf(s) });
    }
  }
  for (let n = 0; n < shapes.length; n++)
    for (const b of shapes.slice(n + 1)) {
      const a = shapes[n];
      if (a.type === b.type && a.solid && b.solid && !above(a, b) && !above(b, a) && together(a, b) && ["x", "y", "w", "h"].every((k) => Math.abs(a.box[k] - b.box[k]) <= 1)) add("stacked", [a, b], Math.min(a.box.w, a.box.h), { a: nameOf(a), b: nameOf(b) });
    }
  for (const a of arrows) {
    if (!a.link || !a.points || a.points.length < 2) continue;
    const ends = a.link.map((id) => byId.get(id)?.box).filter(Boolean);
    const others = [...shapes, ...list.filter((i) => ["text", "sticky", "table", "chart"].includes(i.type) && !shapes.includes(i))];
    for (const s of others) {
      if (a.link.includes(s.id) || ends.some((e) => inside(e, s.box))) continue; // a background behind both ends
      if (a.points.slice(1).some((q, k) => crosses(a.points[k], q, s.box))) add("through", [a, s], Math.min(s.box.w, s.box.h), { a: nameOf(a), b: nameOf(s) });
    }
  }
  const labels = arrows.filter((a) => a.text?.trim() && a.rows?.length);
  for (const a of labels)
    for (const b of [...words, ...labels]) {
      if (b === a || (labels.includes(b) && b.id < a.id)) continue;
      const px = Math.max(0, ...a.rows.flatMap((p) => b.rows.map((q) => ((c) => (c.w > 2 && c.h > 2 ? Math.min(c.w, c.h) : 0))(cut(p, q)))));
      if (px) add("label", [a, b], px, { a: nameOf(a), b: nameOf(b) });
    }
  return out;
}

const nameOf = (i) => ((s) => (s.length > 40 ? `${s.slice(0, 38).trim()}…` : s))(String(i.text?.trim() || i.name || "").replace(/\s+/g, " "));

export const faultKey = (f) => `${f.kind}:${[...f.ids].sort().join("+")}`;

/** English without the catalog, for the model. */
export const plain = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "");

export function sayFault(f, t = plain) {
  const v = { a: f.a, b: f.b, word: f.word, px: Math.max(1, Math.round(f.px)) };
  if (f.kind === "broken") return t("The word “{word}” is broken in the middle.", v);
  if (f.kind === "outside") return t("“{a}” leaves the page by {px} px.", v);
  if (f.kind === "leaves") return f.b ? t("“{a}” sticks {px} px out of “{b}”.", v) : t("“{a}” sticks {px} px out of its card.", v);
  if (f.kind === "spill") return t("The words “{a}” are {px} px too large for their box.", v);
  if (f.kind === "words") return t("“{a}” and “{b}” lie on each other.", v);
  if (f.kind === "covered") return f.b ? t("“{b}” covers the words “{a}”.", v) : t("A shape covers the words “{a}”.", v);
  if (f.kind === "stacked") return f.a && f.b ? t("“{a}” and “{b}” lie exactly on each other.", v) : t("Two shapes lie exactly on each other.", v);
  if (f.kind === "through") return f.b ? t("An arrow runs across “{b}”.", v) : t("An arrow runs across a shape.", v);
  return t("The words “{a}” on an arrow lie on “{b}”.", v);
}

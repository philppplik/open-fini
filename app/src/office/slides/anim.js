// Object animations of a slide: pure model, order and state (no DOM). Tests: tests/office/slides-anim.test.js, guide:
// docs/office-slides.md ▸ Animations. Player: anim-player.js, files: anim-io.js, panel: anim-panel.js.
//
//   slide.anims = Anim[] in playing order (missing when there are none)
//   Anim = { id, ord (fractional key), el (element id), para? (only this paragraph, from 0),
//            kind: "in" | "emphasis" | "out" | "path", effect (EFFECTS[kind]), start: "click" | "with" | "after",
//            dur (s), delay (s), dir? ("left" | "right" | "top" | "bottom": the side it comes from or leaves to),
//            amount? (grow: scale factor, spin: degrees), path? ("M0 0L240 0": px from the object's place) }
//   normAnims(list, newId), animsOf(slide) (only those whose target exists), makeAnim(kind, effect, el, extra)
//   showSteps(slide) → [{ auto, dur, items: [{ anim, at, base }] }]   one step per click; auto: starts by itself
//   showState(slide, steps, done, t, size) → Map(key → State)         `done` steps finished, the next one at t seconds
//   State = { visible, opacity, tx, ty, scale, rot, clip }            key: targetKey(anim)
//   moveAnim, patchAnim, removeAnims, splitParagraphs: change the list of a slide
//   parsePath, formatPath, pathPoint(path, p), bendPath(path, x, y) (the handle moves to x, y), pathHandle(path)

export const EFFECTS = { in: ["appear", "fade", "fly", "wipe", "zoom"], emphasis: ["pulse", "grow", "spin", "teeter"], out: ["appear", "fade", "fly", "wipe", "zoom"], path: ["path"] };
export const STARTS = ["click", "with", "after"];
export const DIRS = ["left", "right", "top", "bottom"];
export const PATHS = {
  right: "M0 0L240 0",
  left: "M0 0L-240 0",
  up: "M0 0L0 -160",
  down: "M0 0L0 160",
  arc: "M0 0C60 -120 180 -120 240 0",
  circle: "M0 0C44 0 80 36 80 80C80 124 44 160 0 160C-44 160 -80 124 -80 80C-80 36 -44 0 0 0Z",
};
const DURATION = { spin: 1, grow: 0.5, pulse: 0.5, teeter: 1, path: 1.5, appear: 0 };
const MAX = 500;

const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== "" ? +v : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r3 = (v) => Math.round(v * 1000) / 1000 || 0;

export const hasDir = (a) => a.effect === "fly" || a.effect === "wipe";
export const hasAmount = (a) => a.effect === "grow" || a.effect === "spin";
export const targetKey = (a) => (a.para === undefined ? a.el : `${a.el}#${a.para}`);

export function normAnim(a, newId) {
  const kind = EFFECTS[a?.kind] ? a.kind : "in";
  const effect = EFFECTS[kind].includes(a?.effect) ? a.effect : kind === "in" || kind === "out" ? "fade" : EFFECTS[kind][0];
  const out = { id: typeof a?.id === "string" && a.id ? a.id.slice(0, 64) : newId("a"), ord: a?.ord, el: String(a?.el || "").slice(0, 64), kind, effect, start: STARTS.includes(a?.start) ? a.start : "click", dur: effect === "appear" ? 0 : r3(clamp(num(a?.dur, DURATION[effect] ?? 0.5), 0.01, 60)), delay: r3(clamp(num(a?.delay, 0), 0, 60)) };
  if (Number.isInteger(a?.para) && a.para >= 0) out.para = Math.min(a.para, 9999);
  if (hasDir(out)) out.dir = DIRS.includes(a?.dir) ? a.dir : effect === "fly" ? "bottom" : "left";
  if (effect === "grow") out.amount = r3(clamp(num(a?.amount, 1.5), 0.05, 20));
  if (effect === "spin") out.amount = r3(clamp(num(a?.amount, 360), -3600, 3600));
  if (kind === "path") {
    const path = parsePath(a?.path);
    out.path = path ? formatPath(path) : PATHS.right;
  }
  return out;
}

export const normAnims = (list, newId) => (Array.isArray(list) ? list.slice(0, MAX).map((a) => normAnim(a, newId)).filter((a) => a.el) : []);
export const makeAnim = (kind, effect, el, extra = {}) => ({ kind, effect, el, start: "click", ...extra });

const paragraphCount = (e) => (typeof e.text === "string" ? e.text.split("\n").length : 0);
/** Animations whose object (and paragraph) exists. Others are kept in the model: in a room the object may arrive later. */
export function animsOf(slide) {
  if (!slide?.anims?.length) return [];
  const els = new Map(slide.elements.map((e) => [e.id, e]));
  return slide.anims.filter((a) => els.has(a.el) && (a.para === undefined || a.para < paragraphCount(els.get(a.el))));
}

// ---------------------------------------------------------------- playing

export function showSteps(slide) {
  const steps = [];
  let step = null;
  let base = 0;
  for (const anim of animsOf(slide)) {
    if (!step || anim.start === "click") {
      step = { auto: anim.start !== "click", dur: 0, items: [] };
      base = 0;
      steps.push(step);
    } else if (anim.start === "after") base = step.dur;
    step.items.push({ anim, at: r3(base + anim.delay), base });
    step.dur = Math.max(step.dur, r3(base + anim.delay + anim.dur));
  }
  return steps;
}

const easeOut = (p) => 1 - (1 - p) ** 3;
const easeIn = (p) => p ** 3;
const easeBoth = (p) => (p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2);

/** Offset that puts an object just outside the slide on one side. */
function outside(e, dir, { w, h }) {
  if (dir === "left") return [-(e.x + e.w), 0];
  if (dir === "right") return [w - e.x, 0];
  return dir === "top" ? [0, -(e.y + e.h)] : [0, h - e.y];
}

/** What is left visible: `p` of the box, starting at side `dir` (entering), or everything but that part (leaving). */
function wipe(dir, p, leaving) {
  const side = { top: 0, right: 1, bottom: 2, left: 3 }[dir];
  const inset = [0, 0, 0, 0];
  inset[leaving ? side : (side + 2) % 4] = r3((leaving ? p : 1 - p) * 100);
  return `inset(${inset.map((v) => `${v}%`).join(" ")})`;
}

function apply(st, a, p, e, size) {
  if (a.kind === "in" || a.kind === "out") {
    const leaving = a.kind === "out";
    st.visible = leaving ? p < 1 : true;
    if (p >= 1) return;
    if (a.effect === "fade") st.opacity *= leaving ? 1 - p : p;
    else if (a.effect === "zoom") st.scale *= leaving ? 1 - easeIn(p) : easeOut(p);
    else if (a.effect === "wipe") st.clip = wipe(a.dir, p, leaving);
    else if (a.effect === "fly") {
      const [x, y] = outside(e, a.dir, size);
      const k = leaving ? easeIn(p) : 1 - easeOut(p);
      st.tx += x * k;
      st.ty += y * k;
    }
  } else if (a.effect === "pulse") {
    const k = p < 1 ? Math.sin(Math.PI * p) : 0;
    st.scale *= 1 + 0.08 * k;
    st.opacity *= 1 - 0.4 * k;
  } else if (a.effect === "teeter") st.rot += p < 1 ? 4 * Math.sin(p * Math.PI * 4) : 0;
  else if (a.effect === "grow") st.scale *= 1 + (a.amount - 1) * easeBoth(p);
  else if (a.effect === "spin") st.rot += a.amount * easeBoth(p);
  else if (a.kind === "path") [st.px, st.py] = pathPoint(a.path, easeBoth(p)); // every path starts at the object's own place
}

export function showState(slide, steps, done, t, size) {
  const els = new Map(slide.elements.map((e) => [e.id, e]));
  const out = new Map();
  for (const s of steps) for (const { anim } of s.items) {
    const k = targetKey(anim);
    if (!out.has(k)) out.set(k, { visible: true, opacity: 1, tx: 0, ty: 0, scale: 1, rot: 0, clip: "", px: 0, py: 0 });
    const st = out.get(k);
    if (st.first === undefined && (anim.kind === "in" || anim.kind === "out")) st.visible = !(st.first = anim.kind === "in");
  }
  steps.forEach((s, i) => {
    if (i > done || (i === done && t == null)) return;
    for (const { anim, at } of s.items) {
      const time = i < done ? Infinity : t;
      if (time < at) continue;
      apply(out.get(targetKey(anim)), anim, anim.dur ? Math.min(1, (time - at) / anim.dur) : 1, els.get(anim.el), size);
    }
  });
  for (const st of out.values()) {
    st.tx = r3(st.tx + st.px);
    st.ty = r3(st.ty + st.py);
    for (const k of ["px", "py", "first"]) delete st[k];
  }
  return out;
}

// ---------------------------------------------------------------- changing the list

/** Moves one animation to `to` (index in the list without it). */
export function moveAnim(anims, id, to) {
  const a = anims.find((x) => x.id === id);
  if (!a) return anims;
  const rest = anims.filter((x) => x.id !== id);
  rest.splice(clamp(to, 0, rest.length), 0, { ...a, ord: undefined });
  return rest;
}
export const patchAnim = (anims, id, patch) => anims.map((a) => (a.id === id ? { ...a, ...patch } : a));
export const removeAnims = (anims, ids) => anims.filter((a) => !ids.includes(a.id));

/** One animation per paragraph with text; the first keeps its start, the others follow click by click. */
export function splitParagraphs(anims, id, element) {
  const i = anims.findIndex((a) => a.id === id);
  const paras = String(element?.text || "").split("\n").map((s, k) => (s.trim() ? k : -1)).filter((k) => k >= 0);
  if (i < 0 || anims[i].para !== undefined || paras.length < 2) return anims;
  const { id: _, ord, ...a } = anims[i];
  return [...anims.slice(0, i), ...paras.map((para, k) => ({ ...a, para, ...(k ? { start: "click", delay: 0 } : {}) })), ...anims.slice(i + 1)];
}

// ---------------------------------------------------------------- motion paths

/** "M0 0L10 0C…Z" (also relative commands and PowerPoint's final E) → [["M", x, y], …]; null when it is not a path. */
export function parsePath(s) {
  if (typeof s !== "string" || s.length > 20000) return null;
  const tok = s.match(/[a-df-z]|(?<![\d.])e|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  const need = { M: 2, L: 2, C: 6, H: 1, V: 1, Z: 0, E: 0 };
  const out = [];
  let i = 0;
  let cmd = null;
  let x = 0;
  let y = 0;
  while (i < tok.length) {
    if (/^[a-z]$/i.test(tok[i])) cmd = tok[i++];
    const C = cmd?.toUpperCase();
    if (!(C in need)) return null;
    if (C === "E") break;
    if (C === "Z") {
      out.push(["Z"]);
      cmd = null;
      continue;
    }
    const v = tok.slice(i, i + need[C]).map(Number);
    if (v.length < need[C] || v.some((n) => !Number.isFinite(n))) return null;
    i += need[C];
    const [dx, dy] = cmd === C ? [0, 0] : [x, y];
    const abs = C === "H" ? [v[0] + dx, y] : C === "V" ? [x, v[0] + dy] : v.map((n, k) => n + (k % 2 ? dy : dx));
    [x, y] = abs.slice(-2);
    if (Math.max(...abs.map(Math.abs)) > 1e5) return null;
    out.push([C === "H" || C === "V" ? "L" : C, ...abs]);
    if (C === "M") cmd = cmd === "m" ? "l" : "L";
  }
  return out.length > 1 && out[0][0] === "M" ? out : null;
}
export const formatPath = (cmds, digits = 2) => cmds.map(([c, ...v]) => c + v.map((n) => +n.toFixed(digits) || 0).join(" ")).join("");

const cache = new Map();
/** The path as points with their distance from the start. */
function points(path) {
  if (cache.has(path)) return cache.get(path);
  const pts = [];
  let start = [0, 0];
  const add = (x, y) => {
    const q = pts.at(-1);
    pts.push([x, y, q ? q[2] + Math.hypot(x - q[0], y - q[1]) : 0]);
  };
  for (const [c, ...v] of parsePath(path) || []) {
    if (c === "M") add(...(start = v));
    else if (c === "L") add(...v);
    else if (c === "Z") add(...start);
    else {
      const [x0, y0] = pts.at(-1);
      for (let k = 1; k <= 24; k++) {
        const t = k / 24;
        const u = 1 - t;
        const at = (p0, p1, p2, p3) => u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
        add(at(x0, v[0], v[2], v[4]), at(y0, v[1], v[3], v[5]));
      }
    }
  }
  if (cache.size > 200) cache.clear();
  cache.set(path, pts);
  return pts;
}

export function pathPoint(path, p) {
  const pts = points(path);
  if (!pts.length) return [0, 0];
  const d = clamp(p, 0, 1) * pts.at(-1)[2];
  const i = Math.max(1, pts.findIndex((q) => q[2] >= d));
  const [a, b] = [pts[i - 1], pts[i] || pts[i - 1]];
  const k = b[2] > a[2] ? (d - a[2]) / (b[2] - a[2]) : 1;
  return [r3(a[0] + (b[0] - a[0]) * k), r3(a[1] + (b[1] - a[1]) * k)];
}

/** The point to drag: the end, or the middle of a closed path. */
export function pathHandle(path) {
  const end = pathPoint(path, 1);
  const start = pathPoint(path, 0);
  return Math.hypot(end[0] - start[0], end[1] - start[1]) > 1 ? end : pathPoint(path, 0.5);
}

/** Turns and scales the path around its start so that its handle lands on x, y. */
export function bendPath(path, x, y) {
  const [hx, hy] = pathHandle(path);
  const l2 = hx * hx + hy * hy;
  if (l2 < 1 || Math.hypot(x, y) < 1) return path;
  const c = (x * hx + y * hy) / l2;
  const s = (y * hx - x * hy) / l2;
  return formatPath((parsePath(path) || []).map(([k, ...v]) => {
    const out = [k];
    for (let i = 0; i < v.length; i += 2) out.push(v[i] * c - v[i + 1] * s, v[i] * s + v[i + 1] * c);
    return out;
  }));
}
/** Multiplies x and y (slide fractions in files ↔ px in the deck). */
export const scalePath = (cmds, sx, sy) => cmds.map(([c, ...v]) => [c, ...v.map((n, i) => n * (i % 2 ? sy : sx))]);

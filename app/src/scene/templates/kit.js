// Scene Studio template kit (docs/scene-studio.md ▸ Templates): the few words the template modules of this folder are
// written in. A template is a function that draws a composition for a frame size and a language; everything it makes is
// ordinary clips (text, shapes, paths, keyframes), so it stays editable, and named controls point into those clips.
//
//   stage({ id, name, w, h, lang, dur, stretch }) → S       build with S, then S.done() → a composition (model.js ▸ comps)
//   S.text(str, props), S.shape(kind, props), S.path(d, props), S.solid(color, props), S.group(props)   → clip id
//     props: at, dur or until (seconds), x, y, s (scale) … go to the clip; the rest goes to its text or shape.
//     Later layers lie above earlier ones; layers that do not overlap in time share a track.
//   S.color / words / number / data / choice / bool / media (id, label, default) → a value to use in props. Using it
//     connects the property to the control: c.mix("#000000", 0.2), c.mix(otherColor, 0.5), c.on() (readable ink), c.a("80") (opacity),
//     words.line(1), words.word(0), bool.not().
//   k([t, v, ease?], …) → keyframes; E = easings; L(en, de) → the text of the language
// Invariant: pure and deterministic (ids are counted, not random), so the same input gives the same composition.
import { normalizeClip } from "../model.js";
import { inkOn, mixColor } from "../controls.js";
import { styleOf } from "./styles.js";
import { chartRows, normControls } from "../extras.js";
import { normTable, pickValue } from "../table.js";

export const E = {
  out: [0.16, 1, 0.3, 1], // fast start, long glide (the house curve)
  soft: [0.33, 1, 0.68, 1],
  in: [0.7, 0, 0.84, 0],
  inOut: [0.76, 0, 0.24, 1],
  sway: [0.37, 0, 0.63, 1],
  back: [0.34, 1.56, 0.64, 1],
  snap: [0.2, 1.3, 0.4, 1],
  lin: "linear",
  hold: "hold",
};
export const k = (...list) => ({ kf: list.map(([t, v, e]) => ({ t, v, ...(e ? { e } : {}) })) });

class Ref {
  constructor(ctl, val, o = null, alpha = "") {
    Object.assign(this, { ctl, val, o, alpha });
  }
  mix(other, amount) {
    if (other instanceof Ref) return new Ref(this.ctl, mixColor(this.val, other.val, amount), { with: other.ctl, k: amount }, this.alpha);
    return new Ref(this.ctl, mixColor(this.val, other, amount), { mix: other, k: amount }, this.alpha);
  }
  on() {
    return new Ref(this.ctl, inkOn(this.val), { on: true }, this.alpha);
  }
  a(hex) {
    return new Ref(this.ctl, this.val, this.o, hex);
  }
  line(n) {
    return new Ref(this.ctl, String(this.val).split("\n")[n] ?? "", { line: n });
  }
  /** `text` when line n has words, else nothing: numbers and marks beside a list. */
  mark(n, text) {
    return new Ref(this.ctl, String(this.val).split("\n")[n] ? text : "", { line: n, give: text });
  }
  /** One letter: column c of line r. */
  cell(r, c) {
    return new Ref(this.ctl, [...(String(this.val).split("\n")[r] ?? "")][c] ?? "", { line: r, ch: c });
  }
  word(n) {
    return new Ref(this.ctl, String(this.val).split(/\s+/).filter(Boolean)[n] ?? "", { word: n });
  }
  not() {
    return new Ref(this.ctl, !this.val || undefined, { inv: true });
  }
  times(f, b = 0) {
    return new Ref(this.ctl, this.val * f + b, { k: f, b });
  }
  /** One value of a table: last, first, change, max, min, sum, name, from, to (scene/table.js ▸ pickValue). */
  cellOf(pick, col = 1) {
    return new Ref(this.ctl, pickValue(this.val, { pick, col }), { pick, col });
  }
  pick(map) {
    return new Ref(this.ctl, map[this.val], { map });
  }
}

const CLIP_KEYS = new Set(["x", "y", "sx", "sy", "rot", "opacity", "ax", "ay", "pin", "stick", "hug", "rep", "matte", "mp", "mask", "parent", "beh", "blend", "mblur", "effects", "tin", "tout", "off", "name", "vals", "st", "in", "speed", "remap", "collapse"]);

export function stage({ id, name, w, h, lang = "en", dur = 6, stretch = null, fps = 30, u = Math.min(w, h) / 1080, style = "night", brand = null }) {
  const controls = [];
  let styled = false;
  const targets = new Map();
  const layers = [];
  let n = 0;
  const L = (en, de) => (lang === "de" && de !== undefined ? de : en);

  const control = (type, cid, label, def, extra = {}) => {
    controls.push({ id: cid, type, label, def, ...extra });
    targets.set(cid, []);
    return new Ref(cid, def);
  };
  // puts control values in and notes which property each one feeds
  const fill = (v, path, clip) => {
    if (v instanceof Ref) {
      targets.get(v.ctl).push([clip, path, ...(v.o ? [v.o] : [])]);
      return typeof v.val === "string" && v.alpha ? v.val + v.alpha : v.val;
    }
    if (Array.isArray(v)) return v.map((x, i) => fill(x, `${path}.${i}`, clip));
    if (v && typeof v === "object") {
      if (Array.isArray(v.kf)) {
        const seen = new Set();
        return {
          kf: v.kf.map((q) => {
            if (!(q.v instanceof Ref)) return q;
            const key = q.v.ctl + JSON.stringify(q.v.o);
            if (!seen.has(key)) targets.get(q.v.ctl).push([clip, path, ...(q.v.o ? [q.v.o] : [])]);
            seen.add(key);
            return { ...q, v: typeof q.v.val === "string" ? q.v.val + q.v.alpha : q.v.val };
          }),
        };
      }
      return Object.fromEntries(Object.entries(v).map(([key, x]) => [key, fill(x, path ? `${path}.${key}` : key, clip)]));
    }
    return v;
  };

  function add(type, props, inner) {
    const { at = 0, until = S.dur, dur: len = until - at, s, id: want, ...rest } = props;
    const cid = want || `l${++n}`;
    // both ends sit on frames, so the last layer ends exactly with the template
    const start = Math.round(at * fps) / fps;
    const c = { id: cid, type, start, dur: Math.round((at + len) * fps) / fps - start };
    // a layer on a motion path starts at the first point of the path
    const first = rest.mp && rest.x === undefined && /^M\s*([-\d.]+)[ ,]([-\d.]+)/.exec(rest.mp.d);
    if (first) Object.assign(c, { x: +first[1], y: +first[2] });
    const own = {};
    for (const [key, v] of Object.entries(rest)) (CLIP_KEYS.has(key) || !inner ? c : own)[key] = v;
    if (s !== undefined) c.sx = c.sy = s;
    if (inner) c[inner] = own;
    const effects = c.effects;
    delete c.effects;
    const done = fill(c, "", cid);
    // effects are kept apart: their order and ids are made here
    if (effects) done.effects = effects.map((e, i) => ({ id: `${cid}e${i}`, type: e.type, p: fill(e.p || {}, `effects.${i}.p`, cid) }));
    layers.push(done);
    return cid;
  }

  const look = styleOf(style, brand);
  const S = {
    style: look,
    logo: brand?.logo || "",
    W: w,
    H: h,
    u,
    cx: w / 2,
    cy: h / 2,
    dur,
    lang,
    L,
    tall: h > w * 1.3,
    portrait: h > w * 1.1,
    wide: w > h * 1.2,
    square: Math.abs(w / h - 1) <= 0.1,
    color: (cid, label, def) => control("color", cid, label, def),
    words: (cid, label, def, o = {}) => control("text", cid, label, def, o),
    number: (cid, label, def, o = {}) => control("number", cid, label, def, o),
    bool: (cid, label, def = true) => control("bool", cid, label, def),
    data: (cid, label, def) => control("data", cid, label, chartRows(def)),
    table: (cid, label, cols, rows) => control("table", cid, label, normTable({ cols, rows })),
    media: (cid, label, def = "") => control("media", cid, label, def),
    /** The template follows the style: it takes its colors and its headline from S.style. */
    follow: () => (styled = true),
    choice: (cid, label, def, options) => control("choice", cid, label, def, { options }),
    /** Text; `track` is the letter spacing in ems. */
    text: (text, { track = 0, size = 60, ...p } = {}) => add("text", { text, size, tracking: size * track, lineHeight: 1.05, weight: 600, ...(look.font ? { font: look.font } : {}), ...p }, "text"),
    shape: (kind, p = {}) => add("shape", { kind, ...p }, "shape"),
    rect: (p = {}) => add("shape", { kind: "rect", ...p }, "shape"),
    circle: (d, p = {}) => add("shape", { kind: "ellipse", w: d, h: d, ...p }, "shape"),
    /** A path in its own box vw × vh, drawn w wide (h follows). */
    path: (d, { vw = 100, vh = 100, w: pw = vw, h: ph = (pw * vh) / vw, fill: f = null, ...p } = {}) => add("shape", { kind: "path", d, vw, vh, w: pw, h: ph, fill: f, ...p }, "shape"),
    solid: (color, p = {}) => add("shape", { kind: "rect", w: w + 2, h: h + 2, fill: color, ...p }, "shape"),
    /** An invisible layer others move with (parent: id). */
    group: (p = {}) => add("shape", { kind: "rect", w: 100, h: 100, fill: null, ...p }, "shape"),
    adjustment: (p) => add("adjustment", p, null),
    k,
    E,
    done() {
      // each layer goes to the lowest track above everything it overlaps in time
      const used = []; // per track: [start, end][]
      const eps = 1e-6;
      for (const c of layers) {
        const a = c.start;
        const b = c.start + c.dur;
        let at = 0;
        used.forEach((list, i) => {
          if (list.some(([x, y]) => x < b - eps && y > a + eps)) at = i + 1;
        });
        (used[at] ||= []).push([a, b]);
        c.track = `v${at + 1}`;
      }
      const m = { width: w, height: h, fps };
      const clips = {};
      for (const c of layers) clips[c.id] = normalizeClip(m, { x: w / 2, y: h / 2, ...c });
      const tracks = used.map((_, i) => ({ id: `v${i + 1}`, kind: "video", name: `V${i + 1}` })).reverse();
      tracks.push({ id: "a1", kind: "audio", name: "A1" });
      return {
        name,
        width: w,
        height: h,
        tracks,
        clips,
        markers: [],
        controls: normControls(controls.filter((c) => targets.get(c.id).length).map((c) => ({ ...c, targets: targets.get(c.id) }))),
        ...(stretch ? { stretch: { a: stretch[0], b: stretch[1] } } : {}),
        tpl: id,
        ...(styled ? { style: look.id, ...(lang === "de" ? { lang } : {}), ...(look.font ? { font: look.font } : {}) } : {}),
      };
    },
  };
  return S;
}

/** A horizontal wave as path data: `n` periods of length `len`, height `amp`, filled down to `depth`. */
export function wavePath(len, n, amp, depth) {
  const q = len / 2;
  let d = `M0 ${amp}`;
  for (let i = 0; i < n * 2; i++) {
    const x = i * q;
    const up = i % 2 ? amp * 2 : 0;
    d += `C${x + q * 0.37} ${up} ${x + q * 0.63} ${up} ${x + q} ${amp}`;
  }
  return { d: `${d}V${depth}H0Z`, vw: len * n, vh: depth };
}

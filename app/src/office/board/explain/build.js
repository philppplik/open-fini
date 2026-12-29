// An explanation for the whiteboard: a script of steps that says what is meant → strokes with exact places, colors and
// times. Everything is computed here; the author (a person or a model) gives no coordinates. Pure.
//
//   buildExplanation({ title, lang, unit, steps }, { seed }) → {
//     title, lang, w, h, duration, checked: [text], open: n, warnings: [text],
//     steps: [{ say, start, end, parts: [{ kind, ink (color), strokes, text?, alt?, group?, id?, from?, to? }] }] }
// The script is described in docs/office-board.md ▸ Explain; words.js holds the list for tools and models.
import { createPen, inkBox, inOrder, shift, duration, SYMBOLS, unwritable } from "../../../engine/pen/draw.js";
import { checkFormula, checkSentence, fill, lengths, mid, numberText } from "./facts.js";
import { axisLine, cornersOf, middle, outlineToward, outward, overlaps, placeBox, resolvePart, wantedAxes } from "./place.js";
import { writeFormula } from "./math.js";
import { ACTIONS, ALT, FIGURES, HAND_NAMES, INKS } from "./words.js";

const W = 1160;
const M = 44;
const SIZE = 22; // height of small letters
const TEMPO = 0.42; // quicker than a person, slow enough to follow
const SIZES = { title: 30, text: SIZE, result: SIZE, note: 17 };

export class ExplainError extends Error {
  constructor(message, step) {
    super(step ? `Step ${step}: ${message}` : message);
    this.name = "ExplainError";
    this.step = step || null;
  }
}

const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const actionOf = (a) => ACTIONS.find((k) => a[k] !== undefined);
const isRegion = (a) => a.place?.in === "board";

/** All single actions of a step: { do: [...] } or the step itself. */
const actionsOf = (s) => (Array.isArray(s.do) ? s.do : actionOf(s) || s.from ? [s] : []);

export function buildExplanation(script, { seed = 1 } = {}) {
  const lang = /^de/i.test(script?.lang || "") ? "de" : "en";
  if (!Array.isArray(script?.steps) || !script.steps.length) throw new ExplainError("The script needs “steps”, a list of actions.");
  if (script.steps.length > 60) throw new ExplainError("An explanation has at most 60 steps. Make two of it.");
  const say = ALT[lang];
  const pens = {};
  const penOf = (hand) => (pens[hand] ||= createPen({ hand, seed: seed + Object.keys(pens).length * 31, size: SIZE, tempo: TEMPO }));
  const all = script.steps.flatMap(actionsOf);
  const flow = (a) => !a.place && !(a.as === "title");
  const hasFigures = all.some((a) => a.draw && flow(a));
  const hasRegion = all.some(isRegion);
  const hasText = all.some((a) => (a.write !== undefined || a.math !== undefined) && flow(a));

  const things = {};
  const taken = []; // { box, id, kind }
  const checked = [];
  const warnings = [];
  let open = 0;
  let ink = INKS.black;
  let hand = HAND_NAMES.includes(script.hand) ? script.hand : "clear";
  let count = 0;
  let parts = []; // of the current step
  let stepNo = 0;
  let coming = []; // actions after the current one
  const region = [M, M, W - 2 * M, 470];
  // a figure column and a text column when both are used, else one of full width
  const split = hasFigures && hasText && !hasRegion;
  const cols = { figure: { x: M, w: split ? 540 : W - 2 * M, y: M }, text: { x: split ? 640 : M, w: split ? W - M - 640 : W - 2 * M, y: M } };
  const fail = (msg) => {
    throw new ExplainError(msg, stepNo);
  };
  const figureOf = (id) => things[id] || fail(`Nothing is called “${id}”.`);
  const words = (v) => fill(v, figureOf, lang);
  const bottom = () => Math.max(M, ...taken.map((q) => q.box[1] + q.box[3]));
  const occupy = (box, id, kind) => taken.push({ box, id, kind });
  const put = (kind, strokes, more = {}) => {
    if (strokes.length) parts.push({ kind, ink, strokes, ...more });
  };
  const remember = (id, thing) => {
    if (id) {
      if (!/^[\w-]{1,40}$/.test(id)) fail(`“${id}” cannot be an id. Use letters, digits and -.`);
      if (things[id]) fail(`The id “${id}” is used twice.`);
      things[id] = { id, ...thing };
    }
    return thing;
  };

  /** Gives way in one direction until nothing is covered. */
  const settle = (at, [w, h], dir, { own = null, pad = 6 } = {}) => {
    let [x, y] = at;
    const inside = (q) => own && things[q.id]?.group === own.group && overlaps(own.box, q.box, -2); // the figure its target is a part of
    const hits = () => taken.find((q) => !(q.kind === "figure" && inside(q)) && overlaps([x, y, w, h], q.box, pad));
    for (let i = 0; i < 60 && (dir[0] || dir[1]) && hits(); i++) {
      x += dir[0] * 10;
      y += dir[1] * 10;
    }
    if (own && Math.hypot(x - at[0], y - at[1]) > 80) warnings.push(`Step ${stepNo}: this stands far from what it belongs to. Give it another place.`);
    if (hits()) warnings.push(`Step ${stepNo}: no free place beside the others. Give it another place.`);
    return [x, y];
  };
  /** Room for a name behind an axis that will leave the figure at this side. */
  const axisExtra = ({ thing, line }) => {
    if (!line || !coming.some((a) => a.axis !== undefined && list(a.of)[0] === thing.id)) return 0;
    const m = mid(...line);
    return coming.some((a) => a.axis !== undefined && a.of === thing.id && safeAxes(thing, a.axis).some((q) => axisLine(thing, q).some((e) => Math.hypot(e[0] - m[0], e[1] - m[1]) < 2))) ? SIZE * 1.1 : 0;
  };
  const safeAxes = (thing, want) => {
    try {
      return wantedAxes(thing, want, thing.id);
    } catch {
      return [];
    }
  };
  const spot = (size, a, col) => {
    if (a.place) {
      const p = placeBox(size, a.place, { things, region, unit: SIZE, extra: axisExtra });
      if (p.within) return p.at;
      return settle(p.at, size, p.dir, { own: p.target });
    }
    const c = cols[col];
    return settle([a.as === "title" ? M : c.x, c.y], size, [0, 1], { pad: 16 });
  };
  const groupOf = (a) => {
    const rel = a.place && (a.place.beside ?? (a.place.in !== "board" ? a.place.in : undefined));
    return rel ? resolvePart(rel, things).thing.group : undefined;
  };

  // ---------------------------------------------------------------------------------------------- actions
  const run = {
    write(a) {
      const value = words(a.write);
      for (const c of checkSentence(value)) {
        if (c.state === "wrong") fail(`“${c.text}” is not true (${numberText(c.left, lang)} and ${numberText(c.right, lang)}).`);
        else if (c.state === "right") checked.push(c.text);
      }
      const px = SIZES[a.as] || SIZE;
      const title = a.as === "title";
      const missing = unwritable(value);
      if (missing.length) warnings.push(`Step ${stepNo}: the pen cannot write ${missing.join(" ")} yet.`);
      const pen = penOf(a.hand && HAND_NAMES.includes(a.hand) ? a.hand : hand);
      const room = a.place ? (a.place.in && a.place.in !== "board" ? Math.max(80, resolvePart(a.place.in, things).thing.box[2] - 16) : 360) : title ? W - 2 * M : Math.min(980, cols.text.w);
      // a word that will be circled gets room for the ring
      const list2 = value.split(/\s+/).filter(Boolean);
      const air = coming.flatMap((q) => {
        const m = a.id && new RegExp(`^${a.id}\\.word\\s+(?:"([^"]+)"|(\\d+))$`).exec(String(q.circle || ""));
        return m ? [m[2] ? Number(m[2]) - 1 : list2.findIndex((v) => v.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "") === words(m[1]).toLowerCase())] : [];
      });
      let r = pen.text(value, { px, width: room, air });
      // inside a figure, a short text gets smaller before it breaks into two lines
      if (a.place?.in && a.place.in !== "board" && list2.length < 5) for (let k = px * 0.9; k > 12 && r.words.at(-1)?.line; k *= 0.9) r = pen.text(value, { px: k, width: room, air });
      if (!r.strokes.length) return;
      const [x, y] = spot([r.box[2], r.box[3]], a, "text");
      const group = groupOf(a) || `t${++count}`;
      const box = [x, y, r.box[2], r.box[3]];
      put("write", shift(r.strokes, x, y), { text: value, group, id: a.id });
      remember(a.id, { box, words: r.words.map((v) => ({ ...v, box: [v.box[0] + x, v.box[1] + y, v.box[2], v.box[3]] })), group });
      occupy(box, a.id || `#${count}`, "text");
      if (!a.place) {
        cols.text.y = y + box[3] + SIZE * (title ? 1.9 : 1.6);
        if (title) {
          put("underline", lineUnder(pen, box), { group, alt: say.underline });
          cols.text.y += SIZE * 0.4;
          cols.figure.y = Math.max(cols.figure.y, cols.text.y);
          region[1] = cols.figure.y;
          if (hasRegion) cols.text.y = cols.figure.y = region[1] + region[3] + SIZE;
        }
      }
    },
    math(a) {
      const tex = words(a.math);
      const c = checkFormula(tex);
      if (c.state === "wrong") fail(`“${c.text}” is not true (${numberText(c.left, lang)} and ${numberText(c.right, lang)}).`);
      if (c.state === "right") checked.push(tex);
      else open++;
      const pen = penOf(hand);
      const f = writeFormula(pen, tex, SIZES[a.as] || SIZE * 1.05);
      if (f.missing.length) warnings.push(`Step ${stepNo}: the pen cannot write ${f.missing.join(" ")} yet.`);
      if (!f.strokes.length) return;
      const b = inkBox(f.strokes);
      const [x, y] = spot([b[2], b[3]], a, "text");
      const box = [x, y, b[2], b[3]];
      const group = groupOf(a) || `m${++count}`;
      put("math", shift(f.strokes, x - b[0], y - b[1]), { text: tex, group, id: a.id });
      remember(a.id, { box, group });
      occupy(box, a.id || `#${count}`, "text");
      if (!a.place) cols.text.y = y + box[3] + SIZE * 1.6;
    },
    draw(a) {
      const pen = penOf(hand);
      const id = a.id || (things[a.draw] ? `${a.draw}${++count}` : a.draw);
      const group = `f${++count}`;
      const kind = a.draw;
      if (SYMBOLS[kind]) {
        const height = ({ small: 80, medium: 120, large: 170 }[a.size] || 120);
        const strokes = pen.symbol(kind, [0, 0], height);
        const b = inkBox(strokes);
        const label = a.label ? pen.text(words(a.label), { px: SIZES.note, width: 260 }) : null;
        const lh = label ? label.box[3] + SIZE * 0.6 : 0;
        const w = Math.max(b[2], label?.box[2] || 0);
        const [x, y] = spot([w, b[3] + lh], a, "figure");
        const px = x + (w - b[2]) / 2;
        put("draw", shift(strokes, px - b[0], y - b[1]), { alt: say[kind] || kind, group, id });
        if (label) put("write", shift(label.strokes, x + (w - label.box[2]) / 2, y + b[3] + SIZE * 0.6), { text: words(a.label), group });
        const box = [x, y, w, b[3] + lh];
        remember(id, { box, group, words: label?.words.map((v) => ({ ...v, box: [v.box[0] + x + (w - label.box[2]) / 2, v.box[1] + y + b[3] + SIZE * 0.6, v.box[2], v.box[3]] })) });
        occupy(box, id, "figure");
        if (!a.place) cols.figure.y = y + box[3] + SIZE * 1.8;
        return;
      }
      if (!FIGURES.includes(kind)) fail(`“${kind}” cannot be drawn. Figures: ${FIGURES.join(", ")}. Drawings: ${Object.keys(SYMBOLS).join(", ")}.`);
      if (kind === "square" && a.place?.beside && resolvePart(a.place.beside, things).side) return squareOnSide(a, id, pen);
      const max = split || a.place ? [400, 240] : [520, 280];
      const inset = a.sides || kind === "axes" || coming.some((q) => q.axis !== undefined || (q.place?.beside || "").startsWith(`${id}.`)) ? SIZE * 3.4 : 0;
      let [uw, uh] = Array.isArray(a.size) ? a.size.map(Number) : typeof a.size === "number" ? [a.size, a.size] : kind === "square" || kind === "circle" ? [1, 1] : kind === "axes" ? [10, 7] : [8, 5];
      if (kind === "square" || kind === "circle") uh = uw;
      if (!(uw > 0 && uh > 0)) fail("“size” needs positive numbers.");
      let unitCorners = kind === "triangle" ? [[0, uh], [uw, uh], [uw / 2, 0]] : kind === "right-triangle" ? [[0, uh], [uw, uh], [0, 0]] : [[0, uh], [uw, uh], [uw, 0], [0, 0]];
      if (kind === "triangle" && Array.isArray(a.lengths)) {
        const [p, q, s] = a.lengths.map(Number);
        const x = (p * p + s * s - q * q) / (2 * p);
        const h2 = s * s - x * x;
        if (!(h2 > 0)) fail(`No triangle has the sides ${a.lengths.join(", ")}.`);
        unitCorners = [[0, Math.sqrt(h2)], [p, Math.sqrt(h2)], [x, 0]];
      }
      // squares that will be built on the sides need room as well
      const extent = [...unitCorners];
      for (const q of coming) {
        const m = q.draw === "square" && new RegExp(`^${id}\\.side (\\d)$`).exec(q.place?.beside || "");
        if (m) extent.push(...squareOn([unitCorners[m[1] - 1], unitCorners[m[1] % unitCorners.length]], { corners: unitCorners }).slice(2));
      }
      const [ex, ey] = [Math.min(...extent.map((p) => p[0])), Math.min(...extent.map((p) => p[1]))];
      const [ew, eh] = [Math.max(...extent.map((p) => p[0])) - ex, Math.max(...extent.map((p) => p[1])) - ey];
      const big = extent.length > unitCorners.length ? [max[0] + 60, 440] : max;
      const scale = Array.isArray(a.like) || typeof a.like === "string" ? figureOf(list(a.like)[0]).scale : Math.min(big[0] / ew, big[1] / eh);
      const [w, h] = [ew * scale, eh * scale];
      const at = a.place ? spot([w, h], a, "figure") : spot([w + inset * 1.4, h + inset * 0.4], a, "figure").map((v, i) => v + (i ? inset * 0.2 : inset * 0.7));
      const corners = unitCorners.map(([x, y]) => [at[0] + (x - ex) * scale, at[1] + (y - ey) * scale]);
      const own = [Math.min(...corners.map((p) => p[0])), Math.min(...corners.map((p) => p[1]))];
      const box = [...own, Math.max(...corners.map((p) => p[0])) - own[0], Math.max(...corners.map((p) => p[1])) - own[1]];
      const thing = remember(id, { box, corners, group, scale, kind });
      if (kind === "circle") {
        thing.round = box[2] / 2;
        const c = middle(box);
        const ring = Array.from({ length: 15 }, (_, i) => [c[0] + Math.cos(-1.2 + (i / 12) * Math.PI * 2) * thing.round, c[1] + Math.sin(-1.2 + (i / 12) * Math.PI * 2) * thing.round]);
        thing.corners = undefined;
        put("draw", [pen.stroke(ring.slice(0, 14), { smooth: true })], { alt: say.circle, group, id });
        things[id] = { ...thing, id };
      } else if (kind === "axes") drawAxes(a, thing, id, pen, [uw, uh]);
      else if (kind === "circuit") drawCircuit(a, thing, id, pen);
      else put("draw", pen.line([...corners, corners[0]]), { alt: say[kind], group, id });
      occupy(box, id, "figure");
      list(a.sides).forEach((name, i) => name && run.write({ write: name, place: { beside: `${id}.side ${i + 1}` } }));
      if (!a.place) cols.figure.y = Math.max(at[1] + h + inset * 0.4, ...taken.filter((q) => q.box[0] < cols.figure.x + cols.figure.w).map((q) => q.box[1] + q.box[3])) + SIZE * 1.8;
    },
    axis(a) {
      const thing = figureOf(a.of);
      const pen = penOf(hand);
      let angles;
      try {
        angles = wantedAxes(thing, a.axis, a.of);
      } catch (e) {
        fail(e.message);
      }
      const over = SIZE * 1.1;
      for (const q of angles) {
        const [p, s] = axisLine(thing, q);
        const len = Math.hypot(s[0] - p[0], s[1] - p[1]);
        const d = [((s[0] - p[0]) / len) * over, ((s[1] - p[1]) / len) * over];
        put("axis", pen.dashed([p[0] - d[0], p[1] - d[1]], [s[0] + d[0], s[1] + d[1]], { cross: over }), { alt: say.axis, group: thing.group });
        checked.push(`${say.axis} ${q}° (${a.of})`);
      }
    },
    fold(a) {
      const thing = figureOf(a.of);
      const [x, y, w, h] = thing.box;
      const c = middle(thing.box);
      const pen = penOf(hand);
      if (!["vertical", "horizontal"].includes(a.fold)) fail("“fold” is vertical or horizontal.");
      const strokes = a.fold === "vertical" ? pen.arrow([c[0] - w * 0.3, y + h * 0.36], [c[0] + w * 0.3, y + h * 0.36], { bow: Math.min(0.2, (h * 0.26) / (w * 0.6)) }) : pen.arrow([x + w * 0.86, c[1] - h * 0.28], [x + w * 0.86, c[1] + h * 0.28], { bow: Math.min(0.2, (w * 0.08) / (h * 0.56)) });
      put("arrow", strokes, { alt: say.fold, group: thing.group });
    },
    equal(a) {
      const pen = penOf(hand);
      const sides = list(a.equal).map((q) => resolvePart(q, things));
      const lens = sides.map((q) => (q.line ? Math.hypot(q.line[1][0] - q.line[0][0], q.line[1][1] - q.line[0][1]) / (q.thing.scale || 1) : fail("“equal” needs sides, such as \"r.side 1\".")));
      if (sides.length > 1 && lens.some((v) => Math.abs(v - lens[0]) > lens[0] * 1e-6)) fail(`These sides are not equally long (${lens.map((v) => numberText(v, lang)).join(", ")}).`);
      const n = Math.min(3, a.marks || 1);
      const l = SIZE * 0.36;
      const jobs = sides.flatMap(({ line: [p, q] }) => {
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const [ux, uy] = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
        const m = mid(p, q);
        // beside the middle when an axis runs through it
        const off = Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * SIZE * 0.34);
        return off.map((o) => pen.line([[m[0] + ux * (o + 2) - uy * l, m[1] + uy * (o + 2) + ux * l], [m[0] + ux * (o - 2) + uy * l, m[1] + uy * (o - 2) - ux * l]], { thin: 0.85 }));
      });
      checked.push(`${say.equal}: ${list(a.equal).join(", ")}`);
      put("equal", inOrder(jobs, 0.08), { alt: say.equal, group: sides[0].thing.group });
    },
    rightAngle(a) {
      for (const ref of list(a.rightAngle)) {
        const { thing, point, corner } = resolvePart(ref, things);
        if (!corner) fail("“rightAngle” needs a corner, such as \"t.corner 1\".");
        const P = cornersOf(thing);
        const unit = (q) => [((q[0] - point[0]) * SIZE * 0.75) / Math.hypot(q[0] - point[0], q[1] - point[1]), ((q[1] - point[1]) * SIZE * 0.75) / Math.hypot(q[0] - point[0], q[1] - point[1])];
        const [u, v] = [unit(P[corner % P.length]), unit(P[(corner + P.length - 2) % P.length])];
        if (Math.abs(u[0] * v[0] + u[1] * v[1]) > 1) fail(`There is no right angle at ${ref}.`);
        checked.push(`90° (${ref})`);
        put("angle", penOf(hand).line([[point[0] + u[0], point[1] + u[1]], [point[0] + u[0] + v[0], point[1] + u[1] + v[1]], [point[0] + v[0], point[1] + v[1]]], { thin: 0.8 }), { alt: say.rightAngle, group: thing.group });
      }
    },
    angle(a) {
      const { thing, point: p, corner } = resolvePart(a.angle, things);
      if (!corner) fail("“angle” needs a corner, such as \"t.corner 2\".");
      const P = cornersOf(thing);
      const pen = penOf(hand);
      const dir = (q) => Math.atan2(q[1] - p[1], q[0] - p[0]);
      const from = dir(P[corner % P.length]);
      const to = dir(P[(corner + P.length - 2) % P.length]);
      const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
      const R = SIZE * 2.1;
      const at = (k, r) => [p[0] + Math.cos(from + d * k) * r, p[1] + Math.sin(from + d * k) * r];
      put("angle", [pen.stroke([0, 0.25, 0.5, 0.75, 1].map((k) => at(k, R)), { smooth: true, thin: 0.85 })], { alt: say.angle, group: thing.group });
      if (a.name) {
        const value = words(a.name === "degrees" ? `${Math.round((Math.abs(d) * 1800) / Math.PI) / 10}°`.replace(".", lang === "de" ? "," : ".") : a.name);
        const r = pen.text(value, { px: SIZE * 0.68 });
        const c = at(0.5, R * (Math.abs(d) > 0.75 ? 0.6 : 1.5));
        put("write", shift(r.strokes, c[0] - r.box[2] / 2, c[1] - r.box[3] / 2), { text: value, group: thing.group });
      }
    },
    measure(a) {
      const { thing, line } = resolvePart(a.measure, things);
      if (!line) fail("“measure” needs a side, such as \"r.side 1\".");
      const pen = penOf(hand);
      const n = outward(line, thing);
      const o = SIZE * 1.1;
      const [p, q] = line.map((v) => [v[0] + n[0] * o, v[1] + n[1] * o]);
      const l = SIZE * 0.3;
      const cap = (v) => pen.line([[v[0] - n[0] * l, v[1] - n[1] * l], [v[0] + n[0] * l, v[1] + n[1] * l]], { thin: 0.7 });
      put("measure", inOrder([pen.line([p, q], { thin: 0.7 }), cap(p), cap(q)], 0.08), { alt: say.measure, group: thing.group });
      const length = Math.hypot(q[0] - p[0], q[1] - p[1]) / (thing.scale || 1);
      const value = `${numberText(length, lang)}${script.unit ? ` ${script.unit}` : ""}`;
      const r = pen.text(value, { px: SIZES.note });
      const [w, h] = [r.box[2], r.box[3]];
      const m = mid(p, q);
      const d = SIZE * 0.5 + (Math.abs(n[0]) * w + Math.abs(n[1]) * h) / 2;
      const at = [m[0] + n[0] * d - w / 2, m[1] + n[1] * d - h / 2];
      put("write", shift(r.strokes, ...at), { text: value, group: thing.group });
      occupy([...at, w, h], null, "text");
      checked.push(`${a.measure} = ${value}`);
    },
    hatch(a) {
      const [id, half] = String(a.hatch).split(".");
      const thing = figureOf(id);
      let P = thing.round ? ringOf(thing) : cornersOf(thing);
      if (half) {
        const [x, y, w, h] = thing.box;
        const b = { left: [x, y, w / 2, h], right: [x + w / 2, y, w / 2, h], top: [x, y, w, h / 2], bottom: [x, y + h / 2, w, h / 2] }[half];
        if (!b || P.length !== 4) fail("“hatch” takes a figure, or a half of a rectangle such as \"r.left\".");
        P = cornersOf({ box: b });
      }
      put("hatch", hatching(P, penOf(hand)), { alt: say.hatch, group: thing.group });
    },
    split(a) {
      const thing = figureOf(a.split);
      const [cx, cy] = [Math.max(1, Math.round(a.columns || 1)), Math.max(1, Math.round(a.rows || 1))];
      if (thing.corners?.length !== 4) fail("Only a rectangle can be split into equal parts.");
      if (cx * cy > 60) fail("At most 60 parts can be seen.");
      const pen = penOf(hand);
      const [x, y, w, h] = thing.box;
      const jobs = [];
      for (let i = 1; i < cx; i++) jobs.push(pen.line([[x + (w * i) / cx, y], [x + (w * i) / cx, y + h]], { thin: 0.85 }));
      for (let i = 1; i < cy; i++) jobs.push(pen.line([[x, y + (h * i) / cy], [x + w, y + (h * i) / cy]], { thin: 0.85 }));
      put("split", inOrder(jobs, 0.12), { alt: `${say.split} ${cx * cy}`, group: thing.group });
      const n = Math.min(cx * cy, Math.max(0, Math.round(a.fill || 0)));
      const cells = Array.from({ length: n }, (_, i) => hatching(cornersOf({ box: [x + (w * (i % cx)) / cx, y + (h * Math.floor(i / cx)) / cy, w / cx, h / cy] }), pen));
      if (n) put("hatch", inOrder(cells, 0.12), { alt: `${n}/${cx * cy}`, group: thing.group });
    },
    underline(a) {
      const p = resolvePart(a.underline, things);
      const pen = penOf(hand);
      // a text of several lines gets a line under each
      const lines = p.box === p.thing.box && p.thing.words ? [...new Set(p.thing.words.map((v) => v.line))].map((n) => inkBox([{ points: p.thing.words.filter((v) => v.line === n).flatMap((v) => [[v.box[0], v.box[1]], [v.box[0] + v.box[2], v.box[1] + v.box[3]]]) }])) : [p.box || inkBox([{ points: p.line || [p.point, p.point] }])];
      put("underline", inOrder(lines.map((b) => lineUnder(pen, b)), 0.12), { alt: `${say.underline}: ${a.underline}`, group: p.thing.group });
    },
    circle(a) {
      const p = mark("circle", a.circle, (pen, b) => pen.ring(b));
      if (p.box === p.thing.box && p.thing.id) things[p.thing.id] = { ...things[p.thing.id], box: inkBox(parts[parts.length - 1].strokes), corners: undefined, round: undefined };
    },
    cross: (a) => mark("cross", a.cross, (pen, b) => pen.cross(b)),
    tick: (a) => mark("tick", a.tick, (pen, b) => pen.tick([b[0] + b[2] + SIZE * 0.7, b[1] + b[3] / 2])),
    flow(a) {
      const thing = figureOf(a.flow);
      if (thing.kind !== "circuit") fail("“flow” needs a circuit.");
      const pen = penOf(hand);
      const P = thing.corners;
      // small heads on the wires, in the direction of the conventional current (from plus to minus)
      const heads = [[0.2, 0], [0.2, 1], [0.2, 2], [0.2, 3], [0.8, 0], [0.8, 1], [0.8, 2], [0.8, 3]].map(([k, i]) => {
        const [p, q] = [P[(4 - i) % 4], P[(7 - i) % 4]]; // clockwise: up the left side, along the top, down, back
        const t = Math.atan2(q[1] - p[1], q[0] - p[0]);
        const c = [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
        const l = SIZE * 0.55;
        return pen.line([[c[0] - Math.cos(t + 0.6) * l, c[1] - Math.sin(t + 0.6) * l], c, [c[0] - Math.cos(t - 0.6) * l, c[1] - Math.sin(t - 0.6) * l]], { thin: 0.85 });
      });
      put("arrow", inOrder(heads, 0.08), { alt: say.current, group: thing.group });
    },
    graph(a) {
      const thing = figureOf(a.in);
      if (!thing.map) fail("“graph” needs axes: draw \"axes\" first and name them in “in”.");
      const P = a.graph;
      if (!Array.isArray(P) || P.length < 2 || !P.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) fail("“graph” is a list of points [x, y] in the units of the axes.");
      if (P.some(([x, y]) => x < 0 || y < 0 || x > thing.range[0] || y > thing.range[1])) fail(`The points must lie between [0, 0] and [${thing.range.join(", ")}].`);
      const pen = penOf(hand);
      const px = P.map(thing.map);
      put("graph", [pen.stroke(px, { smooth: P.length > 2 })], { alt: a.label ? words(a.label) : say.line, group: thing.group });
      const end = px.reduce((s, p) => (p[0] > s[0] ? p : s));
      if (a.id) things[a.id] = { id: a.id, box: inkBox(parts[parts.length - 1].strokes), group: thing.group, line: P, axes: a.in };
      if (a.label) nameAt(words(a.label), [end[0] + SIZE * 0.4, end[1]], thing, pen, [0, 0.5]);
    },
    point(a) {
      const names = list(a.point);
      const [f, g] = names.map((n) => (typeof n === "string" ? figureOf(n) : null));
      const pen = penOf(hand);
      let p;
      let thing;
      if (f && g) {
        if (!f.line || !g.line || f.axes !== g.axes) fail("“point” needs two graphs in the same axes.");
        p = crossing(f.line, g.line);
        if (!p) fail("These two graphs do not meet.");
        thing = figureOf(f.axes);
        checked.push(`${names.join(" × ")} = (${p.map((v) => numberText(v, lang)).join(" | ")})`);
      } else {
        thing = figureOf(a.in);
        if (!thing.map || names.length !== 2 || !names.every(Number.isFinite)) fail("“point” is [\"graph1\", \"graph2\"] or [x, y] with “in”.");
        p = names;
      }
      const c = thing.map(p);
      const dot = pen.stroke([[c[0] - 2, c[1]], [c[0] + 1, c[1] - 2], [c[0] + 2, c[1] + 1], [c[0] - 1, c[1] + 1]], { thin: 2.4 });
      put("point", [dot], { alt: `${say.point} (${p.map((v) => numberText(v, lang)).join(" | ")})`, group: thing.group });
      if (a.drop) {
        const [zx, zy] = thing.map([0, 0]);
        const jobs = [pen.dashed([c[0], c[1] + 6], [c[0], zy], { thin: 0.7 }), pen.dashed([c[0] - 6, c[1]], [zx, c[1]], { thin: 0.7 })];
        put("graph", inOrder(jobs, 0.1), { alt: say.toAxes, group: thing.group });
        list(a.drop).forEach((name, i) => typeof name === "string" && nameAt(words(name), i ? [zx - SIZE * 0.4, c[1]] : [c[0], zy + SIZE * 0.4], thing, pen, i ? [1, 0.5] : [0.5, 0]));
      }
      if (a.label) nameAt(words(a.label), [c[0] + SIZE * 0.6, c[1]], thing, pen, [0, 0.5]);
      if (a.id) things[a.id] = { id: a.id, box: [c[0] - 5, c[1] - 5, 10, 10], group: thing.group };
    },
    next() {
      const y = bottom() + SIZE * 2;
      cols.figure.y = cols.text.y = y;
    },
    wait() {},
  };

  function mark(kind, ref, draw) {
    const p = resolvePart(ref, things);
    const b = p.box || inkBox([{ points: p.line || [p.point, p.point] }]);
    put(kind, draw(penOf(hand), b), { alt: `${say[kind]}: ${ref}`, group: p.thing.group });
    return p;
  }
  /** A small name in a figure, moved off what is there. align: share of its size left of / above the point. */
  function nameAt(value, [x, y], thing, pen, [ax, ay]) {
    const r = pen.text(value, { px: SIZES.note, width: 220 });
    const [w, h] = [r.box[2], r.box[3]];
    let at = [x - w * ax, y - h * ay];
    const clash = () => taken.some((q) => q.kind === "text" && overlaps([...at, w, h], q.box, 4));
    for (let i = 1; i < 30 && clash(); i++) at = [x - w * ax, y - h * ay + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 8];
    put("write", shift(r.strokes, ...at), { text: value, group: thing.group });
    occupy([...at, w, h], null, "text");
  }
  function squareOnSide(a, id, pen) {
    const { thing, line } = resolvePart(a.place.beside, things);
    const corners = squareOn(line, thing);
    const xs = corners.map((p) => p[0]);
    const ys = corners.map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    remember(id, { box, corners, group: thing.group, scale: thing.scale, kind: "square" });
    // the side is there already: the pen goes once around the other three
    put("draw", pen.line([corners[1], corners[2], corners[3], corners[0]]), { alt: say.square, group: thing.group, id });
    occupy(box, id, "figure");
  }
  function drawAxes(a, thing, id, pen, range) {
    const [x, y, w, h] = thing.box;
    const o = [x, y + h];
    put("draw", inOrder([pen.arrow([o[0], o[1] + SIZE * 0.4], [x, y - SIZE * 0.6], { bow: 0, thin: 1 }), pen.arrow([o[0] - SIZE * 0.4, o[1]], [x + w + SIZE * 0.6, o[1]], { bow: 0, thin: 1 })], 0.15), { alt: say.axes, group: thing.group, id });
    Object.assign(things[id], { range, map: ([u, v]) => [x + (u / range[0]) * w, y + h - (v / range[1]) * h] });
    if (a.x) nameAt(words(a.x), [x + w, o[1] + SIZE * 0.6], thing, pen, [1, 0]);
    if (a.y) nameAt(words(a.y), [x + SIZE * 0.6, y - SIZE * 0.5], thing, pen, [0, 0.5]);
  }
  function drawCircuit(a, thing, id, pen) {
    const P = thing.corners; // 1 bottom left, 2 bottom right, 3 top right, 4 top left
    const want = a.parts || { left: "battery", top: "switch", right: "lamp" };
    const order = [["left", [P[0], P[3]]], ["top", [P[3], P[2]]], ["right", [P[2], P[1]]], ["bottom", [P[1], P[0]]]];
    const wires = [];
    const made = [];
    for (const [side, [p, q]] of order) {
      const part = want[side];
      if (!part) {
        wires.push(pen.line([p, q]));
        continue;
      }
      if (!["battery", "switch", "closed-switch", "lamp", "resistor"].includes(part)) fail(`A circuit knows battery, switch, closed-switch, lamp and resistor, not “${part}”.`);
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const [ux, uy] = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
      const m = mid(p, q);
      const half = { battery: 7, switch: 26, "closed-switch": 26, lamp: 24, resistor: 32 }[part];
      const on = (s, n = 0) => [m[0] + ux * s - uy * n, m[1] + uy * s + ux * n];
      wires.push(pen.line([p, on(-half)]), pen.line([on(half), q]));
      let ink2;
      let r = half;
      if (part === "battery") {
        r = 26;
        // the long line is plus; the current leaves there and goes on in the direction of drawing
        ink2 = [pen.line([on(-half, -12), on(-half, 12)], { thin: 1.7 }), pen.line([on(half, -24), on(half, 24)]), pen.line([on(half + 16, 11), on(half + 16, 23)], { thin: 0.8 }), pen.line([on(half + 10, 17), on(half + 22, 17)], { thin: 0.8 })];
      } else if (part === "lamp") {
        const ring = Array.from({ length: 14 }, (_, i) => [m[0] + Math.cos((i / 12) * Math.PI * 2) * 24, m[1] + Math.sin((i / 12) * Math.PI * 2) * 24]);
        const d = 24 * Math.SQRT1_2;
        ink2 = [[pen.stroke(ring, { smooth: true })], pen.line([[m[0] - d, m[1] - d], [m[0] + d, m[1] + d]]), pen.line([[m[0] + d, m[1] - d], [m[0] - d, m[1] + d]])];
      } else if (part === "resistor") ink2 = [pen.line([on(-half, -12), on(half, -12), on(half, 12), on(-half, 12), on(-half, -12)])];
      else ink2 = [pen.line([on(-half), part === "switch" ? on(half * 0.8, -26) : on(half)])];
      made.push([part, side, m, r, ink2]);
    }
    put("draw", inOrder(wires, 0.1), { alt: say.circuit, group: thing.group, id });
    for (const [part, , m, r, strokes] of made) {
      const name = part.replace("closed-", "");
      put("draw", inOrder(strokes, 0.08), { alt: say[name], group: thing.group });
      const box = [m[0] - r, m[1] - r, 2 * r, 2 * r];
      things[things[name] ? `${id}-${name}` : name] = { id: name, box, group: thing.group, scale: 1 };
      occupy(box, name, "figure");
    }
  }
  /** An arrow (or a line) between two parts; it starts and ends at their outlines and goes around what is in the way. */
  function connect(a) {
    const [A, B] = [resolvePart(a.from, things), resolvePart(a.to, things)];
    const point = (p) => p.point || (p.line ? mid(...p.line) : middle(p.box));
    const edge = (p, toward) => {
      if (!p.box) return point(p);
      const c = middle(p.box);
      const o = outlineToward(p.box === p.thing.box ? p.thing : { box: p.box }, toward);
      const len = Math.hypot(o[0] - c[0], o[1] - c[1]) || 1;
      return [o[0] + ((o[0] - c[0]) / len) * SIZE * 0.35, o[1] + ((o[1] - c[1]) / len) * SIZE * 0.35];
    };
    const [p, q] = [edge(A, point(B)), edge(B, point(A))];
    const pen = penOf(hand);
    const skip = new Set([A.thing.id, B.thing.id]);
    const others = taken.filter((o) => !skip.has(o.id) && !(o.kind === "figure" && [A, B].some((e) => overlaps(e.box || [...point(e), 1, 1], o.box, -2))));
    let best = null;
    for (const bow of a.straight ? [0] : [0.12, -0.12, 0.25, -0.25, 0.4, -0.4, 0.05]) {
      const strokes = pen.arrow(p, q, { bow, head: a.line !== true });
      const pts = strokes[0].points;
      const hits = pts.filter(([x, y]) => others.some((o) => overlaps([x, y, 0, 0], o.box, 5)) || x < 6 || x > W - 6).length;
      if (!best || hits < best.hits) best = { hits, strokes, bow };
      if (!hits) break;
    }
    if (best.hits) warnings.push(`Step ${stepNo}: the arrow from ${a.from} to ${a.to} crosses something.`);
    put("arrow", best.strokes, { alt: `${say.arrow}: ${a.from} → ${a.to}`, from: A.thing.id, to: B.thing.id });
    for (const [x, y] of best.strokes[0].points.filter((_, i, L) => i % Math.max(1, Math.floor(L.length / 8)) === 0)) taken.push({ box: [x - 3, y - 3, 6, 6], id: null, kind: "way" });
    if (a.label) {
      const r = pen.text(words(a.label), { px: SIZES.note, width: 220 });
      const [w, h] = [r.box[2], r.box[3]];
      const pts = best.strokes[0].points;
      const m = pts[Math.floor(pts.length / 2)];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const side = best.bow < 0 ? -1 : 1;
      const n = [((q[1] - p[1]) / len) * side, (-(q[0] - p[0]) / len) * side];
      const place = (s, k) => {
        const d = SIZE * 0.45 + k + (Math.abs(n[0]) * w + Math.abs(n[1]) * h) / 2;
        return [m[0] + n[0] * d * s - w / 2, m[1] + n[1] * d * s - h / 2];
      };
      const tries = [0, 8, 16, 30].flatMap((k) => [place(1, k), place(-1, k)]);
      const free = tries.find((at) => at[0] > 8 && at[0] + w < W - 8 && !taken.some((o) => overlaps([...at, w, h], o.box, 3)));
      if (!free) warnings.push(`Step ${stepNo}: the name of the arrow has little room.`);
      const at = free || tries[0];
      put("write", shift(r.strokes, ...at), { text: words(a.label), from: A.thing.id, to: B.thing.id });
      occupy([...at, w, h], null, "text");
    }
  }

  // ---------------------------------------------------------------------------------------------- the script
  const steps = [];
  let clock = 0;
  if (script.title && !all.some((a) => a.as === "title")) {
    run.write({ write: script.title, as: "title", id: things.title ? undefined : "title", hand: script.titleHand });
  }
  const finish = (sayText, wait = 0) => {
    let t = 0;
    for (const p of parts) {
      p.strokes = shift(p.strokes, 0, 0, clock + t);
      t = duration(p.strokes) - clock + 0.22 * TEMPO * 2;
    }
    const read = sayText ? 0.9 + sayText.length / 19 : 0;
    const end = clock + Math.max(t, read) + 0.45 + wait;
    steps.push({ say: sayText || "", start: clock, end, parts });
    clock = end;
    parts = [];
  };
  if (parts.length) finish("");
  const rest = [...all];
  script.steps.forEach((s, i) => {
    stepNo = i + 1;
    if (!s || typeof s !== "object") fail("A step is an object.");
    if (s.pen) ink = INKS[s.pen] || (/^#[0-9a-f]{6}$/i.test(s.pen) ? s.pen : fail(`The pen has the colors ${Object.keys(INKS).join(", ")}.`));
    const actions = actionsOf(s);
    if (!actions.length && !s.say && !s.pen && !s.wait) fail(`It says nothing. Use one of: ${ACTIONS.join(", ")}, from + to, or say.`);
    let wait = Math.max(0, Math.min(10, Number(s.wait) || 0));
    for (const a of actions) {
      rest.shift();
      coming = rest;
      if (a !== s && a.pen) ink = INKS[a.pen] || ink;
      const kind = actionOf(a);
      try {
        if (kind) run[kind](a);
        else if (a.from && a.to) connect(a);
        else fail(`Unknown action. Use one of: ${ACTIONS.join(", ")}, or from + to.`);
      } catch (e) {
        if (e instanceof ExplainError) throw e;
        throw new ExplainError(e.message, stepNo);
      }
      if (a !== s && a.wait) wait += Math.max(0, Math.min(10, Number(a.wait) || 0));
    }
    const sayText = s.say ? words(String(s.say)).slice(0, 300) : "";
    for (const c of checkSentence(sayText)) if (c.state === "wrong") fail(`“${c.text}” is not true.`);
    finish(sayText, wait);
  });

  // nothing may leave the paper on the left or at the top; it grows to the right and down
  const boxes = steps.flatMap((s) => s.parts.map((p) => inkBox(p.strokes)));
  const [x0, y0] = [Math.min(M, ...boxes.map((b) => b[0])), Math.min(M, ...boxes.map((b) => b[1]))];
  const [dx, dy] = [M - x0, M - y0];
  if (dx || dy) for (const s of steps) for (const p of s.parts) p.strokes = shift(p.strokes, dx, dy);
  const w = Math.max(W, ...boxes.map((b) => b[0] + b[2] + dx + M));
  const h = Math.max(320, ...boxes.map((b) => b[1] + b[3] + dy + M));
  const texts = taken.filter((q) => q.kind === "text");
  texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => overlaps(a.box, b.box, -2) && warnings.push("Two texts overlap.")));
  return { title: String(script.title || ""), lang, w: Math.ceil(w), h: Math.ceil(h), duration: clock, steps, checked: [...new Set(checked)], open, warnings: [...new Set(warnings)] };
}

/** A line under a box, with a little air below letters that have no tail. */
const lineUnder = (pen, [x, y, w, h]) => pen.underline([x, y, w, h + SIZE * 0.45]);

/** The corners of the square built outside on a side: side end, side start, and the two outer ones. */
function squareOn([a, b], thing) {
  const n = outward([a, b], thing);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a, b, [b[0] + n[0] * len, b[1] + n[1] * len], [a[0] + n[0] * len, a[1] + n[1] * len]];
}
const ringOf = (t) => Array.from({ length: 48 }, (_, i) => [middle(t.box)[0] + Math.cos((i / 24) * Math.PI) * t.round, middle(t.box)[1] + Math.sin((i / 24) * Math.PI) * t.round]);

/** Slanted lines inside a polygon, a little away from its outline. */
function hatching(P, pen) {
  const lines = [];
  const gap = SIZE * 0.72;
  const u = Math.SQRT1_2;
  const d = P.map(([x, y]) => (x + y) * u);
  for (let s = Math.min(...d) + gap * 0.8; s < Math.max(...d) - 2; s += gap) {
    const cuts = [];
    P.forEach((a, i) => {
      const b = P[(i + 1) % P.length];
      const [da, db] = [(a[0] + a[1]) * u - s, (b[0] + b[1]) * u - s];
      if (da * db < 0) cuts.push([a[0] + ((b[0] - a[0]) * da) / (da - db), a[1] + ((b[1] - a[1]) * da) / (da - db)]);
    });
    cuts.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i + 1 < cuts.length; i += 2) {
      const [a, b] = [cuts[i], cuts[i + 1]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const m = SIZE * 0.24;
      if (len < m * 3) continue;
      const v = [((b[0] - a[0]) / len) * m, ((b[1] - a[1]) / len) * m];
      const line = pen.line([[a[0] + v[0], a[1] + v[1]], [b[0] - v[0], b[1] - v[1]]], { thin: 0.5 });
      lines.push(line.map((q) => ({ ...q, points: q.points.map(([x, y, p, t]) => [x, y, p, t * 0.5]) })));
    }
  }
  return inOrder(lines, 0.03);
}

/** Where two polylines meet, in their own units. */
function crossing(f, g) {
  for (let i = 0; i + 1 < f.length; i++) for (let j = 0; j + 1 < g.length; j++) {
    const [a, b, c, d] = [f[i], f[i + 1], g[j], g[j + 1]];
    const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
    if (Math.abs(den) < 1e-12) continue;
    const k = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
    const m = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
    if (k >= 0 && k <= 1 && m >= 0 && m <= 1) return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  }
  return null;
}
export { lengths };

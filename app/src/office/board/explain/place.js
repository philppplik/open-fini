// Where things go in an explanation. The words are those of the placement language (docs/concepts/precise-placement.md):
// parts such as "r.corner 2" or 't.word "mirror"', relations such as { below: "r" }. This is a small reader of that
// language for one drawing; when the placement engine is on main, it takes over behind the same two functions. Pure.
import { symmetryAxes, centroid } from "./facts.js";

const GAPS = { none: 0, small: 0.6, medium: 1.3, large: 2.6 };
export const RELATIONS = ["below", "above", "leftOf", "rightOf", "beside", "in", "around"];
const CELLS = { left: 1 / 6, right: 5 / 6, top: 1 / 6, bottom: 5 / 6 };

export const middle = ([x, y, w, h]) => [x + w / 2, y + h / 2];
export const overlaps = (a, b, pad = 0) => a[0] < b[0] + b[2] + pad && b[0] < a[0] + a[2] + pad && a[1] < b[1] + b[3] + pad && b[1] < a[1] + a[3] + pad;
export const cornersOf = (t) => t.corners || [[t.box[0], t.box[1] + t.box[3]], [t.box[0] + t.box[2], t.box[1] + t.box[3]], [t.box[0] + t.box[2], t.box[1]], [t.box[0], t.box[1]]];

/** Where the straight way from the middle of a thing towards a point leaves its outline. */
export function outlineToward(t, to) {
  const c = middle(t.box);
  const [dx, dy] = [to[0] - c[0], to[1] - c[1]];
  const len = Math.hypot(dx, dy) || 1;
  if (t.round) return [c[0] + (dx / len) * t.round, c[1] + (dy / len) * t.round];
  const P = t.corners;
  if (P) {
    let best = null;
    P.forEach((a, i) => {
      const b = P[(i + 1) % P.length];
      const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) return;
      const k = ((a[0] - c[0]) * ey - (a[1] - c[1]) * ex) / den;
      const u = ((a[0] - c[0]) * dy - (a[1] - c[1]) * dx) / den;
      if (k > 0 && u >= -1e-9 && u <= 1 + 1e-9 && (best === null || k > best)) best = k;
    });
    if (best !== null) return [c[0] + dx * best, c[1] + dy * best];
  }
  const k = Math.min(t.box[2] / 2 / Math.max(1e-6, Math.abs(dx)), t.box[3] / 2 / Math.max(1e-6, Math.abs(dy)));
  return [c[0] + dx * k, c[1] + dy * k];
}

const plainWord = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const hull = (boxes) => {
  const [x, y] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1]))];
  return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
};

/** "r", "r.side 2", "r.corner 1", "r.axis y", "r.top", "r.top left", "r.center", 't.word "two"' → { thing, box | line | point, side? } */
export function resolvePart(ref, things) {
  const m = /^\s*([\w-]+)(?:\.(.+))?\s*$/.exec(String(ref ?? ""));
  const thing = m && things[m[1]];
  if (!thing) throw new Error(`Nothing is called “${m ? m[1] : ref}”. ${Object.keys(things).length ? `There is: ${Object.keys(things).join(", ")}.` : "Draw or write something with an id first."}`);
  const part = m[2]?.trim();
  if (!part) return { thing, box: thing.box };
  const [x, y, w, h] = thing.box;
  const P = cornersOf(thing);
  let q;
  if ((q = /^word\s+(?:"([^"]+)"|“([^”]+)”|'([^']+)'|(\d+)(?:-(\d+))?)$/.exec(part))) {
    const list = thing.words || [];
    const text = q[1] || q[2] || q[3];
    let hit;
    if (text) {
      const want = text.split(/\s+/).map(plainWord);
      const at = list.findIndex((_, i) => want.every((v, k) => list[i + k] && plainWord(list[i + k].text) === v));
      hit = at < 0 ? [] : list.slice(at, at + want.length);
    } else hit = list.slice(Number(q[4]) - 1, Number(q[5] || q[4]));
    if (!hit.length) throw new Error(`“${m[1]}” has no such word: ${part}. Its words are: ${list.map((v) => v.text).join(" ") || "none"}.`);
    return { thing, box: hull(hit.filter((v) => v.line === hit[0].line).map((v) => v.box)) };
  }
  if ((q = /^(side|corner)\s+(\d+)$/.exec(part))) {
    const n = Number(q[2]);
    if (thing.round || n < 1 || n > P.length) throw new Error(`“${m[1]}” has no ${part}.`);
    return q[1] === "corner" ? { thing, point: P[n - 1], corner: n } : { thing, line: [P[n - 1], P[n % P.length]], side: n };
  }
  if ((q = /^axis\s+(x|y|-?[\d.]+)$/.exec(part))) return { thing, line: axisLine(thing, q[1] === "x" ? 0 : q[1] === "y" ? 90 : Number(q[1])) };
  if (part === "center" || part === "centre") return { thing, point: thing.corners && !thing.round ? centroid(thing.corners) : middle(thing.box) };
  const edges = { left: [[x, y], [x, y + h]], right: [[x + w, y], [x + w, y + h]], top: [[x, y], [x + w, y]], bottom: [[x, y + h], [x + w, y + h]] };
  if (edges[part]) return { thing, line: edges[part], edge: part };
  if ((q = /^(top|bottom)\s+(left|right)$/.exec(part))) return { thing, point: [q[2] === "left" ? x : x + w, q[1] === "top" ? y : y + h] };
  throw new Error(`“${part}” is not a part. Use center, left, right, top, bottom, top left, side 1, corner 1, axis x, axis y or word "…".`);
}

/** The line through the middle at an angle in degrees (0 = horizontal), from outline to outline. */
export function axisLine(thing, angle) {
  const c = thing.corners && !thing.round ? centroid(thing.corners) : middle(thing.box);
  const a = (angle * Math.PI) / 180;
  const reach = 1e4;
  const at = { ...thing, box: thing.box };
  const end = (s) => {
    const to = [c[0] + Math.cos(a) * reach * s, c[1] + Math.sin(a) * reach * s];
    if (!thing.corners || thing.round) return outlineToward(at, to);
    // from the centroid, which is not the middle of the box for a triangle
    let best = 0;
    thing.corners.forEach((p, i) => {
      const b = thing.corners[(i + 1) % thing.corners.length];
      const [dx, dy, ex, ey] = [to[0] - c[0], to[1] - c[1], b[0] - p[0], b[1] - p[1]];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) return;
      const k = ((p[0] - c[0]) * ey - (p[1] - c[1]) * ex) / den;
      const u = ((p[0] - c[0]) * dy - (p[1] - c[1]) * dx) / den;
      if (k > best && u >= -1e-6 && u <= 1 + 1e-6) best = k;
    });
    return [c[0] + (to[0] - c[0]) * best, c[1] + (to[1] - c[1]) * best];
  };
  return [end(-1), end(1)];
}

/** The angles of the wanted axes, or an error that says which ones exist. */
export function wantedAxes(thing, want, name) {
  if (thing.round) return want === "all" ? [0, 90] : [{ vertical: 90, horizontal: 0 }[want] ?? Number(want)];
  const all = thing.corners ? symmetryAxes(thing.corners).map((a) => a.angle) : [];
  if (want === "all" && all.length) return all;
  const angle = { vertical: 90, horizontal: 0 }[want] ?? Number(want);
  const hit = all.find((a) => Math.abs(a - ((angle % 180) + 180) % 180) < 0.01);
  if (hit === undefined) throw new Error(`“${name}” has no axis of symmetry “${want}”. ${all.length ? `It has ${all.length}, at ${all.join("°, ")}° (0 = horizontal, 90 = vertical).` : "It has none."}`);
  return [hit];
}

/** The direction away from the figure at a side. */
export function outward([a, b], thing) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const n = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
  const c = thing.corners ? centroid(thing.corners) : middle(thing.box);
  const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return (m[0] - c[0]) * n[0] + (m[1] - c[1]) * n[1] < 0 ? [-n[0], -n[1]] : n;
}

/**
 * The top left corner for a box of [w, h] by a relation. `extra` pushes labels out behind an axis that will come.
 * → { at: [x, y], dir: [dx, dy] (where it may give way), within? }
 */
export function placeBox([w, h], place, { things, region, unit, extra = () => 0 }) {
  const gap = (typeof place.gap === "number" ? place.gap : (GAPS[place.gap] ?? GAPS.small) * unit);
  const rel = RELATIONS.find((k) => place[k] !== undefined);
  if (!rel) throw new Error(`“place” needs one of ${RELATIONS.join(", ")}.`);
  if (rel === "in" && place.in === "board") {
    const words = String(place.corner || place.at || "center").split(/[\s-]+/);
    const at = (names) => words.reduce((v, k) => (names.includes(k) ? CELLS[k] : v), 0.5);
    const [x, y, W, H] = region;
    const [cx, cy] = [x + at(["left", "right"]) * W, y + at(["top", "bottom"]) * H];
    return { at: [Math.max(x, Math.min(x + W - w, cx - w / 2)), Math.max(y, Math.min(y + H - h, cy - h / 2))], dir: [0, 1] };
  }
  const p = resolvePart(place[rel], things);
  if (rel === "beside") {
    const line = p.line || [p.point || middle(p.box), p.point || middle(p.box)];
    const m = [(line[0][0] + line[1][0]) / 2, (line[0][1] + line[1][1]) / 2];
    const n = p.point ? unitVector(middle(p.thing.box), p.point) : outward(line, p.thing);
    const d = gap + extra(p) + (Math.abs(n[0]) * w + Math.abs(n[1]) * h) / 2;
    return { at: [m[0] + n[0] * d - w / 2, m[1] + n[1] * d - h / 2], dir: n, target: { group: p.thing.group, box: p.thing.box } };
  }
  const b = p.box || (p.line ? hull([[...p.line[0], 0, 0], [...p.line[1], 0, 0]]) : [...p.point, 0, 0]);
  const c = middle(b);
  if (rel === "in" || rel === "around") return { at: [c[0] - w / 2, c[1] - h / 2], dir: [0, 0], within: true };
  const own = { group: p.thing.group, box: b };
  const align = place.align || (p.thing.words ? "start" : "center");
  const along = (from, size, own) => (align === "start" ? from : align === "end" ? from + size - own : from + (size - own) / 2);
  if (rel === "below") return { at: [along(b[0], b[2], w), b[1] + b[3] + gap], dir: [0, 1], target: own };
  if (rel === "above") return { at: [along(b[0], b[2], w), b[1] - gap - h], dir: [0, -1], target: own };
  if (rel === "rightOf") return { at: [b[0] + b[2] + gap, c[1] - h / 2], dir: [1, 0], target: own };
  return { at: [b[0] - gap - w, c[1] - h / 2], dir: [-1, 0], target: own };
}
const unitVector = (a, b) => {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
};

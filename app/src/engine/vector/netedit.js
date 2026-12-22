// Precise edits of vector networks (engine/vector/network.js) for the Proto vector edit mode: transforming several
// points at once, cutting and joining, handles as length and angle, combining the closed parts of one vector. Pure;
// every function returns a new network.
//
//   pointBox(net, idxs) → { x, y, w, h } | null       the box around points
//   scaleMatrix(box, handle, dx, dy, { keep, center }) / rotateMatrix(cx, cy, rad) → [a, b, c, d, e, f]
//   transformPoints(net, idxs, m) → net               points and their handles
//   cutAt(net, { point } | { seg, t }) → net          opens the path there
//   canJoin(net, idxs) / joinPoints(net, idxs) → net  two end points: a segment between them, or one point if they meet
//   handlesOf(net, i) → [{ seg, end, len, deg }]      handles of a point (0° right, 90° down)
//   setPolar(net, seg, end, len, deg) → net           the opposite handle follows the point's mirroring
//   snapVec([x, y], { step?, along?, tol? }) → [x, y] turns a vector to steps of `step`° or to an angle of `along`
//   closedParts(net) → n / combineParts(net, op) → net | null / flattenNet(net, rule) → net | null
import { cloneNet, degree, incident, setHandle, splitSeg, breakPoints, connect, deletePoints, netFromPath, netToPath } from "./network.js";
import { booleanPaths } from "./boolean.js";

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const EPS = 1e-6;

export function pointBox(net, idxs) {
  let b = null;
  for (const i of idxs) {
    const p = net.pts[i];
    if (!p) continue;
    if (!b) b = { x: p.x, y: p.y, X: p.x, Y: p.y };
    else b = { x: Math.min(b.x, p.x), y: Math.min(b.y, p.y), X: Math.max(b.X, p.x), Y: Math.max(b.Y, p.y) };
  }
  return b && { x: b.x, y: b.y, w: b.X - b.x, h: b.Y - b.y };
}

/** Dragging `handle` ("n", "se", …) of a box by (dx, dy); a side without extent cannot be scaled. */
export function scaleMatrix(box, handle, dx, dy, { keep = false, center = false } = {}) {
  const hx = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const hy = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  const k = center ? 2 : 1;
  let sx = hx && box.w > EPS ? 1 + (hx * dx * k) / box.w : 1;
  let sy = hy && box.h > EPS ? 1 + (hy * dy * k) / box.h : 1;
  if (keep) {
    const s = !hy || (hx && Math.abs(sx - 1) > Math.abs(sy - 1)) ? sx : sy;
    sx = box.w > EPS ? s : 1;
    sy = box.h > EPS ? s : 1;
  }
  const ox = center || !hx ? box.x + box.w / 2 : hx > 0 ? box.x : box.x + box.w;
  const oy = center || !hy ? box.y + box.h / 2 : hy > 0 ? box.y : box.y + box.h;
  return [sx, 0, 0, sy, ox - ox * sx, oy - oy * sy];
}

export function rotateMatrix(cx, cy, rad) {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
}

export function transformPoints(net, idxs, [a, b, c, d, e, f]) {
  const out = cloneNet(net);
  const set = new Set(idxs);
  for (const i of set) {
    const p = out.pts[i];
    if (!p) continue;
    [p.x, p.y] = [r4(a * p.x + c * p.y + e), r4(b * p.x + d * p.y + f)];
  }
  const turn = (v) => [r4(a * v[0] + c * v[1]), r4(b * v[0] + d * v[1])];
  for (const s of out.segs) {
    if (s.ta && set.has(s.a)) s.ta = turn(s.ta);
    if (s.tb && set.has(s.b)) s.tb = turn(s.tb);
  }
  return out;
}

export function cutAt(net, at) {
  if (at.point !== undefined) return breakPoints(net, [at.point]);
  const res = splitSeg(net, at.seg, at.t);
  return breakPoints(res.net, [res.index]);
}

const isEnd = (net, i) => degree(net)[i] === 1;
export function canJoin(net, idxs) {
  if (idxs.length !== 2 || !idxs.every((i) => isEnd(net, i))) return false;
  const [k] = incident(net, idxs[0]);
  // the two ends of one straight segment cannot meet
  return k !== incident(net, idxs[1])[0] || !!(net.segs[k].ta || net.segs[k].tb);
}

export function joinPoints(net, idxs, tol = 0.01) {
  if (!canJoin(net, idxs)) return net;
  const [i, j] = idxs;
  const a = net.pts[i];
  const b = net.pts[j];
  if (Math.hypot(a.x - b.x, a.y - b.y) > tol) return connect(net, i, j).net;
  const [k] = incident(net, j);
  const s = net.segs[k];
  const atA = s.a === j;
  const other = atA ? s.b : s.a;
  if (other === i) return net;
  // the last segment ends at point i instead of j; connect() also closes the region
  return deletePoints(connect(net, i, other, atA ? s.ta : s.tb, atA ? s.tb : s.ta).net, [j]);
}

export function handlesOf(net, i) {
  return incident(net, i).map((seg) => {
    const s = net.segs[seg];
    const end = s.a === i ? "a" : "b";
    const v = (end === "a" ? s.ta : s.tb) || [0, 0];
    return { seg, end, len: Math.hypot(v[0], v[1]), deg: Math.hypot(v[0], v[1]) > EPS ? (Math.atan2(v[1], v[0]) * 180) / Math.PI : 0 };
  });
}

export function setPolar(net, seg, end, len, deg) {
  const r = (deg * Math.PI) / 180;
  const l = Math.max(0, len);
  return setHandle(net, seg, end, [l * Math.cos(r), l * Math.sin(r)]);
}

/** The vector keeps its length. `along`: angles in degrees that attract within `tol` degrees. */
export function snapVec([x, y], { step = 0, along = [], tol = 3 } = {}) {
  const l = Math.hypot(x, y);
  if (l < EPS) return [x, y];
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  let to = null;
  if (step) to = Math.round(deg / step) * step;
  else {
    let best = tol;
    for (const a of along) {
      const d = Math.abs(((((deg - a) % 360) + 540) % 360) - 180);
      if (d <= best) (best = d), (to = a);
    }
  }
  if (to === null) return [x, y];
  const r = (to * Math.PI) / 180;
  return [r4(l * Math.cos(r)), r4(l * Math.sin(r))];
}

const split = (net) => {
  const subs = netToPath(net).subpaths;
  return { closed: subs.filter((s) => s.closed), open: subs.filter((s) => !s.closed) };
};
export const closedParts = (net) => split(net).closed.length;

const withOpen = (path, open) => (path?.subpaths.length ? netFromPath({ subpaths: [...path.subpaths, ...open] }) : null);

/** Combines the closed parts of one vector ("union" | "subtract" | "intersect" | "exclude"); null when nothing is left. */
export function combineParts(net, op) {
  const { closed, open } = split(net);
  if (closed.length < 2) return null;
  // the largest part is the bottom one, so Subtract cuts the smaller ones out of it
  const size = (s) => {
    const xs = s.nodes.map((n) => n.x);
    const ys = s.nodes.map((n) => n.y);
    return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
  };
  const items = [...closed].sort((a, b) => size(b) - size(a)).map((s) => ({ path: { subpaths: [s] }, rule: "nonzero" }));
  return withOpen(booleanPaths(op === "exclude" ? "xor" : op, items)[0], open);
}

/** One clean outline of what is painted: overlaps inside the vector are resolved. */
export function flattenNet(net, rule = "nonzero") {
  const { closed, open } = split(net);
  return closed.length ? withOpen(booleanPaths("union", [{ path: { subpaths: closed }, rule }])[0], open) : null;
}

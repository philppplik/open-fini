// Vector networks (Figma-style): points joined by segments that may branch (a point can have any number of
// segments), plus the filled regions (loops of segments). Pure: no DOM; Proto's `vector` layers store one as `net`
// and derive their SVG path data (`d`) from it (engine/proto/derive.js), the Proto vector edit mode and Pen tool edit
// it. Coordinates are relative to the layer's box; handles are tangents relative to their point.
//
//   net = { pts: [{ x, y, r?, m?, cap? }], segs: [{ a, b, ta?: [dx, dy], tb?: [dx, dy] }], regions?: [{ loops: [[seg…]] }] }
//     r    corner radius of the point (rounds the corner where both segments are straight at the point)
//     m    handle mirroring when one handle moves: "mirror" (angle and length), "angle" (angle only), "none"
//     cap  arrowhead of an end point (a point with one segment): see CAPS
//     ta / tb   the control point of the segment's cubic at point a / b, relative to that point (none = straight)
//
// Public API (every editing function returns a NEW network; inputs are never changed)
//   emptyNet() / isNet(v) / cloneNet(net) / degree(net) / incident(net, i)
//   netFromPath(vpath) → net                     VPath (engine/vector/path.js) → network; closed subpaths become regions
//   netToPath(net) → vpath                        regions first (closed), then the remaining segments as open chains
//   netToD(net, precision?) → string              SVG path data
//   netBBox(net) → { x, y, w, h } | null
//   transformNet(net, a, b, c, d, e, f) / translateNet(net, dx, dy) / scaleNet(net, sx, sy, ox?, oy?)
//   segCubic(net, s) → [p0, p1, p2, p3] / nearestSeg(net, x, y) → { seg, t, x, y, d } | null
//   addPoint(net, x, y, from?) → { net, index, seg }   a point (and a segment from `from`)
//   connect(net, a, b, ta?, tb?) → { net, seg, closed }   a segment; closes a region when a and b were joined by a chain
//   splitSeg(net, s, t) → { net, index }           a point on a segment (de Casteljau; the curve keeps its shape)
//   deletePoints(net, idxs) → net                  a point with two segments is healed (its neighbors join)
//   deleteSegs(net, sidxs) → net
//   breakPoints(net, idxs) → net                   splits the path at the points (Join: connect)
//   movePoints(net, idxs, dx, dy) → net            handles move with their points
//   setHandle(net, s, end, vec, { mode? }) → net   end "a" | "b"; the opposite handle follows the point's mirroring
//   bendSeg(net, s, t, dx, dy) → net               drags the curve at t (the Bend tool)
//   toggleSmooth(net, i) → net                     corner ↔ smooth (automatic handles)
//   setPointProps(net, idxs, { r?, m?, cap? }) → net
//   ends(net) → [{ i, x, y, dx, dy }]              end points with the direction pointing out of the path
//   CAPS / arrowGeometry(ends, width, kinds) → { fill: d, line: d }   arrowheads for the SVG renderers
import { makeNode, pathToSvgD, pathBBox, splitCubic, cubicAt, roundCorner } from "./path.js";

export const MIRROR = Object.freeze(["mirror", "angle", "none"]);
/** Arrowhead kinds (Figma's stroke end points). */
export const CAPS = Object.freeze(["none", "line", "triangle", "reversed", "circle", "diamond", "square", "bar"]);

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const vec = (v) => Array.isArray(v) && v.length === 2 && fin(v[0]) && fin(v[1]);
const hasT = (v) => vec(v) && (Math.abs(v[0]) > 1e-9 || Math.abs(v[1]) > 1e-9);
const r4 = (v) => Math.round(v * 10000) / 10000 || 0;

export const emptyNet = () => ({ pts: [], segs: [] });

/** True for a structurally valid network (indices in range). */
export function isNet(v) {
  if (!isObj(v) || !Array.isArray(v.pts) || !Array.isArray(v.segs)) return false;
  const n = v.pts.length;
  if (!v.pts.every((p) => isObj(p) && fin(p.x) && fin(p.y))) return false;
  if (!v.segs.every((s) => isObj(s) && Number.isInteger(s.a) && Number.isInteger(s.b) && s.a >= 0 && s.b >= 0 && s.a < n && s.b < n && s.a !== s.b && (s.ta === undefined || vec(s.ta)) && (s.tb === undefined || vec(s.tb)))) return false;
  if (v.regions !== undefined) {
    if (!Array.isArray(v.regions)) return false;
    for (const r of v.regions) if (!isObj(r) || !Array.isArray(r.loops) || !r.loops.every((l) => Array.isArray(l) && l.length >= 1 && l.every((k) => Number.isInteger(k) && k >= 0 && k < v.segs.length))) return false;
  }
  return true;
}

export function cloneNet(net) {
  const out = { pts: net.pts.map((p) => ({ ...p })), segs: net.segs.map((s) => ({ ...s, ...(s.ta ? { ta: [...s.ta] } : {}), ...(s.tb ? { tb: [...s.tb] } : {}) })) };
  if (net.regions?.length) out.regions = net.regions.map((r) => ({ ...r, loops: r.loops.map((l) => [...l]) }));
  return out;
}

/** Segment count per point. */
export function degree(net) {
  const d = new Array(net.pts.length).fill(0);
  for (const s of net.segs) {
    d[s.a]++;
    d[s.b]++;
  }
  return d;
}

/** Indices of the segments at point i. */
export const incident = (net, i) => net.segs.flatMap((s, k) => (s.a === i || s.b === i ? [k] : []));

// ------------------------------------------------------------------------------------------- conversion

const near = (a, b) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;
const MODE_OF = { symmetric: "mirror", smooth: "angle" };

/** VPath → network. Every subpath becomes a chain of points; closed subpaths also become regions. */
export function netFromPath(path) {
  const net = { pts: [], segs: [], regions: [] };
  for (const sp of path?.subpaths || []) {
    let nodes = sp.nodes || [];
    if (!nodes.length) continue;
    if (sp.closed && nodes.length > 1 && near(nodes[0], nodes[nodes.length - 1])) {
      const last = nodes[nodes.length - 1];
      nodes = nodes.slice(0, -1);
      if (last.ix != null && nodes[0].ix == null) nodes[0] = { ...nodes[0], ix: last.ix, iy: last.iy };
    }
    const base = net.pts.length;
    for (const n of nodes) {
      const p = { x: r4(n.x), y: r4(n.y) };
      if (n.ix != null && n.ox != null) p.m = MODE_OF[n.t] || "none";
      net.pts.push(p);
    }
    const count = sp.closed ? nodes.length : nodes.length - 1;
    const loop = [];
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % nodes.length;
      if (j === i) break;
      const A = nodes[i];
      const B = nodes[j];
      const s = { a: base + i, b: base + j };
      if (A.ox != null && (Math.abs(A.ox - A.x) > 1e-9 || Math.abs(A.oy - A.y) > 1e-9)) s.ta = [r4(A.ox - A.x), r4(A.oy - A.y)];
      if (B.ix != null && (Math.abs(B.ix - B.x) > 1e-9 || Math.abs(B.iy - B.y) > 1e-9)) s.tb = [r4(B.ix - B.x), r4(B.iy - B.y)];
      loop.push(net.segs.length);
      net.segs.push(s);
    }
    if (sp.closed && loop.length >= 2) net.regions.push({ loops: [loop] });
  }
  if (!net.regions.length) delete net.regions;
  return net;
}

/** Walks a loop of segment indices into an ordered list of [point, segment, forward] steps (null when broken). */
function walkLoop(net, loop) {
  if (!loop.length) return null;
  const segs = loop.map((k) => net.segs[k]);
  if (segs.some((s) => !s)) return null;
  if (segs.length === 1) return null;
  const first = segs[0];
  // start at the point of the first segment that the last segment does not share (or `a`)
  const last = segs[segs.length - 1];
  let at = last.a === first.a || last.b === first.a ? first.a : first.b;
  const steps = [];
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.a === at) {
      steps.push({ p: at, s: loop[i], fwd: true });
      at = s.b;
    } else if (s.b === at) {
      steps.push({ p: at, s: loop[i], fwd: false });
      at = s.a;
    } else return null;
  }
  return at === steps[0].p ? steps : null;
}

/** Ordered open (or cyclic) chains of the segments in `use` (a Set of segment indices). */
function chainsOf(net, use) {
  const adj = new Map();
  for (const k of use) {
    const s = net.segs[k];
    for (const p of [s.a, s.b]) {
      if (!adj.has(p)) adj.set(p, []);
      adj.get(p).push(k);
    }
  }
  const seen = new Set();
  const out = [];
  const walk = (start) => {
    const steps = [];
    let at = start;
    for (;;) {
      const k = (adj.get(at) || []).find((x) => !seen.has(x));
      if (k === undefined) break;
      seen.add(k);
      const s = net.segs[k];
      const fwd = s.a === at;
      steps.push({ p: at, s: k, fwd });
      at = fwd ? s.b : s.a;
      if ((adj.get(at) || []).length !== 2) break;
    }
    if (steps.length) out.push({ steps, end: at, closed: at === start && (adj.get(at) || []).length === 2 });
  };
  // ends and branch points first, then what is left (pure cycles)
  const order = [...adj.keys()].sort((a, b) => a - b);
  for (const p of order) if (adj.get(p).length !== 2) while ((adj.get(p) || []).some((k) => !seen.has(k))) walk(p);
  for (const p of order) while ((adj.get(p) || []).some((k) => !seen.has(k))) walk(p);
  return out;
}

/** Nodes of a step list (one VPath subpath). */
function stepsToNodes(net, steps, end, closed) {
  const nodes = [];
  const P = net.pts;
  const push = (i) => nodes.push(makeNode(P[i].x, P[i].y));
  for (let i = 0; i < steps.length; i++) {
    const { p, s, fwd } = steps[i];
    if (i === 0) push(p);
    const seg = net.segs[s];
    const tOut = fwd ? seg.ta : seg.tb;
    const tIn = fwd ? seg.tb : seg.ta;
    const cur = nodes[nodes.length - 1];
    if (hasT(tOut)) {
      cur.ox = P[p].x + tOut[0];
      cur.oy = P[p].y + tOut[1];
    }
    const q = fwd ? seg.b : seg.a;
    if (closed && i === steps.length - 1) {
      if (hasT(tIn)) {
        nodes[0].ix = P[q].x + tIn[0];
        nodes[0].iy = P[q].y + tIn[1];
      }
    } else {
      push(q);
      const nx = nodes[nodes.length - 1];
      if (hasT(tIn)) {
        nx.ix = P[q].x + tIn[0];
        nx.iy = P[q].y + tIn[1];
      }
    }
  }
  const ids = steps.map((st) => st.p);
  if (!closed) ids.push(end);
  return { nodes, ids };
}

/** Rounds the corners of points with a radius (only where both sides are straight at the point). */
function applyRadii(net, sub, ids) {
  if (!net.pts.some((p) => fin(p.r) && p.r > 0)) return sub;
  const out = [];
  const n = sub.nodes.length;
  for (let i = 0; i < n; i++) {
    const node = sub.nodes[i];
    const r = net.pts[ids[i]]?.r;
    const prev = sub.nodes[(i + n - 1) % n];
    const next = sub.nodes[(i + 1) % n];
    const inner = sub.closed || (i > 0 && i < n - 1);
    if (!(fin(r) && r > 0) || !inner || node.ix != null || node.ox != null) {
      out.push(node);
      continue;
    }
    const from = prev.ox != null ? [prev.ox, prev.oy] : [prev.x, prev.y];
    const to = next.ix != null ? [next.ix, next.iy] : [next.x, next.y];
    out.push(...roundCorner(from, [node.x, node.y], to, r));
  }
  return { closed: sub.closed, nodes: out };
}

/** Network → VPath: region loops as closed subpaths, then the other segments as chains. */
export function netToPath(net) {
  const subpaths = [];
  if (!net || !Array.isArray(net.pts)) return { subpaths };
  const inLoop = new Set();
  for (const r of net.regions || []) {
    for (const loop of r.loops) {
      const steps = walkLoop(net, loop);
      if (!steps) continue;
      for (const k of loop) inLoop.add(k);
      const { nodes, ids } = stepsToNodes(net, steps, steps[0].p, true);
      subpaths.push(applyRadii(net, { closed: true, nodes }, ids));
    }
  }
  const rest = new Set(net.segs.map((_, k) => k).filter((k) => !inLoop.has(k)));
  for (const c of chainsOf(net, rest)) {
    const { nodes, ids } = stepsToNodes(net, c.steps, c.end, c.closed);
    subpaths.push(applyRadii(net, { closed: c.closed, nodes }, ids));
  }
  // lone points draw nothing
  return { subpaths };
}

export const netToD = (net, precision = 2) => pathToSvgD(netToPath(net), undefined, precision);

export function netBBox(net) {
  const b = pathBBox(netToPath(net));
  if (b) return b;
  if (!net?.pts?.length) return null;
  const xs = net.pts.map((p) => p.x);
  const ys = net.pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** Applies the affine matrix [a b c d e f] (x' = a x + c y + e, y' = b x + d y + f) to points and tangents. */
export function transformNet(net, a, b, c, d, e, f) {
  const out = cloneNet(net);
  for (const p of out.pts) {
    const x = p.x;
    p.x = r4(a * x + c * p.y + e);
    p.y = r4(b * x + d * p.y + f);
    if (fin(p.r) && p.r > 0) p.r = r4(p.r * Math.sqrt(Math.abs(a * d - b * c)));
  }
  const tv = (v) => [r4(a * v[0] + c * v[1]), r4(b * v[0] + d * v[1])];
  for (const s of out.segs) {
    if (s.ta) s.ta = tv(s.ta);
    if (s.tb) s.tb = tv(s.tb);
  }
  return out;
}
export const translateNet = (net, dx, dy) => transformNet(net, 1, 0, 0, 1, dx, dy);
export const scaleNet = (net, sx, sy, ox = 0, oy = 0) => transformNet(net, sx, 0, 0, sy, ox - ox * sx, oy - oy * sy);

// ------------------------------------------------------------------------------------------- queries

export function segCubic(net, k) {
  const s = net.segs[k];
  const A = net.pts[s.a];
  const B = net.pts[s.b];
  return [[A.x, A.y], hasT(s.ta) ? [A.x + s.ta[0], A.y + s.ta[1]] : [A.x, A.y], hasT(s.tb) ? [B.x + s.tb[0], B.y + s.tb[1]] : [B.x, B.y], [B.x, B.y]];
}

/** The closest point on any segment. */
export function nearestSeg(net, x, y) {
  let best = null;
  net.segs.forEach((_, k) => {
    const c = segCubic(net, k);
    const N = 32;
    let bt = 0;
    let bd = Infinity;
    for (let i = 0; i <= N; i++) {
      const [px, py] = cubicAt(...c, i / N);
      const d = Math.hypot(px - x, py - y);
      if (d < bd) {
        bd = d;
        bt = i / N;
      }
    }
    let lo = Math.max(0, bt - 1 / N);
    let hi = Math.min(1, bt + 1 / N);
    for (let it = 0; it < 30; it++) {
      const t1 = lo + (hi - lo) / 3;
      const t2 = hi - (hi - lo) / 3;
      const d1 = Math.hypot(cubicAt(...c, t1)[0] - x, cubicAt(...c, t1)[1] - y);
      const d2 = Math.hypot(cubicAt(...c, t2)[0] - x, cubicAt(...c, t2)[1] - y);
      if (d1 < d2) hi = t2;
      else lo = t1;
    }
    const t = (lo + hi) / 2;
    const [px, py] = cubicAt(...c, t);
    const d = Math.hypot(px - x, py - y);
    if (!best || d < best.d) best = { seg: k, t, x: px, y: py, d };
  });
  return best;
}

// ------------------------------------------------------------------------------------------- editing

/** Removes points and segments by index maps, keeping regions whose loops survive. */
function compact(net, dropPts, dropSegs) {
  const pmap = new Map();
  const pts = [];
  net.pts.forEach((p, i) => {
    if (dropPts.has(i)) return;
    pmap.set(i, pts.length);
    pts.push({ ...p });
  });
  const smap = new Map();
  const segs = [];
  net.segs.forEach((s, k) => {
    if (dropSegs.has(k) || !pmap.has(s.a) || !pmap.has(s.b)) return;
    smap.set(k, segs.length);
    segs.push({ ...s, a: pmap.get(s.a), b: pmap.get(s.b) });
  });
  const out = { pts, segs };
  const regions = (net.regions || []).map((r) => ({ ...r, loops: r.loops.filter((l) => l.every((k) => smap.has(k))).map((l) => l.map((k) => smap.get(k))) })).filter((r) => r.loops.length);
  if (regions.length) out.regions = regions;
  return out;
}

export function addPoint(net, x, y, from = null) {
  const out = cloneNet(net);
  out.pts.push({ x: r4(x), y: r4(y) });
  const index = out.pts.length - 1;
  let seg = null;
  if (from != null && from >= 0 && from < index) {
    out.segs.push({ a: from, b: index });
    seg = out.segs.length - 1;
  }
  return { net: out, index, seg };
}

/** A chain of segments from a to b (breadth first), or null. */
function pathBetween(net, a, b, skip) {
  const prev = new Map([[a, null]]);
  const q = [a];
  while (q.length) {
    const p = q.shift();
    if (p === b) break;
    net.segs.forEach((s, k) => {
      if (k === skip) return;
      const o = s.a === p ? s.b : s.b === p ? s.a : -1;
      if (o < 0 || prev.has(o)) return;
      prev.set(o, k);
      q.push(o);
    });
  }
  if (!prev.has(b)) return null;
  const segs = [];
  for (let p = b; p !== a; ) {
    const k = prev.get(p);
    segs.unshift(k);
    const s = net.segs[k];
    p = s.a === p ? s.b : s.a;
  }
  return segs;
}

export function connect(net, a, b, ta, tb) {
  const out = cloneNet(net);
  const s = { a, b };
  if (hasT(ta)) s.ta = [r4(ta[0]), r4(ta[1])];
  if (hasT(tb)) s.tb = [r4(tb[0]), r4(tb[1])];
  const chain = a !== b ? pathBetween(out, a, b) : null;
  out.segs.push(s);
  const seg = out.segs.length - 1;
  let closed = false;
  if (chain && chain.length) {
    out.regions = [...(out.regions || []), { loops: [[...chain, seg]] }];
    closed = true;
  }
  return { net: out, seg, closed };
}

export function splitSeg(net, k, t) {
  const out = cloneNet(net);
  const s = out.segs[k];
  const c = segCubic(out, k);
  const curved = hasT(s.ta) || hasT(s.tb);
  const { left, right } = splitCubic(c[0], c[1], c[2], c[3], t);
  const m = left[3];
  out.pts.push({ x: r4(m[0]), y: r4(m[1]), ...(curved ? { m: "angle" } : {}) });
  const index = out.pts.length - 1;
  const b = s.b;
  const tbOld = s.tb;
  if (curved) {
    s.ta = [r4(left[1][0] - c[0][0]), r4(left[1][1] - c[0][1])];
    s.tb = [r4(left[2][0] - m[0]), r4(left[2][1] - m[1])];
  }
  s.b = index;
  const ns = { a: index, b };
  if (curved) {
    ns.ta = [r4(right[1][0] - m[0]), r4(right[1][1] - m[1])];
    ns.tb = [r4(right[2][0] - c[3][0]), r4(right[2][1] - c[3][1])];
  } else if (tbOld) ns.tb = tbOld;
  if (!hasT(s.ta)) delete s.ta;
  if (!hasT(s.tb)) delete s.tb;
  out.segs.push(ns);
  const nk = out.segs.length - 1;
  // loops that ran through the split segment now run through both halves
  for (const r of out.regions || []) r.loops = r.loops.map((l) => l.flatMap((x) => (x === k ? [k, nk] : [x])));
  return { net: out, index };
}

export function deleteSegs(net, sidxs) {
  return compact(net, new Set(), new Set(sidxs));
}

/** Deletes points; a point between exactly two segments is healed (its neighbors are joined by one segment). */
export function deletePoints(net, idxs) {
  let cur = cloneNet(net);
  const drop = new Set(idxs);
  const dropSegs = new Set();
  for (const i of [...drop].sort((a, b) => a - b)) {
    const inc = incident(cur, i).filter((k) => !dropSegs.has(k));
    if (inc.length === 2) {
      const [k1, k2] = inc;
      const s1 = cur.segs[k1];
      const s2 = cur.segs[k2];
      const o1 = s1.a === i ? s1.b : s1.a;
      const o2 = s2.a === i ? s2.b : s2.a;
      if (o1 !== o2 && !drop.has(o1) && !drop.has(o2)) {
        const t1 = s1.a === i ? s1.tb : s1.ta;
        const t2 = s2.a === i ? s2.tb : s2.ta;
        const merged = { a: o1, b: o2 };
        if (hasT(t1)) merged.ta = t1;
        if (hasT(t2)) merged.tb = t2;
        cur.segs[k1] = merged;
        dropSegs.add(k2);
        for (const r of cur.regions || []) r.loops = r.loops.map((l) => l.filter((x) => x !== k2));
        continue;
      }
    }
    for (const k of inc) dropSegs.add(k);
  }
  cur = compact(cur, drop, dropSegs);
  if (cur.regions) {
    cur.regions = cur.regions.map((r) => ({ ...r, loops: r.loops.filter((l) => l.length >= 2 && walkLoop(cur, l)) })).filter((r) => r.loops.length);
    if (!cur.regions.length) delete cur.regions;
  }
  return cur;
}

/** Breaks the path at points: each segment beyond the first gets its own copy of the point (its regions open). */
export function breakPoints(net, idxs) {
  const out = cloneNet(net);
  for (const i of idxs) {
    const inc = incident(out, i);
    for (const k of inc.slice(1)) {
      out.pts.push({ ...out.pts[i] });
      const s = out.segs[k];
      if (s.a === i) s.a = out.pts.length - 1;
      else s.b = out.pts.length - 1;
    }
  }
  if (out.regions) {
    out.regions = out.regions.map((r) => ({ ...r, loops: r.loops.filter((l) => walkLoop(out, l)) })).filter((r) => r.loops.length);
    if (!out.regions.length) delete out.regions;
  }
  return out;
}

export function movePoints(net, idxs, dx, dy) {
  const out = cloneNet(net);
  for (const i of idxs) {
    const p = out.pts[i];
    if (!p) continue;
    p.x = r4(p.x + dx);
    p.y = r4(p.y + dy);
  }
  return out;
}

/** Sets the handle of segment k at end "a" or "b"; the opposite handle at that point follows its mirroring. */
export function setHandle(net, k, end, v, { mode } = {}) {
  const out = cloneNet(net);
  const s = out.segs[k];
  const key = end === "a" ? "ta" : "tb";
  const pi = end === "a" ? s.a : s.b;
  if (hasT(v)) s[key] = [r4(v[0]), r4(v[1])];
  else delete s[key];
  const m = mode || out.pts[pi].m || "none";
  if (m === "none" || !hasT(v)) return out;
  const others = incident(out, pi).filter((x) => x !== k);
  if (others.length !== 1) return out;
  const o = out.segs[others[0]];
  const okey = o.a === pi ? "ta" : "tb";
  const len = Math.hypot(v[0], v[1]);
  const olen = m === "mirror" || !hasT(o[okey]) ? len : Math.hypot(o[okey][0], o[okey][1]);
  o[okey] = [r4((-v[0] / len) * olen), r4((-v[1] / len) * olen)];
  return out;
}

/** Bends segment k so that its point at t moves by (dx, dy): both handles move (the Bend tool, Ctrl/Cmd-drag). */
export function bendSeg(net, k, t, dx, dy) {
  const out = cloneNet(net);
  const s = out.segs[k];
  const tt = Math.max(0.05, Math.min(0.95, t));
  // the handles move by (1 - t) and t shares of the drag, scaled so that the curve point at t follows exactly
  const kk = 1 / (3 * tt * (1 - tt) * ((1 - tt) * (1 - tt) + tt * tt));
  const c = segCubic(out, k);
  const A = out.pts[s.a];
  const B = out.pts[s.b];
  s.ta = [r4(c[1][0] - A.x + dx * (1 - tt) * kk), r4(c[1][1] - A.y + dy * (1 - tt) * kk)];
  s.tb = [r4(c[2][0] - B.x + dx * tt * kk), r4(c[2][1] - B.y + dy * tt * kk)];
  for (const pi of [s.a, s.b]) if (out.pts[pi].m) out.pts[pi] = { ...out.pts[pi], m: "none" };
  return out;
}

/** Corner (no handles) ↔ smooth (automatic, mirrored handles) at point i. */
export function toggleSmooth(net, i) {
  const out = cloneNet(net);
  const inc = incident(out, i);
  const p = out.pts[i];
  const curved = inc.some((k) => hasT(out.segs[k].a === i ? out.segs[k].ta : out.segs[k].tb));
  if (curved) {
    for (const k of inc) delete out.segs[k][out.segs[k].a === i ? "ta" : "tb"];
    delete p.m;
    return out;
  }
  if (inc.length === 0) return out;
  const nb = inc.map((k) => {
    const s = out.segs[k];
    const o = out.pts[s.a === i ? s.b : s.a];
    return [o.x, o.y];
  });
  let tx;
  let ty;
  let l1;
  let l2;
  if (nb.length >= 2) {
    tx = nb[1][0] - nb[0][0];
    ty = nb[1][1] - nb[0][1];
    l1 = Math.hypot(nb[0][0] - p.x, nb[0][1] - p.y) / 3;
    l2 = Math.hypot(nb[1][0] - p.x, nb[1][1] - p.y) / 3;
  } else {
    tx = p.x - nb[0][0];
    ty = p.y - nb[0][1];
    l1 = Math.hypot(tx, ty) / 3;
    l2 = l1;
  }
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl;
  ty /= tl;
  inc.forEach((k, j) => {
    const s = out.segs[k];
    const key = s.a === i ? "ta" : "tb";
    if (j === 0) s[key] = [r4(-tx * l1), r4(-ty * l1)];
    else if (j === 1) s[key] = [r4(tx * l2), r4(ty * l2)];
  });
  if (inc.length === 1) {
    const s = out.segs[inc[0]];
    const key = s.a === i ? "ta" : "tb";
    s[key] = [r4(-tx * l1), r4(-ty * l1)];
  }
  p.m = "mirror";
  return out;
}

export function setPointProps(net, idxs, props) {
  const out = cloneNet(net);
  for (const i of idxs) {
    const p = out.pts[i];
    if (!p) continue;
    for (const [k, v] of Object.entries(props)) {
      if (v == null || (k === "r" && !(v > 0)) || (k === "cap" && v === "none") || (k === "m" && v === "none")) delete p[k];
      else p[k] = k === "r" ? r4(v) : v;
    }
  }
  return out;
}

/** End points (one segment) with the unit direction pointing away from the path. */
export function ends(net) {
  const deg = degree(net);
  const out = [];
  deg.forEach((d, i) => {
    if (d !== 1) return;
    const k = net.segs.findIndex((s) => s.a === i || s.b === i);
    const c = segCubic(net, k);
    const atA = net.segs[k].a === i;
    // the direction from the nearest distinct control point towards the end
    const seq = atA ? [c[0], c[1], c[2], c[3]] : [c[3], c[2], c[1], c[0]];
    const from = seq.slice(1).find((q) => Math.hypot(q[0] - seq[0][0], q[1] - seq[0][1]) > 1e-6) || seq[3];
    let dx = seq[0][0] - from[0];
    let dy = seq[0][1] - from[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l;
    dy /= l;
    out.push({ i, x: net.pts[i].x, y: net.pts[i].y, dx, dy });
  });
  return out;
}

const f2 = (v) => String(Math.round(v * 100) / 100 || 0);
const pt = (x, y) => `${f2(x)} ${f2(y)}`;

/**
 * Arrowhead outlines at end points for a stroke of `width`: `fill` (filled with the stroke color) and `line` (stroked
 * like the path). `kinds(end)` → a CAPS kind for each end.
 */
export function arrowGeometry(list, width, kinds) {
  const w = Math.max(0.5, width || 1);
  const L = Math.max(6, w * 3.5);
  const fill = [];
  const line = [];
  for (const e of list) {
    const k = kinds(e);
    if (!k || k === "none") continue;
    const { x, y, dx, dy } = e;
    const nx = -dy;
    const ny = dx;
    const P = (along, side) => [x + dx * along + nx * side, y + dy * along + ny * side];
    if (k === "line") {
      const a = P(-L, L * 0.6);
      const b = P(-L, -L * 0.6);
      line.push(`M${pt(...a)}L${pt(x, y)}L${pt(...b)}`);
    } else if (k === "triangle") {
      const a = P(-L, L * 0.55);
      const b = P(-L, -L * 0.55);
      const tip = P(w * 0.5, 0);
      fill.push(`M${pt(...tip)}L${pt(...a)}L${pt(...b)}Z`);
    } else if (k === "reversed") {
      const a = P(0, L * 0.55);
      const b = P(0, -L * 0.55);
      const tip = P(-L, 0);
      fill.push(`M${pt(...a)}L${pt(...tip)}L${pt(...b)}Z`);
    } else if (k === "circle") {
      const r = L * 0.42;
      fill.push(`M${pt(x - r, y)}a${f2(r)} ${f2(r)} 0 1 0 ${f2(2 * r)} 0a${f2(r)} ${f2(r)} 0 1 0 ${f2(-2 * r)} 0Z`);
    } else if (k === "diamond") {
      const r = L * 0.55;
      fill.push(`M${pt(...P(r, 0))}L${pt(...P(0, r))}L${pt(...P(-r, 0))}L${pt(...P(0, -r))}Z`);
    } else if (k === "square") {
      const r = L * 0.4;
      fill.push(`M${pt(...P(r, r))}L${pt(...P(r, -r))}L${pt(...P(-r, -r))}L${pt(...P(-r, r))}Z`);
    } else if (k === "bar") {
      const a = P(0, L * 0.6);
      const b = P(0, -L * 0.6);
      line.push(`M${pt(...a)}L${pt(...b)}`);
    }
  }
  return { fill: fill.join(""), line: line.join("") };
}

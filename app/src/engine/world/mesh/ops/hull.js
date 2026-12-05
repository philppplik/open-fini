// Convex hull (quickhull) of the selected vertices.

import { MeshBuilder, MeshError, vertexCount } from "../mesh.js";
import { bsHas } from "../select.js";
import { faceSelection, result } from "./common.js";
import { limitedDissolve } from "./dissolve.js";
import { triangulate } from "./triangulate.js";

/**
 * Quickhull over points (flat x, y, z) restricted to `ids`. Returns triangles [a, b, c, …] (point indices) facing
 * outward. Throws a MeshError for fewer than four points not in one plane.
 */
export function quickhull(pts, ids) {
  const P = (i) => [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]];
  if (ids.length < 4) throw new MeshError("Convex hull needs at least four points");
  let scale = 0;
  for (const i of ids) scale = Math.max(scale, Math.abs(pts[i * 3]), Math.abs(pts[i * 3 + 1]), Math.abs(pts[i * 3 + 2]));
  const eps = 1e-9 * Math.max(1, scale) * 3;
  // initial simplex
  let a = ids[0];
  let b = ids[0];
  for (const i of ids) {
    if (pts[i * 3] < pts[a * 3] || (pts[i * 3] === pts[a * 3] && i < a)) a = i;
    if (pts[i * 3] > pts[b * 3] || (pts[i * 3] === pts[b * 3] && i < b)) b = i;
  }
  const sub = (x, y) => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  const cross = (x, y) => [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  if (a === b) throw new MeshError("Convex hull needs points that are not all in one place");
  const ab = sub(P(b), P(a));
  let c = -1;
  let best = eps;
  for (const i of ids) {
    const d = Math.hypot(...cross(ab, sub(P(i), P(a))));
    if (d > best) {
      best = d;
      c = i;
    }
  }
  if (c < 0) throw new MeshError("Convex hull needs points that are not all on one line");
  const nrm = cross(ab, sub(P(c), P(a)));
  let d4 = -1;
  best = eps * Math.hypot(...nrm);
  for (const i of ids) {
    const d = Math.abs(dot(nrm, sub(P(i), P(a))));
    if (d > best) {
      best = d;
      d4 = i;
    }
  }
  if (d4 < 0) throw new MeshError("Convex hull needs points that are not all in one plane");
  const faces = [];
  const make = (x, y, z) => {
    const n = cross(sub(P(y), P(x)), sub(P(z), P(x)));
    const l = Math.hypot(...n) || 1;
    const f = { v: [x, y, z], n: n.map((q) => q / l), o: 0, out: [], alive: true };
    f.o = dot(f.n, P(x));
    faces.push(f);
    return f;
  };
  const dist = (f, i) => dot(f.n, P(i)) - f.o;
  const base = [
    [a, b, c],
    [a, c, d4],
    [a, d4, b],
    [b, d4, c],
  ];
  const cen = [0, 1, 2].map((k) => (pts[a * 3 + k] + pts[b * 3 + k] + pts[c * 3 + k] + pts[d4 * 3 + k]) / 4);
  for (const [x, y, z] of base) {
    const f = make(x, y, z);
    if (dot(f.n, cen) - f.o > 0) {
      faces.pop();
      make(x, z, y);
    }
  }
  const assign = (list, cands) => {
    for (const i of cands) {
      let bestF = null;
      let bd = eps;
      for (const f of list) {
        if (!f.alive) continue;
        const d = dist(f, i);
        if (d > bd) {
          bd = d;
          bestF = f;
        }
      }
      if (bestF) bestF.out.push(i);
    }
  };
  const used = new Set([a, b, c, d4]);
  assign(faces, ids.filter((i) => !used.has(i)));
  for (let guard = 0; guard < ids.length * 4 + 16; guard++) {
    const f = faces.find((x) => x.alive && x.out.length);
    if (!f) break;
    let eye = f.out[0];
    let bd = -Infinity;
    for (const i of f.out) {
      const d = dist(f, i);
      if (d > bd) {
        bd = d;
        eye = i;
      }
    }
    const visible = faces.filter((x) => x.alive && dist(x, eye) > eps);
    const edges = new Map();
    for (const vf of visible) for (let k = 0; k < 3; k++) edges.set(`${vf.v[k]},${vf.v[(k + 1) % 3]}`, [vf.v[k], vf.v[(k + 1) % 3]]);
    const horizon = [];
    for (const [x, y] of edges.values()) if (!edges.has(`${y},${x}`)) horizon.push([x, y]);
    const orphans = [];
    for (const vf of visible) {
      vf.alive = false;
      for (const i of vf.out) if (i !== eye) orphans.push(i);
      vf.out = [];
    }
    const fresh = horizon.map(([x, y]) => make(x, y, eye));
    assign(fresh, orphans);
  }
  const out = [];
  for (const f of faces) if (f.alive) out.push(...f.v);
  return out;
}

/**
 * Replaces the mesh by the convex hull of the selected vertices (all when none). joinCoplanar (default true) makes
 * each flat side one polygon; false keeps triangles.
 */
export function convexHull(m, sel, { joinCoplanar = true } = {}) {
  const nv = vertexCount(m);
  const ids = [];
  for (let v = 0; v < nv; v++) if (sel?.v && bsHas(sel.v, v)) ids.push(v);
  if (!ids.length) for (let v = 0; v < nv; v++) ids.push(v);
  const tris = quickhull(m.positions, ids);
  // vertex attributes follow their source vertex; corner attributes have no source corner (zero)
  const b = new MeshBuilder({ ...m, attrs: m.attrs.filter((a) => a.domain === "vertex") }, { vertices: ids.length, faces: tris.length / 3 });
  const map = new Map();
  const p = m.positions;
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i];
    if (!map.has(v)) map.set(v, b.addVertex(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], v));
  }
  for (let i = 0; i < tris.length; i += 3) {
    b.beginFace(-1);
    for (let k = 0; k < 3; k++) b.corner(map.get(tris[i + k]));
    b.endFace();
  }
  const out = b.build();
  // keep the corner attribute layout (UV sets) of the source with zero values
  let hull = { ...out, attrs: m.attrs.map((a) => out.attrs.find((x) => x.name === a.name) || { ...a, data: new Float32Array(out.corners.length * a.size) }) };
  // quickhull can keep points that end up on a hull edge or inside a hull face: merge coplanar triangles, which
  // also drops those points; triangulate again unless polygons are wanted
  hull = limitedDissolve(hull, null, { angle: 0.01, delimit: [] }).mesh;
  if (!joinCoplanar) hull = triangulate(hull, null).mesh;
  return result(hull, faceSelection(hull, [...Array(hull.faceStart.length - 1).keys()]));
}

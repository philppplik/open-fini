// Spin and screw: sweeps selected edges (or a face region) around an axis.

import { MeshBuilder, MeshError, faceCount, remapMesh, vertexCount } from "../mesh.js";
import { edgeChains } from "./bridge.js";
import { axisVector, result, selectedEdges, targetFaces, topology, vertSelection } from "./common.js";
import { extrudeRegion } from "./extrude.js";
import { rotateAbout } from "../build.js";

function rotator(axis, center, ang, shift) {
  const k = axisVector(axis);
  return (x, y, z) => {
    const r = rotateAbout([x - center[0], y - center[1], z - center[2]], k, ang);
    return [r[0] + center[0] + k[0] * shift, r[1] + center[1] + k[1] * shift, r[2] + center[2] + k[2] * shift];
  };
}

/**
 * Spins the selected edges around an axis through `center`: angle (degrees), steps, and for a screw `offset`
 * (distance along the axis per full sweep) and `turns`. Vertices on the axis are merged. A face selection is
 * extruded step by step instead (angle below 360).
 */
export function spin(m, sel, { axis = [0, 1, 0], center = [0, 0, 0], angle = 360, steps = 12, offset = 0, turns = 1 } = {}) {
  const n = Math.max(1, Math.min(1024, steps | 0)) * Math.max(1, turns | 0);
  const total = angle * Math.max(1, turns | 0);
  const mask = targetFaces(m, sel);
  if (mask.some(Boolean)) {
    if (Math.abs(total) >= 360 - 1e-9 && !offset) throw new MeshError("Spin a face region by less than 360 degrees, or spin its edges");
    let mesh = m;
    let s = sel;
    for (let i = 0; i < n; i++) {
      const r = extrudeRegion(mesh, s, { transform: rotator(axis, center, ((total / n) * Math.PI) / 180, (offset * Math.max(1, turns | 0)) / n) });
      mesh = r.mesh;
      s = r.selection;
    }
    return result(mesh, s);
  }
  const t = topology(m);
  const chains = edgeChains(m, t, selectedEdges(m, sel));
  if (!chains.length) throw new MeshError("Spin needs selected edges or faces");
  const wrap = Math.abs(total) >= 360 - 1e-9 && !offset;
  const copies = wrap ? n - 1 : n;
  const p = m.positions;
  const k = axisVector(axis);
  const b = new MeshBuilder(m, { vertices: vertexCount(m) * (copies + 1) });
  b.copyVertices();
  for (let f = 0; f < faceCount(m); f++) b.copyFace(f);
  const ring = new Map(); // original vertex -> ids per step
  const onAxis = new Set();
  for (const ch of chains) {
    for (const v of ch.verts) {
      if (ring.has(v)) continue;
      const ids = [v];
      const rel = [p[v * 3] - center[0], p[v * 3 + 1] - center[1], p[v * 3 + 2] - center[2]];
      const along = rel[0] * k[0] + rel[1] * k[1] + rel[2] * k[2];
      const dist = Math.hypot(rel[0] - k[0] * along, rel[1] - k[1] * along, rel[2] - k[2] * along);
      if (dist < 1e-6 && !offset) onAxis.add(v);
      for (let s = 1; s <= copies; s++) {
        const q = rotator(axis, center, ((total * s) / n) * (Math.PI / 180), (offset * Math.max(1, turns | 0) * s) / n)(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]);
        ids.push(b.addVertex(q[0], q[1], q[2], v));
      }
      if (wrap) ids.push(v);
      ring.set(v, ids);
    }
  }
  const corner = (v) => (t.vOut[v + 1] > t.vOut[v] ? t.vOutList[t.vOut[v]] : -1);
  const created = [];
  for (const ch of chains) {
    const vs = ch.closed ? [...ch.verts, ch.verts[0]] : ch.verts;
    // chains follow their half-edges; new faces run against them
    for (let i = 0; i + 1 < vs.length; i++) {
      const A = ring.get(vs[i]);
      const B = ring.get(vs[i + 1]);
      for (let s = 0; s < A.length - 1; s++) {
        b.beginFace(t.cFace[corner(vs[i])]);
        for (const v of [B[s], A[s], A[s + 1], B[s + 1]]) b.corner(v, corner(vs[v === B[s] || v === B[s + 1] ? i + 1 : i]), -1);
        created.push(b.endFace());
      }
    }
  }
  let out = b.build();
  if (onAxis.size) {
    const vmap = new Int32Array(vertexCount(out));
    for (let v = 0; v < vmap.length; v++) vmap[v] = v;
    for (const v of onAxis) for (const id of ring.get(v)) vmap[id] = v;
    out = remapMesh(out, vmap, { keepLoose: true });
  }
  const last = [];
  for (const ids of ring.values()) last.push(ids[ids.length - 1]);
  const lastMapped = out.vertexMap ? last.map((v) => out.vertexMap[v]).filter((v) => v >= 0) : last;
  return result(out, vertSelection(out, lastMapped));
}

/** Screw: spin with an axial offset per turn (defaults: 360 degrees, 2 turns, offset 1). */
export function screw(m, sel, { axis = [0, 1, 0], center = [0, 0, 0], steps = 12, turns = 2, offset = 1 } = {}) {
  return spin(m, sel, { axis, center, angle: 360, steps, offset, turns });
}

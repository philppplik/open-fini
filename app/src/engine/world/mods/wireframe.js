// Wireframe modifier: turns every edge into a solid frame bar of `thickness`. Each face keeps a rim along its edges
// (its corners move inward along the corner bisector) and the rims are thickened along the normals; neighboring
// faces share the outer rim, so a closed manifold input gives a closed manifold frame. Boundary edges get an outer
// wall. `even` keeps the bar width even at sharp corners; `replace: false` keeps the original faces as well.

import { MeshBuilder, faceCount, vertexCount } from "../mesh/mesh.js";
import { topology } from "../mesh/halfedge.js";
import { faceNormals, vertexNormals } from "../mesh/normals.js";
import { clamp } from "./common.js";

/** wireframe: { thickness, even, replace } */
export function wireframe(m, mod) {
  const nf = faceCount(m);
  if (!nf) return { mesh: m };
  const th = clamp(mod.thickness, 1e-9, 1e6, 0.02);
  const h = th / 2;
  const even = mod.even !== false;
  const replace = mod.replace !== false;
  const t = topology(m);
  const p = m.positions;
  const nv = vertexCount(m);
  const fn = faceNormals(m);
  const vn = vertexNormals(m, fn);
  const nc = m.corners.length;
  const b = new MeshBuilder(m, { vertices: nv * 3 + nc * 2, faces: nc * 4 + nf, corners: nc * 16 + nc });
  if (!replace) b.copyVertices();
  const used = new Uint8Array(nv);
  for (let c = 0; c < nc; c++) used[m.corners[c]] = 1;
  const top = new Int32Array(nv).fill(-1);
  const bot = new Int32Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) {
    if (!used[v]) continue;
    const o = v * 3;
    top[v] = b.addVertex(p[o] + vn[o] * h, p[o + 1] + vn[o + 1] * h, p[o + 2] + vn[o + 2] * h, v);
    bot[v] = b.addVertex(p[o] - vn[o] * h, p[o + 1] - vn[o + 1] * h, p[o + 2] - vn[o + 2] * h, v);
  }
  const itop = new Int32Array(nc);
  const ibot = new Int32Array(nc);
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (let c = s; c < e; c++) {
      cx += p[m.corners[c] * 3];
      cy += p[m.corners[c] * 3 + 1];
      cz += p[m.corners[c] * 3 + 2];
    }
    cx /= e - s;
    cy /= e - s;
    cz /= e - s;
    const nx = fn[f * 3];
    const ny = fn[f * 3 + 1];
    const nz = fn[f * 3 + 2];
    for (let c = s; c < e; c++) {
      const v = m.corners[c] * 3;
      const a = m.corners[c + 1 < e ? c + 1 : s] * 3;
      const z = m.corners[c > s ? c - 1 : e - 1] * 3;
      const e1 = unit(p[a] - p[v], p[a + 1] - p[v + 1], p[a + 2] - p[v + 2]) || [1, 0, 0];
      const e0 = unit(p[z] - p[v], p[z + 1] - p[v + 1], p[z + 2] - p[v + 2]) || [-1, 0, 0];
      let d = unit(e0[0] + e1[0], e0[1] + e1[1], e0[2] + e1[2]);
      // straight or reflex corner: the inward side is n × e1
      const inward = unit(ny * e1[2] - nz * e1[1], nz * e1[0] - nx * e1[2], nx * e1[1] - ny * e1[0]) || [0, 0, 0];
      if (!d || d[0] * inward[0] + d[1] * inward[1] + d[2] * inward[2] < 0) d = d ? [-d[0], -d[1], -d[2]] : inward;
      let w = h;
      if (even) {
        const sinHalf = Math.abs(d[0] * inward[0] + d[1] * inward[1] + d[2] * inward[2]);
        w = h / Math.max(0.1, sinHalf);
      }
      const toC = Math.hypot(cx - p[v], cy - p[v + 1], cz - p[v + 2]);
      w = Math.min(w, 0.9 * toC);
      const ix = p[v] + d[0] * w;
      const iy = p[v + 1] + d[1] * w;
      const iz = p[v + 2] + d[2] * w;
      itop[c] = b.addVertex(ix + nx * h, iy + ny * h, iz + nz * h, m.corners[c]);
      ibot[c] = b.addVertex(ix - nx * h, iy - ny * h, iz - nz * h, m.corners[c]);
    }
  }
  const quad = (f, vs, cs) => {
    b.beginFace(f);
    for (let i = 0; i < 4; i++) b.corner(vs[i], cs[i], -1);
    b.endFace();
  };
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    for (let c = s; c < e; c++) {
      const cn = c + 1 < e ? c + 1 : s;
      const v = m.corners[c];
      const w = m.corners[cn];
      quad(f, [top[v], top[w], itop[cn], itop[c]], [c, cn, cn, c]);
      quad(f, [bot[v], ibot[c], ibot[cn], bot[w]], [c, c, cn, cn]);
      quad(f, [itop[c], itop[cn], ibot[cn], ibot[c]], [c, cn, cn, c]);
      if (t.edgeN[t.cEdge[c]] === 1) quad(f, [top[w], top[v], bot[v], bot[w]], [cn, c, c, cn]);
    }
  }
  if (!replace) for (let f = 0; f < nf; f++) b.copyFace(f);
  return { mesh: b.build() };
}

function unit(x, y, z) {
  const l = Math.hypot(x, y, z);
  return l > 1e-20 ? [x / l, y / l, z / l] : null;
}

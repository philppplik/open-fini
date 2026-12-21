// Shared inputs of the modifier tests.
import { primitive } from "../../../app/src/engine/world/mesh/prims.js";
import { bounds, counts, meshHash } from "../../../app/src/engine/world/mesh/mesh.js";
import { filterMesh } from "../../../app/src/engine/world/mesh/ops/delete.js";
import { translation } from "../../../app/src/engine/world/mods/common.js";

/** A box with material 1 on its top faces. */
export function twoMaterialBox(prim = { kind: "box", segments: [2, 2, 2] }) {
  const m = primitive(prim);
  const faceMat = m.faceMat.slice();
  for (let f = 0; f < faceMat.length; f++) {
    const s = m.faceStart[f];
    let up = true;
    for (let c = s; c < m.faceStart[f + 1]; c++) up &&= m.positions[m.corners[c] * 3 + 1] > 0.49;
    if (up) faceMat[f] = 1;
  }
  return { ...m, faceMat };
}

/** The half of a mesh with x >= 0 (faces whose vertices all have x >= -eps). */
export function halfX(m) {
  const nf = m.faceStart.length - 1;
  const keep = new Uint8Array(nf);
  for (let f = 0; f < nf; f++) {
    let ok = true;
    for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) ok &&= m.positions[m.corners[c] * 3] >= -1e-6;
    keep[f] = ok ? 1 : 0;
  }
  const used = new Uint8Array(m.positions.length / 3);
  for (let f = 0; f < nf; f++) if (keep[f]) for (let c = m.faceStart[f]; c < m.faceStart[f + 1]; c++) used[m.corners[c]] = 1;
  return filterMesh(m, keep, used);
}

export const at = (x, y, z) => translation(x, y, z);

/** Summary used by the golden fixtures. */
export function summary(m, extra = {}) {
  const r = (x) => Math.round(x * 1e4) / 1e4;
  return { counts: counts(m), bounds: bounds(m).map((b) => b.map(r)), hash: meshHash(m), ...extra };
}

export { primitive };

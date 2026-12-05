// Merge: at center, at the cursor, at the first or last selected vertex, and by distance (weld).

import { MeshError, remapMesh, vertexCount } from "../mesh.js";
import { bsHas } from "../select.js";
import { result, vertSelection } from "./common.js";

function selectedVertexList(m, sel) {
  const out = [];
  const nv = vertexCount(m);
  if (sel?.v) for (let v = 0; v < nv; v++) if (bsHas(sel.v, v)) out.push(v);
  return out;
}

/**
 * Merges the selected vertices into one. params: at "center" | "cursor" | "first" | "last", point ([x, y, z] for
 * the cursor). Faces that collapse are removed; attributes of the kept vertex come from the first selected one.
 */
export function mergeAt(m, sel, { at = "center", point = [0, 0, 0] } = {}) {
  const verts = selectedVertexList(m, sel);
  if (verts.length < 2) return result(m, sel);
  const p = m.positions;
  let target;
  if (at === "cursor") target = point;
  else if (at === "first") target = [p[verts[0] * 3], p[verts[0] * 3 + 1], p[verts[0] * 3 + 2]];
  else if (at === "last") {
    const v = verts[verts.length - 1];
    target = [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
  } else if (at === "center") {
    target = [0, 0, 0];
    for (const v of verts) for (let k = 0; k < 3; k++) target[k] += p[v * 3 + k] / verts.length;
  } else throw new MeshError(`Unknown merge target "${at}"`);
  const nv = vertexCount(m);
  const vmap = new Int32Array(nv);
  for (let v = 0; v < nv; v++) vmap[v] = v;
  const keep = verts[0];
  for (const v of verts) vmap[v] = keep;
  const pos = p.slice();
  pos.set(target, keep * 3);
  const out = remapMesh({ ...m, positions: pos }, vmap, { keepLoose: true });
  return result(out, vertSelection(out, [out.vertexMap[keep]]));
}

/**
 * Welds vertices closer than `distance` (selected ones, or all when nothing is selected). Each cluster keeps its
 * lowest vertex index and position. Returns { mesh, selection, removed }.
 */
export function mergeByDistance(m, sel, { distance = 1e-4 } = {}) {
  const nv = vertexCount(m);
  let verts = selectedVertexList(m, sel);
  if (!verts.length) verts = [...Array(nv).keys()];
  const p = m.positions;
  const cell = Math.max(distance, 1e-12);
  const d2 = distance * distance;
  const parent = new Int32Array(nv);
  for (let v = 0; v < nv; v++) parent[v] = v;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const grid = new Map();
  const key = (x, y, z) => `${x},${y},${z}`;
  for (const v of verts) {
    const gx = Math.floor(p[v * 3] / cell);
    const gy = Math.floor(p[v * 3 + 1] / cell);
    const gz = Math.floor(p[v * 3 + 2] / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          const list = grid.get(key(gx + dx, gy + dy, gz + dz));
          if (!list) continue;
          for (const u of list) {
            const ex = p[u * 3] - p[v * 3];
            const ey = p[u * 3 + 1] - p[v * 3 + 1];
            const ez = p[u * 3 + 2] - p[v * 3 + 2];
            if (ex * ex + ey * ey + ez * ez <= d2) {
              const ra = find(u);
              const rb = find(v);
              if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
            }
          }
        }
      }
    }
    const k = key(gx, gy, gz);
    const list = grid.get(k);
    if (list) list.push(v);
    else grid.set(k, [v]);
  }
  const vmap = new Int32Array(nv);
  let removed = 0;
  for (let v = 0; v < nv; v++) {
    vmap[v] = find(v);
    if (vmap[v] !== v) removed++;
  }
  if (!removed) return result(m, sel, { removed: 0 });
  const out = remapMesh(m, vmap, { keepLoose: true });
  const kept = [];
  for (const v of verts) if (out.vertexMap[v] >= 0) kept.push(out.vertexMap[v]);
  return result(out, vertSelection(out, kept), { removed });
}

export function merge(m, sel, params = {}) {
  return params.at === "distance" ? mergeByDistance(m, sel, params) : mergeAt(m, sel, params);
}

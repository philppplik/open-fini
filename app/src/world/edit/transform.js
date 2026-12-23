// Moving, rotating and scaling mesh elements (docs/concepts/world-studio.md §6.2). Pure: no DOM; tested in Node
// (tests/world/edit-tools.test.js). A session has the shape the shared transform math expects (world/transform.js ▸
// beginTransform), so the viewport drives objects and elements with the same keys, handles, constraints and typed values.
//
//   beginElements(mesh, session, { matrix, mode, pivot, cursor, prop }) → st | null
//     st.pivot / st.axes.normal                 the pivot (world); the axes of the selection's normal (z = the normal)
//     st.positions(delta) → Float32Array        all vertex positions (local) for a delta
//     st.moving(v) → boolean                    vertices that follow (snapping skips them)
//     st.prop / st.setProp(prop)                proportional editing { on, radius, falloff, connected }
//   normalAxes(mesh, session, matrix) → [tangent, bitangent, normal]        activePoint(mesh, session) → local point | null
//   FALLOFFS / falloff(name, x)                 weight for a distance x in 0…1 of the radius
import { topology, faceComponents } from "../../engine/world/mesh/halfedge.js";
import { faceCenter, faceNormalInto } from "../../engine/world/mesh/mesh.js";
import { bsHas } from "../../engine/world/mesh/select.js";
import { add, sub, scale, dot, cross, norm, len, invert, transformPoint, applyLinear, linear, quatAxisAngle, composeMatrix } from "../math.js";

export const FALLOFFS = Object.freeze(["smooth", "sphere", "root", "linear", "sharp", "constant"]);
export function falloff(name, x) {
  const k = 1 - Math.max(0, Math.min(1, x));
  if (name === "sphere") return Math.sqrt(Math.max(0, 2 * k - k * k));
  if (name === "root") return Math.sqrt(k);
  if (name === "linear") return k;
  if (name === "sharp") return k * k;
  if (name === "constant") return k > 0 ? 1 : 0;
  return k * k * (3 - 2 * k);
}

const at = (p, v) => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];

export function activePoint(mesh, s) {
  const a = s.active;
  if (!a) return null;
  if (a.type === "v") return at(mesh.positions, a.id);
  if (a.type === "f") return faceCenter(mesh, a.id);
  const t = topology(mesh);
  return scale(add(at(mesh.positions, t.edgeV[a.id * 2]), at(mesh.positions, t.edgeV[a.id * 2 + 1])), 0.5);
}

/** World axes of the selection: z along its normal, x along the active (or first) edge where there is one. */
export function normalAxes(mesh, s, W) {
  const t = topology(mesh);
  const n = [0, 0, 0];
  const tmp = [0, 0, 0];
  const seen = new Set();
  const take = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    faceNormalInto(mesh, f, tmp);
    for (let k = 0; k < 3; k++) n[k] += tmp[k];
  };
  const faces = s.faces();
  if (faces.length) faces.forEach(take);
  else for (const v of s.verts()) for (let i = t.vOut[v]; i < t.vOut[v + 1]; i++) take(t.cFace[t.vOutList[i]]);
  // normals go through the inverse transpose
  const inv = invert(W);
  const world = inv ? [dot([inv[0], inv[1], inv[2]], n), dot([inv[4], inv[5], inv[6]], n), dot([inv[8], inv[9], inv[10]], n)] : n;
  const z = len(world) > 1e-12 ? norm(world) : [0, 1, 0];
  const e = s.active?.type === "e" ? s.active.id : s.edges()[0];
  let x = null;
  if (e != null) {
    const d = applyLinear(W, sub(at(mesh.positions, t.edgeV[e * 2 + 1]), at(mesh.positions, t.edgeV[e * 2])));
    x = sub(d, scale(z, dot(d, z)));
  }
  if (!x || len(x) < 1e-9) x = cross(Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], z);
  x = norm(x);
  return [x, cross(z, x), z];
}

/** Connected groups of selected vertices (over selected edges and faces) for the pivot "individual". */
function islands(mesh, s, verts) {
  const group = new Map(verts.map((v) => [v, v]));
  const find = (v) => {
    while (group.get(v) !== v) v = group.get(v);
    return v;
  };
  const join = (a, b) => {
    const x = find(a);
    const y = find(b);
    if (x !== y) group.set(Math.max(x, y), Math.min(x, y));
  };
  const t = topology(mesh);
  if (s.mode === "f") for (const f of s.faces()) for (let c = mesh.faceStart[f] + 1; c < mesh.faceStart[f + 1]; c++) join(mesh.corners[c - 1], mesh.corners[c]);
  else for (const e of s.edges()) join(t.edgeV[e * 2], t.edgeV[e * 2 + 1]);
  return find;
}

/** Distance (world) from every unselected vertex to the nearest selected one, through a k-d tree. */
function distances(world, sel, nv, reach) {
  const idx = Int32Array.from(sel);
  const build = (lo, hi, axis) => {
    if (hi - lo < 2) return;
    const part = idx.subarray(lo, hi);
    part.sort((a, b) => world[a * 3 + axis] - world[b * 3 + axis]);
    const mid = (lo + hi) >> 1;
    build(lo, mid, (axis + 1) % 3);
    build(mid + 1, hi, (axis + 1) % 3);
  };
  build(0, idx.length, 0);
  let best;
  const query = (x, lo, hi, axis) => {
    if (lo >= hi) return;
    const mid = (lo + hi) >> 1;
    const o = idx[mid] * 3;
    const d2 = (world[o] - world[x]) ** 2 + (world[o + 1] - world[x + 1]) ** 2 + (world[o + 2] - world[x + 2]) ** 2;
    if (d2 < best) best = d2;
    const d = world[x + axis] - world[o + axis];
    const next = (axis + 1) % 3;
    if (d < 0) {
      query(x, lo, mid, next);
      if (d * d < best) query(x, mid + 1, hi, next);
    } else {
      query(x, mid + 1, hi, next);
      if (d * d < best) query(x, lo, mid, next);
    }
  };
  const out = new Float32Array(nv);
  for (let v = 0; v < nv; v++) {
    if (!reach(v)) {
      out[v] = Infinity;
      continue;
    }
    best = Infinity;
    query(v * 3, 0, idx.length, 0);
    out[v] = Math.sqrt(best);
  }
  return out;
}

export function beginElements(mesh, s, { matrix: W, mode = "move", pivot = "median", cursor = [0, 0, 0], prop = null } = {}) {
  const verts = s.verts();
  const Winv = invert(W);
  if (!verts.length || !Winv) return null;
  const nv = mesh.positions.length / 3;
  let worldAll = null;
  /** World positions of all vertices, computed when a drag starts (handles need the pivot only). */
  const world = () => {
    if (!worldAll) {
      worldAll = new Float64Array(nv * 3);
      for (let v = 0; v < nv; v++) worldAll.set(transformPoint(W, at(mesh.positions, v)), v * 3);
    }
    return worldAll;
  };

  let center = [0, 0, 0];
  if (pivot === "bounds") {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const v of verts) transformPoint(W, at(mesh.positions, v)).forEach((x, k) => ((lo[k] = Math.min(lo[k], x)), (hi[k] = Math.max(hi[k], x))));
    center = scale(add(lo, hi), 0.5);
  } else {
    for (const v of verts) for (let k = 0; k < 3; k++) center[k] += mesh.positions[v * 3 + k] / verts.length;
    center = transformPoint(W, center);
    const act = pivot === "active" && activePoint(mesh, s);
    if (act) center = transformPoint(W, act);
    if (pivot === "cursor") center = cursor.slice();
  }

  let dist = null; // computed on first use
  let list = null; // [vertex], [weight], [pivot x, y, z] of everything that moves
  let own = null;
  /** The pivot of a vertex: with individual origins the middle of its own part. */
  function pivotOf(v) {
    if (pivot !== "individual") return center;
    if (own) return own[v] || center;
    own = [];
    const find = islands(mesh, s, verts);
    const sums = new Map();
    for (const v of verts) {
      const r = find(v);
      const c = sums.get(r) || sums.set(r, [0, 0, 0, 0]).get(r);
      transformPoint(W, at(mesh.positions, v)).forEach((x, k) => (c[k] += x));
      c[3]++;
    }
    for (const v of verts) {
      const c = sums.get(find(v));
      own[v] = [c[0] / c[3], c[1] / c[3], c[2] / c[3]];
    }
    return own[v] || center;
  }

  function collect() {
    if (list) return list;
    list = { v: verts.slice(), w: verts.map(() => 1) };
    if (st.prop?.on) {
      if (!dist) {
        let reach = () => true;
        if (st.prop.connected) {
          const t = topology(mesh);
          const { comp } = faceComponents(mesh, t);
          const partOf = (v) => (t.vOut[v + 1] > t.vOut[v] ? comp[t.cFace[t.vOutList[t.vOut[v]]]] : -1 - v);
          const parts = new Set(verts.map(partOf));
          reach = (v) => parts.has(partOf(v));
        }
        dist = distances(world(), verts, nv, reach);
      }
      for (let v = 0; v < nv; v++) {
        if (dist[v] >= st.prop.radius || bsHas(s.sel.v, v)) continue;
        const w = falloff(st.prop.falloff, dist[v] / st.prop.radius);
        if (w > 1e-5) (list.v.push(v), list.w.push(w));
      }
    }
    list.has = new Uint8Array(nv);
    for (const v of list.v) list.has[v] = 1;
    return list;
  }

  const st = {
    elements: true,
    mode,
    pivot: center,
    pivotMode: pivot,
    items: [{ id: "mesh", W, origin: center }],
    active: "mesh",
    axes: { normal: normalAxes(mesh, s, W) },
    prop,
    setProp(next) {
      if (next.connected !== st.prop?.connected) dist = null;
      st.prop = next;
      list = null;
    },
    moving: (v) => collect().has[v] === 1,
    positions(delta) {
      const out = mesh.positions.slice();
      const { v: vs, w: ws } = collect();
      const put = (v, q) => {
        out[v * 3] = Winv[0] * q[0] + Winv[4] * q[1] + Winv[8] * q[2] + Winv[12];
        out[v * 3 + 1] = Winv[1] * q[0] + Winv[5] * q[1] + Winv[9] * q[2] + Winv[13];
        out[v * 3 + 2] = Winv[2] * q[0] + Winv[6] * q[1] + Winv[10] * q[2] + Winv[14];
      };
      if (delta.move) {
        // added in local space, so untouched components keep their exact value
        const d = applyLinear(Winv, delta.move);
        vs.forEach((v, i) => {
          for (let k = 0; k < 3; k++) if (d[k]) out[v * 3 + k] = mesh.positions[v * 3 + k] + d[k] * ws[i];
        });
        return out;
      }
      const wp = world();
      if (delta.rotate) {
        const full = linear(composeMatrix([0, 0, 0], quatAxisAngle(delta.rotate.axis, delta.rotate.deg), [1, 1, 1]));
        vs.forEach((v, i) => {
          const R = ws[i] === 1 ? full : linear(composeMatrix([0, 0, 0], quatAxisAngle(delta.rotate.axis, delta.rotate.deg * ws[i]), [1, 1, 1]));
          const c = pivotOf(v);
          const x = wp[v * 3] - c[0];
          const y = wp[v * 3 + 1] - c[1];
          const z = wp[v * 3 + 2] - c[2];
          put(v, [c[0] + R[0][0] * x + R[1][0] * y + R[2][0] * z, c[1] + R[0][1] * x + R[1][1] * y + R[2][1] * z, c[2] + R[0][2] * x + R[1][2] * y + R[2][2] * z]);
        });
        return out;
      }
      const basis = delta.basis || [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
      vs.forEach((v, i) => {
        const c = pivotOf(v);
        const o = [wp[v * 3] - c[0], wp[v * 3 + 1] - c[1], wp[v * 3 + 2] - c[2]];
        let q = c.slice();
        for (let k = 0; k < 3; k++) q = add(q, scale(basis[k], dot(o, basis[k]) * (1 + (delta.scale[k] - 1) * ws[i])));
        put(v, q);
      });
      return out;
    },
  };
  return st;
}

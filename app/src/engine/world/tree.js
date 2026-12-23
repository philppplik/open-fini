// Tree views of the flat World node map and world matrices (docs/concepts/world-studio.md §3.2). Pure.
//
// Children are derived: an Index maps a parent key (a node id, or "#<sceneId>" for the root nodes of a scene) to the
// ids of its children sorted by `ord`, ties broken by id (as on every collaboration replica). The index is cached per
// `model.nodes` object (a WeakMap), so it is built once per revision; ops.js hands the index it maintained while
// changing the model to the cache (`adoptIndex`), so a property edit never rebuilds it.
//
// Matrices are 4×4, column-major (glTF and three.js order), as plain arrays of 16 numbers. `xf.r` is Euler degrees
// applied in the order `xf.ro` as three.js defines it ("XYZ": M = Rx · Ry · Rz); `xf.q` (x, y, z, w), when present,
// wins over `xf.r`. World matrices are cached per `model.nodes` object.
//
// Public API
//   parentKey(node) / sceneKey(sceneId)
//   indexOf(model) → Index / adoptIndex(nodes, ix)
//   children(model, id) / roots(model, sceneId) / siblings(model, id)
//   ancestors(model, id) / depthOf(model, id) / isInside(model, id, ancestorId)
//   descendants(model, id) / subtree(model, ids) / topmost(model, ids) / walk(model, sceneId, fn)
//   sceneList(model)
//   eulerToQuat(r, ro) / composeMatrix(p, q, s) / localMatrix(xf) / multiply(a, b) / worldMatrix(model, id)
//   transformPoint(m, p)
//   summarize(model)                        counts for `ofini info` and the Doctor
import { LIMITS } from "./schema.js";

const TOP = "#";
const EMPTY = Object.freeze([]);
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Parent key of a node: its parent id, or "#<scene>" at the scene root. */
export const parentKey = (n) => (n.parent == null ? TOP + n.scene : n.parent);
/** Parent key of the root of a scene. */
export const sceneKey = (sceneId) => TOP + sceneId;

const ordOf = (n) => (n && typeof n.ord === "string" ? n.ord : "");
const compare = (nodes, a, b) => {
  const x = ordOf(nodes[a]);
  const y = ordOf(nodes[b]);
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

export class Index {
  /** @param {Map<string, string[]>} [map] */
  constructor(map = new Map()) {
    this.map = map;
    /** keys whose arrays this index owns (copy on write after `fork`) */
    this.own = new Set();
  }

  static build(nodes) {
    const map = new Map();
    for (const id of Object.keys(nodes)) {
      const n = nodes[id];
      if (!isObj(n)) continue;
      const k = parentKey(n);
      let a = map.get(k);
      if (!a) map.set(k, (a = []));
      a.push(id);
    }
    for (const a of map.values()) a.sort((x, y) => compare(nodes, x, y));
    return new Index(map);
  }

  /** Sorted child ids of a parent key (do not mutate). */
  get(key) {
    return this.map.get(key) || EMPTY;
  }

  /** A copy that shares the arrays until it changes them. */
  fork() {
    return new Index(new Map(this.map));
  }

  _own(key) {
    let a = this.map.get(key);
    if (!this.own.has(key)) {
      a = a ? a.slice() : [];
      this.map.set(key, a);
      this.own.add(key);
    }
    return a;
  }

  /** Inserts `id` (already in `nodes`) at its sorted place among the children of its parent key. */
  add(nodes, id) {
    const a = this._own(parentKey(nodes[id]));
    let lo = 0;
    let hi = a.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compare(nodes, a[mid], id) < 0) lo = mid + 1;
      else hi = mid;
    }
    a.splice(lo, 0, id);
  }

  /** Removes `id` from the children of `key`. */
  remove(key, id) {
    if (!this.map.has(key)) return;
    const a = this._own(key);
    const i = a.indexOf(id);
    if (i >= 0) a.splice(i, 1);
    if (!a.length) {
      this.map.delete(key);
      this.own.delete(key);
    }
  }
}

const cache = new WeakMap();

/** The (cached) index of `model`. */
export function indexOf(model) {
  const nodes = isObj(model?.nodes) ? model.nodes : {};
  let ix = cache.get(nodes);
  if (!ix) {
    ix = Index.build(nodes);
    cache.set(nodes, ix);
  }
  return ix;
}

/** Registers `ix` as the index of the `nodes` object (used by ops.js; the index must match `nodes` exactly). */
export function adoptIndex(nodes, ix) {
  ix.own = new Set();
  cache.set(nodes, ix);
}

/** Child ids of a node, in order. */
export const children = (model, id) => indexOf(model).get(id);
/** Root node ids of a scene, in order. */
export const roots = (model, sceneId) => indexOf(model).get(sceneKey(sceneId));
/** Ids of the node and its siblings, in order. */
export function siblings(model, id) {
  const n = model.nodes[id];
  return n ? indexOf(model).get(parentKey(n)) : EMPTY;
}

/** Ancestor ids from the parent up to the scene root (stops at a cycle in an invalid model). */
export function ancestors(model, id) {
  const out = [];
  const seen = new Set([id]);
  let p = model.nodes[id]?.parent;
  while (p != null && !seen.has(p) && model.nodes[p]) {
    out.push(p);
    seen.add(p);
    p = model.nodes[p].parent;
  }
  return out;
}

/** Nesting depth: 0 at the scene root. */
export const depthOf = (model, id) => ancestors(model, id).length;

/** True when `id` is `ancestorId` or lies inside it. */
export function isInside(model, id, ancestorId) {
  if (id === ancestorId) return true;
  const seen = new Set();
  let p = model.nodes[id]?.parent;
  while (p != null && !seen.has(p)) {
    if (p === ancestorId) return true;
    seen.add(p);
    p = model.nodes[p]?.parent;
  }
  return false;
}

/** Descendant ids of a node in pre-order (without the node itself). */
export function descendants(model, id) {
  const ix = indexOf(model);
  const out = [];
  const stack = [...ix.get(id)].reverse();
  while (stack.length) {
    const c = stack.pop();
    out.push(c);
    const kids = ix.get(c);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

/** The ids of `ids` that are not inside another of `ids`, in the given order. */
export function topmost(model, ids) {
  const set = new Set(ids);
  return [...set].filter((id) => !ancestors(model, id).some((a) => set.has(a)));
}

/** Every id of the subtrees of `ids` (topmost first, pre-order), each once. */
export function subtree(model, ids) {
  const out = [];
  const seen = new Set();
  for (const r of topmost(model, ids)) {
    if (!model.nodes[r] || seen.has(r)) continue;
    for (const id of [r, ...descendants(model, r)]) if (!seen.has(id)) seen.add(id), out.push(id);
  }
  return out;
}

/** Walks the nodes of a scene in pre-order. `fn(node, depth)` may return false to skip the children of that node. */
export function walk(model, sceneId, fn) {
  const ix = indexOf(model);
  const visit = (ids, depth) => {
    for (const id of ids) {
      const n = model.nodes[id];
      if (!n) continue;
      if (fn(n, depth) === false) continue;
      visit(ix.get(id), depth + 1);
    }
  };
  visit(ix.get(sceneKey(sceneId)), 0);
}

/** Scenes sorted by `ord` (then id). */
export function sceneList(model) {
  return Object.values(isObj(model?.scenes) ? model.scenes : {})
    .filter(isObj)
    .sort((a, b) => (ordOf(a) < ordOf(b) ? -1 : ordOf(a) > ordOf(b) ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// ------------------------------------------------------------------------------------------------- matrices

const RAD = Math.PI / 180;
const IDENTITY = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const vec = (a, d) => (Array.isArray(a) && a.length === 3 ? a.map((x, i) => num(x, d[i])) : d);

function qmul(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

/** Quaternion [x, y, z, w] of Euler degrees `r` in the order `ro` (three.js semantics: "XYZ" = Rx · Ry · Rz). */
export function eulerToQuat(r, ro = "XYZ") {
  const [x, y, z] = vec(r, [0, 0, 0]);
  const axis = {
    X: [Math.sin((x * RAD) / 2), 0, 0, Math.cos((x * RAD) / 2)],
    Y: [0, Math.sin((y * RAD) / 2), 0, Math.cos((y * RAD) / 2)],
    Z: [0, 0, Math.sin((z * RAD) / 2), Math.cos((z * RAD) / 2)],
  };
  const order = typeof ro === "string" && /^[XYZ]{3}$/.test(ro) ? ro : "XYZ";
  return qmul(qmul(axis[order[0]], axis[order[1]]), axis[order[2]]);
}

/** Column-major matrix of translation `p`, rotation quaternion `q` and scale `s` (T · R · S). */
export function composeMatrix(p, q, s) {
  let [x, y, z, w] = q;
  const len = Math.hypot(x, y, z, w) || 1;
  x /= len;
  y /= len;
  z /= len;
  w /= len;
  const [sx, sy, sz] = s;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    p[0], p[1], p[2], 1,
  ];
}

/** Local matrix of a node transform (`xf`); an omitted transform is the identity. */
export function localMatrix(xf) {
  if (!isObj(xf)) return IDENTITY.slice();
  const q = Array.isArray(xf.q) && xf.q.length === 4 && xf.q.every(Number.isFinite) ? xf.q : eulerToQuat(xf.r, xf.ro);
  return composeMatrix(vec(xf.p, [0, 0, 0]), q, vec(xf.s, [1, 1, 1]));
}

/** a · b (column-major). */
export function multiply(a, b) {
  const out = new Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}

/** A point transformed by a matrix. */
export const transformPoint = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];

const worldCache = new WeakMap();

/** World matrix of a node (parents' matrices times its own), cached per revision of the node map. */
export function worldMatrix(model, id) {
  const nodes = isObj(model?.nodes) ? model.nodes : {};
  let memo = worldCache.get(nodes);
  if (!memo) worldCache.set(nodes, (memo = new Map()));
  const chain = [];
  const seen = new Set();
  let cur = id;
  while (cur != null && nodes[cur] && !memo.has(cur) && !seen.has(cur) && chain.length <= LIMITS.depth) {
    seen.add(cur);
    chain.push(cur);
    cur = nodes[cur].parent;
  }
  let m = cur != null && memo.has(cur) ? memo.get(cur) : IDENTITY;
  for (let i = chain.length - 1; i >= 0; i--) {
    m = multiply(m, localMatrix(nodes[chain[i]].xf));
    memo.set(chain[i], m);
  }
  return (memo.get(id) || m).slice();
}

/** Counts used by `ofini info`, the Doctor and the describe tools. Tolerates invalid models. */
export function summarize(model) {
  const obj = (v) => (isObj(v) ? v : {});
  const nodes = Object.values(obj(model?.nodes)).filter(isObj);
  const byType = {};
  let channels = 0;
  let keyframes = 0;
  const countAnim = (anim) => {
    for (const t of Object.values(obj(anim))) {
      channels++;
      if (Array.isArray(t?.kf)) keyframes += t.kf.length;
    }
  };
  for (const n of nodes) {
    byType[n.type] = (byType[n.type] || 0) + 1;
    countAnim(n.anim);
  }
  for (const m of [...Object.values(obj(model?.materials)), ...Object.values(obj(model?.envs))]) countAnim(m?.anim);
  const meshes = Object.values(obj(model?.meshes)).filter(isObj);
  return {
    schema: model?.schema ?? null,
    scenes: Object.keys(obj(model?.scenes)).length,
    nodes: nodes.length,
    byType,
    meshes: meshes.length,
    faces: meshes.reduce((s, m) => s + (Number.isFinite(m.counts?.f) ? m.counts.f : 0), 0),
    vertices: meshes.reduce((s, m) => s + (Number.isFinite(m.counts?.v) ? m.counts.v : 0), 0),
    materials: Object.keys(obj(model?.materials)).length,
    shaders: Object.keys(obj(model?.shaders)).length,
    textures: Object.keys(obj(model?.textures)).length,
    envs: Object.keys(obj(model?.envs)).length,
    renders: Object.keys(obj(model?.renders)).length,
    media: Object.keys(obj(model?.media)).length,
    cameras: byType.camera || 0,
    lights: byType.light || 0,
    channels,
    keyframes,
  };
}

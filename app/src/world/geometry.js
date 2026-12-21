// Evaluated geometry and bounds for the World Studio shell. Pure: no DOM, no three.js; tested in Node.
//
// A parametric primitive (`node.prim`, schema names of engine/world/schema.js ▸ primDefaults) is turned into the
// kernel's parameters (engine/world/mesh/prims.js ▸ PRIMITIVES), generated once per `prim` object (models are
// immutable, so an unchanged node keeps its geometry) and handed to the render sync as MeshData (`nodeGeometry`, the
// `geometry` option of world/render/viewport.js) and to the software preview. Bounds feed framing, picking without a
// GPU, the selection outline and the pivot.
//
// Public API
//   kernelPrim(prim) → kernel parameters        primMeshData(prim) → MeshData | null (cached)
//   nodeGeometry(node, model) → MeshData | null (primitives; mesh bodies are decoded by the sync itself)
//   bodyMeshData(entry) → MeshData | null (cached per body)
//   kernelMesh(node, model) → kernel mesh | null (cached; the base mesh modifiers start from, evaluate.js)
//   setEvaluated(node, { data, bounds }) / evaluatedOf(node)   the result of a modifier stack, used for bounds and counts
//   localBounds(model, id) / worldBounds(model, id) / boundsOf(model, ids) / sceneBounds(model, sceneId)
//   faceCount(model, id) → faces of the node's geometry (statistics, descriptions)
import { primitive } from "../engine/world/mesh/prims.js";
import { toMeshData, meshFromBody } from "../engine/world/mesh/ofwm.js";
import { readBody, meshBounds } from "../engine/world/mesh-body.js";
import { worldMatrix, roots, children } from "../engine/world/tree.js";
import { transformBounds, unionBounds } from "./math.js";

const num = (v, d) => (Number.isFinite(v) ? v : d);
const pair = (v, d) => (Array.isArray(v) ? [num(v[0], d), num(v[1], d)] : [num(v, d), num(v, d)]);

/** Kernel parameters of a primitive stored with the schema's names. */
export function kernelPrim(prim = {}) {
  const k = prim.kind;
  switch (k) {
    case "box":
      return { kind: k, size: prim.size, segments: prim.segs };
    case "rounded-box":
      return { kind: k, size: prim.size, radius: prim.radius, segments: prim.segs };
    case "sphere":
      return { kind: k, radius: prim.radius, segments: prim.segs, rings: prim.rings };
    case "icosphere":
      return { kind: k, radius: prim.radius, subdivisions: prim.detail };
    case "cylinder":
      return { kind: k, radius: prim.radius, depth: prim.height, vertices: prim.segs, cap: prim.caps === false ? "none" : "ngon" };
    case "prism":
      return { kind: k, radius: prim.radius, depth: prim.height, sides: prim.segs };
    case "cone":
      return { kind: k, radius1: prim.radius, radius2: 0, depth: prim.height, vertices: prim.segs };
    case "pyramid":
      return { kind: k, size: num(prim.radius, 0.5) * 2, height: prim.height, sides: prim.segs };
    case "torus":
      return { kind: k, major: prim.radius, minor: prim.tube, majorSegments: prim.segs, minorSegments: prim.sides };
    case "plane": {
      const [w, d] = pair(prim.size, 1);
      return { kind: "grid", size: [w, d], x: 1, y: 1 };
    }
    case "grid": {
      const [x, y] = pair(prim.segs, 10);
      return { kind: k, size: pair(prim.size, 1), x, y };
    }
    case "capsule":
      return { kind: k, radius: prim.radius, length: Math.max(0, num(prim.height, 1) - 2 * num(prim.radius, 0.25)), segments: prim.segs };
    case "disc":
      return { kind: k, radius: prim.radius, vertices: prim.segs };
    case "tube":
      return { kind: k, outer: prim.radius, inner: prim.inner, depth: prim.height, vertices: prim.segs };
    case "stairs": {
      const s = Array.isArray(prim.size) ? prim.size : [1, 1, 2];
      return { kind: k, steps: prim.steps, width: s[0], height: s[1], depth: s[2] };
    }
    case "star":
      return { kind: k, points: prim.points, outer: prim.radius, inner: prim.inner, depth: prim.depth };
    case "heart":
      return { kind: k, size: prim.size, depth: prim.depth };
    case "knot":
      return { kind: k, p: prim.p, q: prim.q, radius: prim.radius, tube: prim.tube, segments: prim.segs, sides: prim.sides };
    case "mascot":
      return { kind: k, size: prim.size, segments: 16 * Math.max(1, Math.min(4, num(prim.detail, 2))) };
    default:
      return { ...prim };
  }
}

const primCache = new WeakMap(); // prim object → { data, bounds } | null
const bodyCache = new WeakMap(); // body bytes → { data, bounds } | null

function entryOf(prim) {
  if (!prim || typeof prim !== "object") return null;
  if (primCache.has(prim)) return primCache.get(prim);
  let e = null;
  try {
    const data = toMeshData(primitive(kernelPrim(prim)));
    e = { data, bounds: meshBounds(data) };
  } catch {
    e = null; // a primitive the kernel refuses draws nothing; the inspector still shows its parameters
  }
  primCache.set(prim, e);
  return e;
}

function bodyEntry(entry) {
  const body = entry?.body;
  if (!(body instanceof Uint8Array)) return null;
  if (bodyCache.has(body)) return bodyCache.get(body);
  let e = null;
  try {
    const data = readBody(body);
    e = { data, bounds: meshBounds(data) };
  } catch {
    e = null;
  }
  bodyCache.set(body, e);
  return e;
}

export const primMeshData = (prim) => entryOf(prim)?.data || null;
export const bodyMeshData = (entry) => bodyEntry(entry)?.data || null;

/** Base geometry of a mesh node: its body, else its primitive (modifier stacks: evaluate.js). */
export function nodeGeometry(node, model) {
  if (node?.type !== "mesh") return null;
  if (typeof node.mesh === "string") return bodyMeshData(model?.meshes?.[node.mesh]);
  return node.prim ? primMeshData(node.prim) : null;
}

const kernels = new WeakMap(); // prim object or body bytes → kernel mesh | null

export function kernelMesh(node, model) {
  if (node?.type !== "mesh") return null;
  const src = typeof node.mesh === "string" ? model?.meshes?.[node.mesh]?.body : node.prim;
  if (!src || typeof src !== "object") return null;
  if (!kernels.has(src)) {
    let m = null;
    try {
      m = src instanceof Uint8Array ? meshFromBody(src) : primitive(kernelPrim(src));
    } catch {
      m = null;
    }
    kernels.set(src, m);
  }
  return kernels.get(src);
}

// keyed by the (immutable) stack, so a moved or renamed node keeps its result
const evaluated = new WeakMap(); // mods array → { src, data, bounds }
export const setEvaluated = (node, e) => void (node?.mods && evaluated.set(node.mods, { ...e, src: node.mesh || node.prim }));
export function evaluatedOf(node) {
  const e = node?.mods?.length ? evaluated.get(node.mods) : null;
  return e && e.src === (node.mesh || node.prim) ? e : null;
}

const POINT = 0.12; // half size of the box that stands for a camera, a light or an empty

/** Bounds of a node in its own space (a small box for nodes without geometry). */
export function localBounds(model, id, depth = 0) {
  const n = model?.nodes?.[id];
  if (!n) return null;
  if (n.type === "mesh") {
    const done = evaluatedOf(n);
    if (done?.bounds) return done.bounds;
    const e = typeof n.mesh === "string" ? model.meshes?.[n.mesh] : null;
    if (e) {
      if (Array.isArray(e.bounds) && e.bounds.length === 2) return e.bounds;
      return bodyEntry(e)?.bounds || null;
    }
    const p = entryOf(n.prim);
    if (p) return p.bounds;
  }
  if (n.type === "instance" && depth < 8 && typeof n.of === "string") return localBounds(model, n.of, depth + 1);
  return [[-POINT, -POINT, -POINT], [POINT, POINT, POINT]];
}

/** World-space axis-aligned bounds of one node (without its children). */
export function worldBounds(model, id) {
  const b = localBounds(model, id);
  return b ? transformBounds(worldMatrix(model, id), b) : null;
}

/** Union of the world bounds of nodes and, with `deep`, their descendants. */
export function boundsOf(model, ids, { deep = true } = {}) {
  const list = [];
  const visit = (id, d) => {
    const n = model.nodes[id];
    if (!n || n.visible === false) return;
    list.push(worldBounds(model, id));
    if (deep && d < 64) for (const c of children(model, id)) visit(c, d + 1);
  };
  for (const id of ids) visit(id, 0);
  return unionBounds(list);
}

/** Bounds of everything visible in a scene except cameras and lights far away (they would make "frame all" useless). */
export function sceneBounds(model, sceneId) {
  const ids = roots(model, sceneId);
  const list = [];
  const visit = (id) => {
    const n = model.nodes[id];
    if (!n || n.visible === false) return;
    if (n.type !== "camera" && n.type !== "light") list.push(worldBounds(model, id));
    for (const c of children(model, id)) visit(c);
  };
  for (const id of ids) visit(id);
  return unionBounds(list);
}

/** Number of faces drawn for a node (0 for nodes without geometry). */
export function faceCount(model, id) {
  const n = model?.nodes?.[id];
  if (!n) return 0;
  if (n.type === "instance" && typeof n.of === "string" && n.of !== id) return faceCount(model, n.of);
  if (n.type !== "mesh") return 0;
  const done = evaluatedOf(n);
  if (done) return done.data.faceSizes.length;
  if (typeof n.mesh === "string") return model.meshes?.[n.mesh]?.counts?.f || 0;
  return entryOf(n.prim)?.data.faceSizes.length || 0;
}

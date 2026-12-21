// World Studio modifier stack (concept 3.3 and 5.2): evaluate(baseMesh, mods, ctx) -> { mesh, instances, warnings }.
//
// The stack runs top to bottom on the base mesh. Every stack position has a key: the hash of the previous key and
// of the modifier's parameters (plus the meshes and transforms of the nodes it refers to, and the level for
// subsurf). With an EvalCache in ctx, intermediate results are kept per node and position, so an edit re-evaluates
// only from the first entry whose key changed; the cache is an LRU capped in bytes (512 MiB by default, 17.2).
//
// ctx: {
//   mode: "view" | "render"             subsurf levels; `view: false` entries are skipped in "view"
//   node: id                            cache slot (with `cache`)
//   cache: EvalCache
//   baseHash: string                    the base body's hash when known (else meshHash of the base)
//   matrix: [16]                        this node's world matrix (displace in global space)
//   refs: { [id]: { mesh, matrix, hash? } | [ … ] }   referenced nodes in this node's space; a collection tag maps
//                                       to a list (boolean cutters)
//   texture: (ref, samples) => values   CPU texture hook (deform.js)
//   registry: { type: fn }              overrides (tests)
// }
// Every modifier is (mesh, mod, ctx) -> { mesh, instances?, warnings? } (or a promise). The heavy WebAssembly
// libraries load only inside boolean, decimate and remesh (vendor.js).

import { meshHash } from "../mesh/mesh.js";
import { subsurf } from "./subsurf.js";
import { array, bevel, mirror, solidify, triangulate, weld } from "./geometry.js";
import { displace, smooth } from "./deform.js";
import { wireframe } from "./wireframe.js";
import { scatter } from "./scatter.js";
import { boolean } from "./boolean.js";
import { decimate } from "./decimate.js";
import { remesh } from "./remesh.js";

export { catmullClark, ccLevel } from "./subsurf.js";
export { registerTextureEvaluator } from "./deform.js";
export { vendorStatus, loadManifold, loadMeshopt } from "./vendor.js";

export const MODIFIERS = Object.freeze({ subsurf, mirror, array, solidify, bevel, boolean, displace, decimate, weld, triangulate, smooth, wireframe, remesh, scatter });

/** Types that need a WebAssembly library. */
export const WASM_MODIFIERS = Object.freeze(["boolean", "decimate", "remesh"]);

export const MAX_STACK = 32;

// ------------------------------------------------------------------------------------------------ keys

const hashes = new WeakMap();

/** meshHash, cached per (immutable) mesh object. */
export function hashOf(m) {
  let h = hashes.get(m);
  if (!h) {
    h = meshHash(m);
    hashes.set(m, h);
  }
  return h;
}

/** JSON with sorted keys; typed arrays as plain arrays. */
export function stableJson(x) {
  if (x === undefined) return "null";
  if (x === null || typeof x !== "object") return JSON.stringify(x);
  if (ArrayBuffer.isView(x)) return `[${Array.from(x).join(",")}]`;
  if (Array.isArray(x)) return `[${x.map(stableJson).join(",")}]`;
  return `{${Object.keys(x)
    .sort()
    .filter((k) => x[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${stableJson(x[k])}`)
    .join(",")}}`;
}

function str64(s) {
  let h1 = 0x811c9dc5 | 0;
  let h2 = 0x9e3779b9 | 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

/** Node ids a modifier refers to. */
export function modRefs(mod) {
  const ids = [mod.pivot, mod.offset?.node, mod.caps?.start, mod.caps?.end, mod.with, mod.curve];
  return ids.filter((x) => typeof x === "string" && x);
}

function refKey(ctx, id) {
  const r = ctx?.refs?.[id];
  if (!r) return "-";
  const one = (x) => (x.hash || (x.mesh ? hashOf(x.mesh) : "")) + "@" + (x.matrix ? Array.from(x.matrix).join(",") : "");
  return Array.isArray(r) ? r.map(one).join("|") : one(r);
}

/** Whether entry `mod` runs in this mode. */
export function isActive(mod, ctx) {
  if (!mod || mod.on === false) return false;
  if ((ctx?.mode || "view") === "view" && mod.view === false) return false;
  return true;
}

/** Keys per stack position (null for skipped entries, which keep the previous key). */
export function stackKeys(baseKey, mods, ctx = {}) {
  const keys = [];
  let prev = baseKey;
  for (const mod of mods.slice(0, MAX_STACK)) {
    if (!isActive(mod, ctx)) {
      keys.push(null);
      continue;
    }
    const { id: _id, ...params } = mod;
    let s = `${prev}|${stableJson(params)}`;
    if (mod.type === "subsurf") s += `|mode:${ctx.mode || "view"}`;
    for (const id of modRefs(mod)) s += `|${id}=${refKey(ctx, id)}`;
    if (mod.type === "displace" || mod.type === "scatter") s += `|tex:${ctx.textureKey || ""}|m:${ctx.matrix ? ctx.matrix.join(",") : ""}`;
    prev = str64(s);
    keys.push(prev);
  }
  return keys;
}

// ------------------------------------------------------------------------------------------------ cache

export function meshBytes(m) {
  if (!m) return 0;
  let n = m.positions.byteLength + m.faceStart.byteLength + m.corners.byteLength + m.faceMat.byteLength + m.faceSmooth.byteLength + m.crease.byteLength + m.seam.byteLength + m.sharp.byteLength;
  for (const a of m.attrs) n += a.data.byteLength;
  return n;
}

/** Per-node, per-position results in an LRU capped in bytes. */
export class EvalCache {
  constructor({ maxBytes = 512 * 1024 * 1024 } = {}) {
    this.maxBytes = maxBytes;
    this.bytes = 0;
    this.nodes = new Map();
  }
  get(node) {
    const e = this.nodes.get(node);
    if (!e) return null;
    this.nodes.delete(node);
    this.nodes.set(node, e);
    return e;
  }
  set(node, entry) {
    const old = this.nodes.get(node);
    if (old) this.bytes -= old.bytes;
    this.nodes.delete(node);
    entry.bytes = entry.steps.reduce((s, x) => s + (x ? meshBytes(x.mesh) : 0), 0);
    this.nodes.set(node, entry);
    this.bytes += entry.bytes;
    for (const [k, v] of this.nodes) {
      if (this.bytes <= this.maxBytes || k === node) break;
      this.nodes.delete(k);
      this.bytes -= v.bytes;
    }
  }
  delete(node) {
    const e = this.nodes.get(node);
    if (e) this.bytes -= e.bytes;
    this.nodes.delete(node);
  }
  clear() {
    this.nodes.clear();
    this.bytes = 0;
  }
}

// ------------------------------------------------------------------------------------------------ evaluation

/**
 * Evaluates a modifier stack.
 * @returns {Promise<{ mesh, instances: object[], warnings: object[], key: string, stats: { evaluated: number[], resumedAt: number, ms: number[] } }>}
 */
export async function evaluate(baseMesh, mods = [], ctx = {}) {
  const list = Array.isArray(mods) ? mods : [];
  const registry = { ...MODIFIERS, ...(ctx.registry || {}) };
  const baseKey = ctx.baseHash || hashOf(baseMesh);
  const keys = stackKeys(baseKey, list, ctx);
  const node = ctx.node ?? "";
  const cached = ctx.cache ? ctx.cache.get(node) : null;
  const steps = new Array(keys.length).fill(null);
  // the longest cached prefix: same base, same keys
  let start = 0;
  let state = { mesh: baseMesh, instances: [], warnings: [] };
  if (cached && cached.baseKey === baseKey) {
    for (let i = 0; i < keys.length; i++) {
      if (keys[i] === null) {
        steps[i] = null;
        start = i + 1;
        continue;
      }
      const c = cached.steps[i];
      if (!c || c.key !== keys[i]) break;
      steps[i] = c;
      state = c;
      start = i + 1;
    }
  }
  const warnings0 = [];
  if (list.length > MAX_STACK) warnings0.push({ code: "mods-limit", message: `Only the first ${MAX_STACK} modifiers are evaluated.` });
  const evaluated = [];
  const ms = new Array(keys.length).fill(0);
  for (let i = start; i < keys.length; i++) {
    if (keys[i] === null) continue;
    const mod = list[i];
    const fn = Object.hasOwn(registry, mod.type) ? registry[mod.type] : null;
    const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    let next;
    if (!fn) {
      next = { mesh: state.mesh, instances: state.instances, warnings: [...state.warnings, { code: "mod-unknown", index: i, message: `Unknown modifier “${mod.type}”.` }] };
    } else {
      try {
        const r = (await fn(state.mesh, mod, ctx)) || {};
        next = {
          mesh: r.mesh || state.mesh,
          instances: r.instances?.length ? [...state.instances, ...r.instances] : state.instances,
          warnings: r.warnings?.length ? [...state.warnings, ...r.warnings.map((w) => ({ ...w, index: i, mod: mod.id ?? null }))] : state.warnings,
        };
      } catch (err) {
        next = { mesh: state.mesh, instances: state.instances, warnings: [...state.warnings, { code: "mod-failed", index: i, mod: mod.id ?? null, message: `${mod.type}: ${err?.message || err}` }] };
      }
    }
    ms[i] = (typeof performance !== "undefined" ? performance.now() : Date.now()) - t0;
    evaluated.push(i);
    state = { ...next, key: keys[i] };
    steps[i] = state;
  }
  if (ctx.cache) ctx.cache.set(node, { baseKey, steps });
  const key = [...keys].reverse().find((k) => k) || baseKey;
  return { mesh: state.mesh, instances: state.instances, warnings: [...warnings0, ...state.warnings], key, stats: { evaluated, resumedAt: start, ms } };
}

/**
 * Applying a modifier (concept 5.2): entries 0 .. `index` are evaluated with their render settings and baked into
 * the new base mesh; the remaining entries stay on the stack. One undo step for the caller.
 */
export async function applyModifier(baseMesh, mods, index, ctx = {}) {
  const r = await evaluate(baseMesh, mods.slice(0, index + 1), { ...ctx, cache: null, mode: "render" });
  return { mesh: r.mesh, mods: mods.slice(index + 1), warnings: r.warnings };
}

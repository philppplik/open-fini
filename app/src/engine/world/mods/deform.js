// Deforming modifiers: smooth (Laplacian, or Taubin when keeping the volume) and displace (a texture sampled on the
// CPU per vertex). Both keep the topology and every attribute; only positions change.
//
// Texture hook (for the material graph of T8): displace asks, in order, `ctx.texture(ref, samples)` (the caller's
// evaluator, in the thread that runs the stack), then an evaluator registered with registerTextureEvaluator(), then
// the built-ins below. `samples` is { count, positions: Float32Array(3n), uvs: Float32Array(2n) | null } in the
// chosen space; the result is a Float32Array(n) of values (0..1 nominal) or a promise of one.
// Built-ins: no texture = 1 everywhere (displace by (1 - mid) × strength, as Blender does), "noise[:scale]" = a
// smooth 3D value noise of the position, "checker[:scale]" = a 3D checker, "uv-u" / "uv-v" = the UV coordinate.

import { vertexCount, withPositions } from "../mesh/mesh.js";
import { topology } from "../mesh/halfedge.js";
import { vertexNormals } from "../mesh/normals.js";
import { clamp, invertAffine } from "./common.js";

/** smooth: { factor, repeat, keepVolume } */
export function smooth(m, mod) {
  const factor = clamp(mod.factor, -10, 10, 0.5);
  const repeat = Math.round(clamp(mod.repeat, 0, 1000, 1));
  if (!repeat || !factor) return { mesh: m };
  return { mesh: withPositions(m, laplacian(m, factor, repeat, !!mod.keepVolume)) };
}

/** Laplacian smoothing (umbrella operator over edge neighbors); Taubin λ|μ steps when `taubin`. */
export function laplacian(m, lambda, repeat, taubin = false) {
  const t = topology(m);
  const nv = vertexCount(m);
  let p = Float64Array.from(m.positions);
  let q = new Float64Array(p.length);
  const mu = taubin ? 1 / (0.1 - 1 / lambda) : 0;
  const step = (k) => {
    for (let v = 0; v < nv; v++) {
      const s = t.vEdge[v];
      const e = t.vEdge[v + 1];
      const o = v * 3;
      if (e === s) {
        q[o] = p[o];
        q[o + 1] = p[o + 1];
        q[o + 2] = p[o + 2];
        continue;
      }
      let x = 0;
      let y = 0;
      let z = 0;
      for (let i = s; i < e; i++) {
        const ed = t.vEdgeList[i];
        const w = (t.edgeV[ed * 2] === v ? t.edgeV[ed * 2 + 1] : t.edgeV[ed * 2]) * 3;
        x += p[w];
        y += p[w + 1];
        z += p[w + 2];
      }
      const n = e - s;
      q[o] = p[o] + k * (x / n - p[o]);
      q[o + 1] = p[o + 1] + k * (y / n - p[o + 1]);
      q[o + 2] = p[o + 2] + k * (z / n - p[o + 2]);
    }
    const tmp = p;
    p = q;
    q = tmp;
  };
  for (let r = 0; r < repeat; r++) {
    step(lambda);
    if (taubin) step(mu);
  }
  return Float32Array.from(p);
}

// ------------------------------------------------------------------------------------------------ textures

let registered = null;

/** Registers the CPU texture evaluator (T8's material graph): (ref, samples) => Float32Array | Promise | null. */
export function registerTextureEvaluator(fn) {
  registered = typeof fn === "function" ? fn : null;
}

function hash3(x, y, z) {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/** Smooth 3D value noise in 0..1. */
export function valueNoise(x, y, z) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const l = (a, b, t) => a + (b - a) * t;
  const c = (i, j, k) => hash3(xi + i, yi + j, zi + k);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), sx), l(c(0, 1, 0), c(1, 1, 0), sx), sy), l(l(c(0, 0, 1), c(1, 0, 1), sx), l(c(0, 1, 1), c(1, 1, 1), sx), sy), sz);
}

function builtinTexture(ref, { count, positions, uvs }) {
  const out = new Float32Array(count);
  if (ref == null || ref === "") return out.fill(1);
  const [name, arg] = String(ref).split(":");
  const scale = Number(arg) > 0 ? Number(arg) : 1;
  if (name === "noise" || name === "checker") {
    for (let i = 0; i < count; i++) {
      const x = positions[i * 3] * scale;
      const y = positions[i * 3 + 1] * scale;
      const z = positions[i * 3 + 2] * scale;
      out[i] = name === "noise" ? valueNoise(x, y, z) : (Math.floor(x) + Math.floor(y) + Math.floor(z)) & 1;
    }
    return out;
  }
  if ((name === "uv-u" || name === "uv-v") && uvs) {
    const k = name === "uv-u" ? 0 : 1;
    for (let i = 0; i < count; i++) out[i] = uvs[i * 2 + k] * scale;
    return out;
  }
  return null;
}

export async function sampleTexture(ref, samples, ctx) {
  for (const fn of [ctx?.texture, registered]) {
    if (typeof fn !== "function") continue;
    const r = await fn(ref, samples);
    if (r && r.length === samples.count) return r;
  }
  return builtinTexture(ref, samples);
}

/** Per-vertex UV: the mean of the vertex's corner UVs in the first UV set. */
function vertexUVs(m) {
  const a = m.attrs.find((x) => x.kind === "uv");
  if (!a) return null;
  const nv = vertexCount(m);
  const out = new Float32Array(nv * 2);
  const n = new Uint32Array(nv);
  if (a.domain === "vertex") return a.data.slice();
  for (let c = 0; c < m.corners.length; c++) {
    const v = m.corners[c];
    out[v * 2] += a.data[c * 2];
    out[v * 2 + 1] += a.data[c * 2 + 1];
    n[v]++;
  }
  for (let v = 0; v < nv; v++) {
    if (!n[v]) continue;
    out[v * 2] /= n[v];
    out[v * 2 + 1] /= n[v];
  }
  return out;
}

/** displace: { texture, strength, mid, dir: "normal" | "x" | "y" | "z", space: "local" | "global" } */
export async function displace(m, mod, ctx) {
  const nv = vertexCount(m);
  if (!nv) return { mesh: m };
  const strength = clamp(mod.strength, -1e6, 1e6, 0.1);
  const mid = clamp(mod.mid, -1e6, 1e6, 0.5);
  const global = mod.space === "global" && Array.isArray(ctx?.matrix);
  const M = global ? ctx.matrix : null;
  const p = m.positions;
  let positions = p;
  if (M) {
    positions = new Float32Array(p.length);
    for (let i = 0; i < p.length; i += 3) {
      positions[i] = M[0] * p[i] + M[4] * p[i + 1] + M[8] * p[i + 2] + M[12];
      positions[i + 1] = M[1] * p[i] + M[5] * p[i + 1] + M[9] * p[i + 2] + M[13];
      positions[i + 2] = M[2] * p[i] + M[6] * p[i + 1] + M[10] * p[i + 2] + M[14];
    }
  }
  const values = await sampleTexture(mod.texture ?? null, { count: nv, positions, uvs: vertexUVs(m) }, ctx);
  if (!values) return { mesh: m, warnings: [{ code: "displace-texture", message: `Displace: the texture “${mod.texture}” cannot be evaluated on the CPU yet.` }] };
  const dir = mod.dir || "normal";
  const out = new Float32Array(p.length);
  if (dir === "normal") {
    const vn = vertexNormals(m);
    for (let v = 0; v < nv; v++) {
      const d = (values[v] - mid) * strength;
      out[v * 3] = p[v * 3] + vn[v * 3] * d;
      out[v * 3 + 1] = p[v * 3 + 1] + vn[v * 3 + 1] * d;
      out[v * 3 + 2] = p[v * 3 + 2] + vn[v * 3 + 2] * d;
    }
  } else {
    const k = { x: 0, y: 1, z: 2 }[dir] ?? 2;
    let axis = [0, 0, 0];
    axis[k] = 1;
    if (M) {
      // a world axis in local space: column k of the inverse
      const inv = invertAffine(M);
      if (inv) {
        const x = inv[k * 4];
        const y = inv[k * 4 + 1];
        const z = inv[k * 4 + 2];
        const l = Math.hypot(x, y, z) || 1;
        axis = [x / l, y / l, z / l];
      }
    }
    for (let v = 0; v < nv; v++) {
      const d = (values[v] - mid) * strength;
      out[v * 3] = p[v * 3] + axis[0] * d;
      out[v * 3 + 1] = p[v * 3 + 1] + axis[1] * d;
      out[v * 3 + 2] = p[v * 3 + 2] + axis[2] * d;
    }
  }
  return { mesh: withPositions(m, out) };
}

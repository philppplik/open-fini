// A small software picture of a material: a ball in a studio light (docs/concepts/world-studio.md §7.5). Pure, so the
// panel, the gallery, the CLI and the tests share it and no second GPU renderer is needed. An approximation: one key
// light, an analytic room for reflections, no shadows and no real refraction.
//
// Public API
//   renderBall(material, { size = 96, image? }) → { width, height, data: RGBA bytes (transparent around the ball) }
//   renderFlat(material, { id, socket, size = 64, image? }) → the output of one graph node over the unit square | null
import { createCpu } from "./cpu.js";
import { lower, outputType } from "./graph.js";
import { linearToSrgb } from "../tonemap.js";

const at = (v, k, i) => {
  const c = Array.isArray(v) ? v[v.length === 1 ? 0 : k] : v;
  return typeof c === "number" ? c : c[i];
};
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const KEY = [-0.45, 0.62, 0.64];

/** Light from direction (x, y, z) in the preview room, blurred by roughness: sky, floor, a window, a strip. */
function room(x, y, z, rough, out) {
  const soft = 0.04 + rough * 0.9;
  const sky = smooth(-0.15 - soft, 0.15 + soft, y);
  const window = smooth(0.78 - soft * 0.9, 0.8 + soft * 0.25, x * KEY[0] + y * KEY[1] + z * KEY[2]) * (2.6 / (1 + rough * 2.2));
  const strip = smooth(0.8 - soft, 0.92 + soft * 0.3, x) * (1.3 / (1 + rough * 2));
  const v = 0.1 + sky * 0.42 + window + strip;
  out[0] = v;
  out[1] = v * 1.005;
  out[2] = v * 1.03 + (1 - sky) * 0.01;
  return out;
}
const tone = (v) => {
  // the shoulder keeps bright glows from clipping to white at once
  const x = v < 0 ? 0 : v;
  return clamp(linearToSrgb(x < 0.7 ? x : 0.7 + (1 - Math.exp(-(x - 0.7) / 0.6)) * 0.3));
};

export function renderBall(material, { size = 96, image } = {}) {
  const data = new Uint8ClampedArray(size * size * 4);
  const R = 0.96;
  const px = [];
  for (let i = 0; i < size * size; i++) {
    const x = (((i % size) + 0.5) / size) * 2 - 1;
    const y = 1 - ((Math.floor(i / size) + 0.5) / size) * 2;
    if (x * x + y * y < (R + 2 / size) ** 2) px.push(i);
  }
  const n = px.length;
  const f = () => new Float32Array(n);
  const N = [f(), f(), f()];
  const uv = [f(), f()];
  const T = [f(), f(), f()];
  const B = [f(), f(), f()];
  const cover = f();
  // the ball is turned a little, so that axis-aligned patterns do not look straight on
  const turn = 0.5;
  for (let k = 0; k < n; k++) {
    let x = ((((px[k] % size) + 0.5) / size) * 2 - 1) / R;
    let y = (1 - ((Math.floor(px[k] / size) + 0.5) / size) * 2) / R;
    const d = Math.hypot(x, y);
    cover[k] = clamp((1 - d) * R * size * 0.5 + 0.5);
    if (d > 0.999) (x *= 0.999 / d), (y *= 0.999 / d);
    const z = Math.sqrt(1 - x * x - y * y);
    N[0][k] = x;
    N[1][k] = y;
    N[2][k] = z;
    const a = Math.atan2(x, z);
    const s = Math.hypot(x, z) || 1e-4;
    uv[0][k] = 0.5 + (a + turn) / Math.PI;
    uv[1][k] = Math.acos(y) / Math.PI;
    T[0][k] = z / s;
    T[2][k] = -x / s;
    // along +v the point moves down the ball
    B[0][k] = (y * x) / s;
    B[1][k] = -s;
    B[2][k] = (y * z) / s;
  }
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const spin = (v, r) => [v[0].map((x, i) => (x * c + v[2][i] * s) * r), v[1].map((y) => y * r), v[2].map((z, i) => (z * c - v[0][i] * s) * r)];
  const geo = { uv, position: spin(N, 0.5), positionWorld: spin(N, 0.5), normal: N, normalWorld: N, viewDir: [0, 0, 1], cameraDistance: 3, dPdu: spin(T, Math.PI / 2), dPdv: spin(B, Math.PI / 2) };
  const O = createCpu({ count: n, geo, image, detail: 1 / 512 });
  const r = lower(O, material);
  const v = r.values;
  const lit = r.type !== "output.unlit" && r.type !== null;
  const toon = r.type === "output.toon";
  const env = [0, 0, 0];
  const base = v.baseColor ?? [0.6, 0.02, 0.6];
  const get = (name, k, i, d) => (v[name] === undefined || v[name] === null ? d : at(v[name], k, i));
  for (let i = 0; i < n; i++) {
    let nx = N[0][i];
    let ny = N[1][i];
    let nz = N[2][i];
    const nm = v.normal;
    if (nm) {
      const [a, b, d] = [at(nm, 0, i), at(nm, 1, i), at(nm, 2, i)];
      nx = T[0][i] * a - B[0][i] * b + N[0][i] * d;
      ny = -B[1][i] * b + N[1][i] * d;
      nz = T[2][i] * a - B[2][i] * b + N[2][i] * d;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l;
      ny /= l;
      nz /= l;
    }
    const rgb = [0, 0, 0];
    const alpha = clamp(get("alpha", 0, i, 1));
    if (!lit) for (let k = 0; k < 3; k++) rgb[k] = at(base, k, i);
    else {
      const nl = Math.max(0, nx * KEY[0] + ny * KEY[1] + nz * KEY[2]);
      if (toon) {
        const steps = v.steps || 3;
        const q = Math.min(steps - 1, Math.floor(nl * steps)) / (steps - 1);
        for (let k = 0; k < 3; k++) rgb[k] = at(base, k, i) * (0.25 + 0.85 * q);
      } else {
        const nv = Math.max(0.02, nz, N[2][i] * 0.4); // bumps at the rim must not flicker
        const rough = Math.max(0.03, clamp(get("roughness", 0, i, 0.5)));
        const metal = clamp(get("metallic", 0, i, 0));
        const spec = clamp(get("specular", 0, i, 1));
        const clear = clamp(get("clearcoat", 0, i, 0));
        const trans = clamp(get("transmission", 0, i, 0)) * (1 - metal);
        const occ = clamp(get("occlusion", 0, i, 1));
        const fres = (1 - nv) ** 5;
        const refl = room(2 * nz * nx, 2 * nz * ny, 2 * nz * nz - 1, rough, env).slice();
        // the key light's highlight (GGX with the half vector)
        const [hx, hy, hz] = [KEY[0], KEY[1], KEY[2] + 1];
        const hl = Math.hypot(hx, hy, hz);
        const nh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl);
        const a2 = rough ** 4;
        const D = a2 / (Math.PI * (nh * nh * (a2 - 1) + 1) ** 2);
        const hi = Math.min(6, (D * nl * 0.5) / (nv + nl + 0.1));
        const ior = get("ior", 0, i, 1.5);
        const f0d = ((ior - 1) / (ior + 1)) ** 2;
        const behind = 0.24 + 0.5 * smooth(-0.5, 0.7, -N[1][i] * 0.8 + N[0][i] * 0.3 + (1 - rough) * 0.12 * Math.sign(Math.sin(N[0][i] * 9)));
        for (let k = 0; k < 3; k++) {
          const c0 = at(base, k, i);
          const f0 = f0d * spec * (1 - metal) + c0 * metal;
          const F = f0 + (Math.max(1 - rough, f0) - f0) * fres;
          const diffuse = c0 * (1 - metal) * (0.34 + 0.16 * ny + nl * 0.75) * occ;
          rgb[k] = diffuse * (1 - trans) + c0 * behind * trans * (1 - fres) + refl[k] * F * occ + hi * F;
          rgb[k] += get("sheenColor", k, i, 0) * (1 - nv) ** 2 * 0.8;
        }
        if (clear > 0) {
          const cr = Math.max(0.03, clamp(get("clearcoatRoughness", 0, i, 0)));
          const q = room(2 * N[2][i] * N[0][i], 2 * N[2][i] * N[1][i], 2 * N[2][i] ** 2 - 1, cr, env);
          const F = (0.04 + 0.96 * (1 - N[2][i]) ** 5) * clear;
          for (let k = 0; k < 3; k++) rgb[k] = rgb[k] * (1 - F) + q[k] * F;
        }
      }
      const glow = get("emissiveStrength", 0, i, 1);
      for (let k = 0; k < 3; k++) rgb[k] += get("emissive", k, i, 0) * glow;
    }
    const o = px[i] * 4;
    for (let k = 0; k < 3; k++) data[o + k] = tone(rgb[k]) * 255;
    data[o + 3] = cover[i] * (material?.blend === "blend" || material?.blend === "add" ? alpha : material?.blend === "mask" ? +(alpha >= (material.alphaCutoff ?? 0.5)) : 1) * 255;
  }
  return { width: size, height: size, data };
}

export function renderFlat(material, { id, socket, size = 64, image } = {}) {
  const type = outputType(material, id, socket);
  if (!type) return null;
  const n = size * size;
  const u = new Float32Array(n);
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) (u[i] = ((i % size) + 0.5) / size), (w[i] = (Math.floor(i / size) + 0.5) / size);
  const O = createCpu({ count: n, image, detail: 1 / 256, geo: { uv: [u, w], position: [u.map((x) => x - 0.5), w.map((y) => 0.5 - y), 0.5], dPdu: [1, 0, 0], dPdv: [0, -1, 0] } });
  // the node's output takes the place of the material's
  const probe = { ...(material.time ? { time: material.time } : {}), model: "unlit", graph: { nodes: { ...material.graph.nodes }, links: [...(material.graph.links || [])] } };
  for (const [k, node] of Object.entries(probe.graph.nodes)) if (node.type?.startsWith("output.")) delete probe.graph.nodes[k];
  probe.graph.nodes["_probe"] = { id: "_probe", type: type === "normal" ? "output.pbr" : "output.unlit", in: {} };
  probe.graph.links.push([id, socket, "_probe", type === "normal" ? "normal" : "baseColor"]);
  const r = lower(O, probe, { want: ["baseColor", "normal"] });
  const v = type === "normal" ? r.values.normal : r.linked.has("baseColor") ? r.values.baseColor : null;
  if (!v) return null;
  const data = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) data[i * 4 + k] = 255 * (type === "normal" ? at(v, k, i) * 0.5 + 0.5 : type === "color" ? clamp(linearToSrgb(Math.max(0, at(v, k, i)))) : clamp(at(v, k, i)));
    data[i * 4 + 3] = 255;
  }
  return { width: size, height: size, data };
}

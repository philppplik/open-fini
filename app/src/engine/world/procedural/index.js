// Things from nature as ordinary meshes: terrain, rocks, trees, bushes and clouds. Pure; the same seed gives the same
// mesh on every machine. The assistant's `world_create` offers them as object types.
//
// Every generator returns { mesh, slots }: a kernel mesh (mesh/mesh.js) that stands on y = 0 or, for terrain, lies around
// it, and the names of its material slots in order ("grass", "sand", "rock" …; defaults in SLOT_MATERIALS).
//
//   terrain({ size: [w, d], height, seed, detail, shape, segments, step })   shape: island, hills, mountain, dunes, valley
//   rock({ size, seed, detail })        tree({ height, seed, style, detail })  style: round, pine, palm, bare
//   bush({ size, seed })                cloud({ size, seed })
//   GENERATORS                          type → { make, params, slots }; params: { name: { def, min, max } | { def, of } }
import { concatMeshes, fromPolygons } from "../mesh/mesh.js";
import { primitive } from "../mesh/prims.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A number in [0, 1) for whole coordinates and a seed. */
function hash(x, y, z, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth noise, −1 to 1. */
function noise(x, y, z, seed) {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [u, v, w] = [x - i, y - j, z - k].map((t) => t * t * t * (t * (t * 6 - 15) + 10));
  let s = 0;
  for (let c = 0; c < 8; c++) s += hash(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2), seed) * (c & 1 ? u : 1 - u) * (c & 2 ? v : 1 - v) * (c & 4 ? w : 1 - w);
  return s * 2 - 1;
}
function fractal(x, y, z, seed, octaves = 4) {
  let s = 0;
  let a = 0.5;
  for (let o = 0; o < octaves; o++) {
    s += a * noise(x, y, z, seed + o * 17);
    a *= 0.5;
    x *= 2.03;
    y *= 2.03;
    z *= 2.03;
  }
  return s;
}
/** Seeded numbers in order. */
const dice = (seed) => {
  let n = 0;
  return () => hash(++n, 7, 13, seed);
};

/** Height from 0 to 1 (a little below 0 is under water) at (u, v) in −1..1. */
const SHAPES = {
  island(u, v, n, seed) {
    // the coast is a wobbling circle: a flat beach, then land that rises to the middle
    const r = Math.hypot(u, v) * (1 + 0.22 * noise(u * 2 + 5, v * 2, 3, seed));
    return smooth(0.86, 0.55, r) * 0.24 + smooth(0.66, 0.05, r) * (0.5 + 0.45 * n(1.6)) - smooth(0.7, 1, r) * 0.3 - 0.04;
  },
  hills: (u, v, n) => 0.42 + 0.75 * n(1.4),
  mountain(u, v, n) {
    const r = Math.hypot(u, v);
    return smooth(1, 0, r) * (0.72 + 0.28 * (1 - Math.abs(n(2.2)) * 3)) + 0.1 * n(3) * smooth(1, 0.6, r);
  },
  dunes: (u, v, n) => 0.3 + 0.28 * Math.sin(u * 7 + n(1.2) * 7) + 0.2 * n(0.9),
  valley: (u, v, n) => smooth(0.12, 0.95, Math.abs(u + 0.25 * Math.sin(v * 3))) * (0.75 + 0.5 * n(1.8)) + 0.04 * n(4),
};
/** Which faces get the second and third slot: near the bottom, and steep. */
const LAYERS = { island: [0.075, 0.62], hills: [0.05, 0.7], mountain: [0, 0.78], dunes: [2, 0], valley: [0.03, 0.66] };

export function terrain({ size = [10, 10], height = 1.5, seed = 1, detail = 0.5, shape = "island", segments = 64, step = 0 } = {}) {
  const [w, d] = size;
  const N = segments;
  const oct = 2 + Math.round(detail * 4);
  const at = SHAPES[shape];
  const pos = [];
  for (let j = 0; j <= N; j++)
    for (let i = 0; i <= N; i++) {
      const u = (i / N) * 2 - 1;
      const v = (j / N) * 2 - 1;
      let h = at(u, v, (f) => fractal(u * f, v * f, 1.7, seed, oct), seed);
      if (step > 0) h = Math.round(h / step) * step;
      pos.push((u * w) / 2, h * height, (v * d) / 2);
    }
  const [low, steep] = LAYERS[shape];
  const faces = [];
  const mats = [];
  const uv = [];
  const tri = (a, b, c) => {
    const p = [a, b, c].map((k) => pos.slice(k * 3, k * 3 + 3));
    const e = [0, 1, 2].map((k) => p[1][k] - p[0][k]);
    const f = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const y = (p[0][1] + p[1][1] + p[2][1]) / 3 / height;
    faces.push([a, b, c]);
    mats.push(shape === "dunes" || y < low ? 1 : n[1] / (Math.hypot(...n) || 1) < steep ? 2 : 0);
    for (const q of p) uv.push(q[0] / w + 0.5, 0.5 - q[2] / d);
  };
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      const [b, c, e] = [a + 1, a + N + 1, a + N + 2];
      // alternating diagonals look less like a grid
      if ((i + j) % 2) tri(a, c, b), tri(b, c, e);
      else tri(a, c, e), tri(a, e, b);
    }
  return { mesh: fromPolygons(pos, faces, { mats, uv, smooth: N > 48 && !step }), slots: ["grass", "sand", "rock"] };
}

/** A copy with moved vertices, scaled so that its bounds are `size` and it stands on y = 0. */
function fit(mesh, size) {
  const p = mesh.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], p[i]);
    hi[i % 3] = Math.max(hi[i % 3], p[i]);
  }
  for (let i = 0; i < p.length; i++) {
    const k = i % 3;
    p[i] = ((p[i] - lo[k]) / (hi[k] - lo[k] || 1) - (k === 1 ? 0 : 0.5)) * size[k];
  }
  return mesh;
}
function shaped(kind, fn, { flat = true, slot = 0 } = {}) {
  const m = primitive(kind);
  const p = m.positions;
  for (let i = 0; i < p.length; i += 3) {
    const q = fn(p[i], p[i + 1], p[i + 2]);
    p[i] = q[0];
    p[i + 1] = q[1];
    p[i + 2] = q[2];
  }
  m.faceSmooth.fill(flat ? 0 : 1);
  m.faceMat.fill(slot);
  return m;
}

export function rock({ size = [1, 0.7, 0.9], seed = 1, detail = 0.4 } = {}) {
  const mesh = shaped({ kind: "icosphere", radius: 1, subdivisions: 1 + Math.round(detail * 3) }, (x, y, z) => {
    // a few flat cuts make it look broken instead of swollen
    let r = 1 + 0.45 * fractal(x * 1.3, y * 1.3, z * 1.3, seed, 3);
    for (let k = 0; k < 6; k++) {
      const a = hash(k, 1, 0, seed) * 6.283;
      const h = hash(k, 2, 0, seed) * 1.6 - 0.5;
      const l = Math.hypot(1, h);
      const dot = (Math.cos(a) * x + h * y + Math.sin(a) * z) / l;
      if (dot > 0.05) r = Math.min(r, (0.72 + 0.2 * hash(k, 3, 0, seed)) / dot);
    }
    return [x * r, y * r, z * r];
  });
  return { mesh: fit(mesh, size), slots: ["rock"] };
}

const blob = (at, r, seed, { squash = 0.85, sub = 2, slot = 1, rough = 0.35 } = {}) =>
  shaped({ kind: "icosphere", radius: 1, subdivisions: sub }, (x, y, z) => {
    const k = r * (1 + rough * fractal(x * 1.6 + at[0], y * 1.6 + at[1], z * 1.6 + at[2], seed, 2));
    return [at[0] + x * k, at[1] + y * k * squash, at[2] + z * k];
  }, { slot });
const trunk = (h, r0, r1, bend, slot = 0, sides = 7) =>
  shaped({ kind: "cone", radius1: r0, radius2: r1, depth: h, vertices: sides, segments: 5 }, (x, y, z) => {
    const t = y / h + 0.5;
    return [x + bend[0] * t * t, y + h / 2, z + bend[1] * t * t];
  }, { slot });

export function tree({ height = 3, seed = 1, style = "round", detail = 0.4 } = {}) {
  const r = dice(seed);
  const h = height;
  const parts = [];
  const bend = [(r() - 0.5) * h * 0.12, (r() - 0.5) * h * 0.12];
  if (style === "pine") {
    parts.push(trunk(h * 0.3, h * 0.045, h * 0.035, [0, 0]));
    const n = 3 + Math.round(detail * 3);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const rad = h * 0.24 * (1 - t * 0.72);
      const turn = r() * 6;
      parts.push(shaped({ kind: "cone", radius1: rad, radius2: 0, depth: h * (0.42 - 0.12 * t), vertices: 9 }, (x, y, z) => {
        const k = y < 0 ? 1 + 0.16 * noise(x * 4 / h, turn, z * 4 / h, seed) : 1;
        return [x * k * Math.cos(turn) - z * k * Math.sin(turn), y + h * (0.36 + t * 0.52), x * k * Math.sin(turn) + z * k * Math.cos(turn)];
      }, { slot: 1 }));
    }
  } else if (style === "palm") {
    const lean = [h * (0.12 + 0.14 * r()), (r() - 0.5) * h * 0.12];
    parts.push(trunk(h * 0.86, h * 0.04, h * 0.024, lean, 0, 8));
    const n = 7 + Math.round(detail * 4);
    const L = h * 0.42;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + r() * 0.4;
      const up = 0.25 + r() * 0.35;
      // a leaf: a strip that rises and hangs down, folded along its middle
      const pos = [];
      const S = 6;
      for (let s = 0; s <= S; s++) {
        const t = s / S;
        const w = L * 0.13 * Math.sin(Math.PI * Math.min(1, 0.12 + t * 0.88));
        const out = L * t;
        const y = L * (up * Math.sin(t * 2.2) - 0.75 * t * t);
        for (const side of [-1, 0, 1]) {
          const x = out;
          const z = side * w;
          pos.push(lean[0] + x * Math.cos(a) - z * Math.sin(a), h * 0.86 + y - Math.abs(side) * w * 0.45, lean[1] + x * Math.sin(a) + z * Math.cos(a));
        }
      }
      const faces = [];
      for (let s = 0; s < S; s++) for (const k of [0, 1]) {
        const p = s * 3 + k;
        // both sides, so that leaves are seen from below
        faces.push([p, p + 1, p + 4, p + 3], [p + 3, p + 4, p + 1, p]);
      }
      const back = pos.length / 3;
      parts.push(fromPolygons([...pos, ...pos], faces.map((f, k) => (k % 2 ? f.map((v) => v + back) : f)), { mats: new Array(faces.length).fill(1) }));
    }
  } else {
    parts.push(trunk(h * 0.55, h * 0.05, h * 0.028, bend));
    const crown = style === "round";
    const n = crown ? 3 + Math.round(detail * 4) : 5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + r();
      const d = crown ? h * (i ? 0.16 : 0) : 0;
      if (crown) parts.push(blob([bend[0] + Math.cos(a) * d, h * (i ? 0.58 + r() * 0.16 : 0.74), bend[1] + Math.sin(a) * d], h * (i ? 0.17 + r() * 0.05 : 0.25), seed + i));
      else {
        // bare branches
        const y0 = h * (0.34 + 0.075 * i);
        const len = h * (0.42 - i * 0.03);
        const tilt = 0.5 + r() * 0.4;
        parts.push(shaped({ kind: "cone", radius1: h * 0.018, radius2: h * 0.004, depth: len, vertices: 5 }, (x, y, z) => {
          const t = y + len / 2;
          const o = t * Math.sin(tilt) + x * Math.cos(tilt);
          return [Math.cos(a) * o - Math.sin(a) * z, y0 + t * Math.cos(tilt) - x * Math.sin(tilt), Math.sin(a) * o + Math.cos(a) * z];
        }));
      }
    }
  }
  return { mesh: concatMeshes(parts), slots: style === "bare" ? ["bark"] : ["bark", "leaves"] };
}

export function bush({ size = 0.8, seed = 1 } = {}) {
  const r = dice(seed);
  const parts = Array.from({ length: 4 }, (_, i) => blob([(r() - 0.5) * 0.9, 0.35 + r() * 0.25, (r() - 0.5) * 0.9], 0.45 + r() * 0.2, seed + i, { slot: 0 }));
  return { mesh: fit(concatMeshes(parts), [size, size * 0.75, size]), slots: ["leaves"] };
}

export function cloud({ size = 2, seed = 1 } = {}) {
  const r = dice(seed);
  const n = 6;
  const parts = Array.from({ length: n }, (_, i) => {
    const t = (i / (n - 1)) * 2 - 1;
    return blob([t * 1.5, (1 - t * t) * 0.35, (r() - 0.5) * 0.6], 0.42 + (1 - t * t) * 0.35 + r() * 0.12, seed + i, { slot: 0, squash: 0.75, rough: 0.2 });
  });
  for (const p of parts) p.faceSmooth.fill(1);
  return { mesh: fit(concatMeshes(parts), [size, size * 0.42, size * 0.5]), slots: ["cloud"] };
}

const SEED = { def: 1, min: 0, max: 1e6, int: true };
const DETAIL = { def: 0.4, min: 0, max: 1 };
/** Object types of the generators; sizes in meters. */
export const GENERATORS = Object.freeze({
  terrain: { make: terrain, params: { size: { def: [10, 10], min: 0.1, max: 10000, list: 2 }, height: { def: 1.5, min: 0, max: 5000 }, shape: { def: "island", of: Object.keys(SHAPES) }, seed: SEED, detail: { ...DETAIL, def: 0.5 }, segments: { def: 64, min: 4, max: 256, int: true }, step: { def: 0, min: 0, max: 0.5 } } },
  rock: { make: rock, params: { size: { def: [1, 0.7, 0.9], min: 0.001, max: 1000, list: 3 }, seed: SEED, detail: DETAIL } },
  tree: { make: tree, params: { height: { def: 3, min: 0.01, max: 200 }, style: { def: "round", of: ["round", "pine", "palm", "bare"] }, seed: SEED, detail: DETAIL } },
  bush: { make: bush, params: { size: { def: 0.8, min: 0.01, max: 100 }, seed: SEED } },
  cloud: { make: cloud, params: { size: { def: 2, min: 0.01, max: 1000 }, seed: SEED } },
});
/** The starter material of a slot when nothing else is asked for (ids of material/presets.js, or a color). */
export const SLOT_MATERIALS = Object.freeze({ grass: "grass", sand: "sand", rock: "#7d7a74", bark: "bark", leaves: "#4f8a3a", cloud: "#ffffff" });

// Shapes of the Aurora Isle template (aurora-isle.js): the island's height field and its low-poly parts, built with the mesh
// kernel. Pure and deterministic: the same numbers give the same meshes on every device. Lengths in meters, +Y up.
//
//   height(x, z) → meters        coast(angle) → radius of the shore        toPath(x, z) → distance to the nearest path
//   terrain() → mesh data with a vertex color "Path" (red: cobblestones)
//   pine(seed), roundTree(seed), palm(seed), cottage(w, h, d, { chimney }), boat(length, width, height, sail) → Mesh
//   P(kind, params, { p, r, s }, slot), box, poly, lump, join, tf, mat, shade → small helpers around the kernel
import { fromPolygons, concatMeshes, withPositions } from "../../engine/world/mesh/mesh.js";
import { toMeshData } from "../../engine/world/mesh/ofwm.js";
import { primitive } from "../../engine/world/mesh/prims.js";

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mixn = (a, b, k) => a + (b - a) * k;

const hash = (x, y) => {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const vnoise = (x, y) => {
  const i = Math.floor(x),
    j = Math.floor(y),
    u = x - i,
    v = y - j,
    a = u * u * (3 - 2 * u),
    b = v * v * (3 - 2 * v);
  return mixn(mixn(hash(i, j), hash(i + 1, j), a), mixn(hash(i, j + 1), hash(i + 1, j + 1), a), b);
};
export const fbm2 = (x, y, o = 5) => {
  let s = 0,
    k = 0.5,
    f = 1;
  for (let i = 0; i < o; i++) {
    s += k * vnoise(x * f + i * 17.3, y * f - i * 9.1);
    k *= 0.5;
    f *= 2.03;
  }
  return s;
};
const ridge = (x, y, o = 5) => {
  let s = 0,
    k = 0.5,
    f = 1;
  for (let i = 0; i < o; i++) {
    const n = 1 - Math.abs(2 * vnoise(x * f + i * 11.7, y * f + i * 5.3) - 1);
    s += k * n * n;
    k *= 0.5;
    f *= 2.1;
  }
  return s;
};

// flat places where something stands: x, z, inner radius, outer radius, height
export const LH = [5, -2.1];
export const MILL = [-4.3, 2.4];
export const VILLAGE = [0.7, 1.5];
const PADS = [
  [...LH, 0.75, 1.9, 1.75],
  [...MILL, 0.65, 1.9, 1.5],
  [...VILLAGE, 1.7, 3.0, 0.82],
];
export const coast = (a) => 6.5 + 0.95 * Math.sin(2 * a + 0.5) + 0.55 * Math.sin(3 * a + 2.1) + 0.3 * Math.sin(5 * a + 1);
export function height(x, z) {
  const r = Math.hypot(x, z),
    a = Math.atan2(z, x);
  const d = coast(a) + (fbm2(x * 0.9 + 5, z * 0.9, 4) - 0.5) * 1.1 - r; // meters to the coast
  let h = d > 0 ? 0.55 * smooth(0, 1.9, d) + 0.1 * Math.min(d, 1) + 0.128 * Math.max(0, d - 1.2) : Math.max(-2.7, d * 0.34 - 0.1 * d * d);
  h += (fbm2(x * 1.1, z * 1.1) - 0.5) * 0.5 * smooth(0.6, 2.4, d);
  const mx = x + 2.0,
    mz = z + 2.9,
    md = Math.hypot(mx * 0.92, mz); // the mountain
  const ma = Math.atan2(mz, mx),
    rib = 0.5 + 0.5 * Math.sin(ma * 5 + 2.2 * fbm2(x * 0.8, z * 0.8, 3) * 3),
    wx = x + (fbm2(x * 0.9, z * 0.9 + 20, 3) - 0.5) * 1.6,
    wz = z + (fbm2(x * 0.9 + 50, z * 0.9, 3) - 0.5) * 1.6;
  const m = Math.pow(clamp(1 - md / (3.7 + 0.7 * rib)), 1.35);
  h += (m * 3.9 + Math.sqrt(m) * m * 5.2 * (ridge(wx * 0.62 + 3, wz * 0.62 + 8, 6) - 0.36)) * smooth(-0.1, 1.2, d);
  for (const [px, pz, ri, ro, ph] of PADS) {
    const k = 1 - smooth(ri, ro, Math.hypot(x - px, z - pz));
    h = mixn(h, ph + (fbm2(x * 3, z * 3, 3) - 0.45) * 0.05, k);
  }
  return h;
}
// paths: polylines on the ground
const PATHS = [
  [
    [2.7, 5.0],
    [2.3, 3.9],
    [1.5, 2.9],
    [0.9, 2.0],
    [0.7, 1.5],
  ],
  [
    [0.7, 1.5],
    [2.0, 0.7],
    [3.2, -0.3],
    [4.0, -1.2],
    [4.7, -1.85],
  ],
  [
    [0.7, 1.5],
    [-0.9, 1.9],
    [-2.3, 2.1],
    [-3.4, 2.5],
    [-4.0, 2.5],
  ],
];
const curve = (pts, n = 14) => {
  const out = [];
  const g = (i) => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i < pts.length - 1; i++)
    for (let k = 0; k < n; k++) {
      const t = k / n,
        [a, b, c, d] = [g(i - 1), g(i), g(i + 1), g(i + 2)];
      out.push(
        [0, 1].map(
          (j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t ** 3),
        ),
      );
    }
  out.push(pts.at(-1));
  return out;
};
const TRAILS = PATHS.map((p) => curve(p)).flat();
export const toPath = (x, z) => {
  let m = 9;
  for (const [a, b] of TRAILS) m = Math.min(m, Math.hypot(x - a, z - b));
  return m;
};

export const tf = (m, { p = [0, 0, 0], r = [0, 0, 0], s = 1 }) => {
  const k = Math.PI / 180,
    S = Array.isArray(s) ? s : [s, s, s],
    [cx, cy, cz] = r.map((v) => Math.cos(v * k)),
    [sx, sy, sz] = r.map((v) => Math.sin(v * k)),
    o = new Float32Array(m.positions.length);
  for (let i = 0; i < o.length; i += 3) {
    let x = m.positions[i] * S[0],
      y = m.positions[i + 1] * S[1],
      z = m.positions[i + 2] * S[2];
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    o.set([x + p[0], y + p[1], z + p[2]], i);
  }
  return withPositions(m, o);
};
export const mat = (m, slot) => ({ ...m, faceMat: new Uint16Array(m.faceStart.length - 1).fill(slot) });
export const shade = (m, on) => ({ ...m, faceSmooth: new Uint8Array(m.faceStart.length - 1).fill(on ? 1 : 0) });
export const P = (kind, o = {}, t = {}, slot = 0) => mat(tf(primitive({ kind, ...o }), t), slot);
export const box = (size, p, slot = 0, r) => P("box", { size }, { p, r }, slot);
export const join = (...l) => concatMeshes(l.flat());
export const poly = (pos, faces, slot = 0) => mat(fromPolygons(new Float32Array(pos.flat()), faces), slot);
export const lump = (radius, sub, amount, seed, s = [1, 1, 1]) => {
  const m = primitive({ kind: "icosphere", radius, subdivisions: sub }),
    o = m.positions.slice();
  for (let i = 0; i < o.length; i += 3) {
    const k = 1 + (fbm2((o[i] * 2.3) / radius + seed, (o[i + 1] * 2.3) / radius + (o[i + 2] * 1.7) / radius, 3) - 0.45) * amount;
    for (let j = 0; j < 3; j++) o[i + j] *= k * s[j];
  }
  return withPositions(m, o);
};

export function terrain() {
  const n = 196,
    size = 27,
    pos = [],
    faces = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = (i / n - 0.5) * size,
        z = (j / n - 0.5) * size;
      pos.push([x, height(x, z), z]);
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      faces.push([a, a + n + 1, a + n + 2, a + 1]);
    }
  const m = shade(fromPolygons(new Float32Array(pos.flat()), faces), true);
  const d = toMeshData(m);
  const data = new Uint8Array(d.corners.length * 4);
  const mask = pos.map(([x, , z]) => 1 - smooth(0.1, 0.3, toPath(x, z) + (fbm2(x * 5, z * 5, 2) - 0.4) * 0.16));
  for (let c = 0; c < d.corners.length; c++) data.set([Math.round(mask[d.corners[c]] * 255), 0, 0, 255], c * 4);
  d.colors = [{ name: "Path", data }];
  return d;
}
export const pine = (seed) => {
  const l = [P("cylinder", { radius: 0.045, depth: 0.3, vertices: 7 }, { p: [0, 0.12, 0] }, 0)];
  const n = 4;
  for (let i = 0; i < n; i++) {
    const k = i / (n - 1),
      c = primitive({ kind: "cone", radius1: mixn(0.33, 0.13, k), depth: mixn(0.42, 0.36, k), vertices: 11, cap: "ngon" }),
      o = c.positions.slice();
    for (let v = 0; v < o.length; v += 3)
      if (o[v + 1] < 0) {
        const a = Math.atan2(o[v + 2], o[v]),
          w = 1 + 0.16 * Math.sin(a * 5 + seed + i);
        o[v] *= w;
        o[v + 2] *= w;
        o[v + 1] -= 0.045 * Math.cos(a * 5 + seed + i);
      }
    l.push(mat(tf(withPositions(c, o), { p: [0.012 * Math.sin(seed + i), 0.36 + i * 0.205, 0], r: [0, i * 33, 0] }), 1));
  }
  return shade(join(l), false);
};
export const roundTree = (seed) =>
  shade(
    join(
      P("cylinder", { radius: 0.04, depth: 0.5, vertices: 7 }, { p: [0, 0.24, 0] }, 0),
      mat(tf(lump(0.3, 2, 0.5, seed), { p: [0, 0.66, 0] }), 1),
      mat(tf(lump(0.2, 2, 0.5, seed + 4), { p: [0.2, 0.52, 0.05] }), 1),
      mat(tf(lump(0.19, 2, 0.5, seed + 7), { p: [-0.17, 0.55, -0.1] }), 1),
    ),
    false,
  );
export function palm(seed) {
  const l = [];
  const at = (t) => [0.34 * t * t, 1.15 * t, 0.05 * Math.sin(t * 3 + seed)];
  for (let i = 0; i < 9; i++) {
    const a = at(i / 9);
    l.push(P("cylinder", { radius: 0.052 - i * 0.0026, depth: 0.15, vertices: 8 }, { p: [a[0] + 0.01, a[1] + 0.06, a[2]], r: [0, 0, -i * 3.6] }, 0));
  }
  const top = at(1);
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2 + seed,
      pos = [],
      f = [],
      len = 0.62 + 0.1 * Math.sin(k * 2.7 + seed),
      N = 7;
    for (let i = 0; i <= N; i++) {
      const t = i / N,
        u = t * len,
        y = 0.17 * Math.sin(t * 2.2) - 0.42 * t * t,
        w = 0.085 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.12));
      for (const s of [-1, 0, 1])
        pos.push([top[0] + Math.cos(a) * u - Math.sin(a) * w * s, top[1] + 0.09 + y - (s ? 0.035 : 0), top[2] + Math.sin(a) * u + Math.cos(a) * w * s]);
    }
    for (let i = 0; i < N; i++) for (const s of [0, 1]) f.push([i * 3 + s, i * 3 + s + 1, i * 3 + s + 4, i * 3 + s + 3]);
    l.push(poly(pos, f, 1));
  }
  for (const [x, z] of [
    [0.06, 0.04],
    [-0.05, 0.05],
    [0, -0.07],
  ])
    l.push(P("icosphere", { radius: 0.045, subdivisions: 1 }, { p: [top[0] + x, top[1] + 0.03, top[2] + z] }, 0));
  return shade(join(l), false);
}
/** A cottage, its door toward +Z. Slots: wall, roof, wood, glowing window, stone. */
export function cottage(w, h, d, { chimney = 1, wing = false } = {}) {
  const e = 0.09,
    rh = w * 0.52,
    l = [box([w, h, d], [0, h / 2, 0], 0), box([w + 0.07, 0.1, d + 0.07], [0, 0.02, 0], 4)];
  const gable = (z) =>
    poly(
      [
        [-w / 2, h, z],
        [w / 2, h, z],
        [0, h + rh, z],
      ],
      [z > 0 ? [0, 1, 2] : [2, 1, 0]],
      0,
    );
  l.push(gable(d / 2), gable(-d / 2));
  const t = 0.055,
    sl = Math.hypot(w / 2, rh),
    ang = (Math.atan2(rh, w / 2) * 180) / Math.PI;
  for (const s of [-1, 1])
    l.push(P("box", { size: [sl + e, t, d + 2 * e] }, { p: [s * (w / 4 + e * 0.26), h + rh / 2 - e * 0.22 + t * 0.45, 0], r: [0, 0, -s * ang] }, 1));
  l.push(P("box", { size: [0.07, 0.05, d + 2 * e + 0.02] }, { p: [0, h + rh + 0.05, 0] }, 2));
  const win = (x, y, z, ry) => {
    const q = [0.17, 0.19, 0.02];
    const g = [
      box(q, [0, 0, 0], 3),
      box([0.21, 0.028, 0.035], [0, 0.105, 0.002], 2),
      box([0.23, 0.034, 0.05], [0, -0.11, 0.006], 2),
      box([0.028, 0.21, 0.035], [-0.098, 0, 0.002], 2),
      box([0.028, 0.21, 0.035], [0.098, 0, 0.002], 2),
      box([0.014, 0.19, 0.03], [0, 0, 0.002], 2),
      box([0.17, 0.014, 0.03], [0, 0, 0.002], 2),
    ];
    l.push(...g.map((m) => tf(m, { p: [x, y, z], r: [0, ry, 0] })));
  };
  l.push(
    box([0.2, 0.36, 0.03], [-w * 0.16, 0.22, d / 2 + 0.006], 2),
    box([0.27, 0.035, 0.12], [-w * 0.16, 0.42, d / 2 + 0.05], 1),
    box([0.26, 0.05, 0.14], [-w * 0.16, 0.05, d / 2 + 0.07], 4),
  );
  win(w * 0.24, h * 0.56, d / 2 + 0.008, 0);
  win(0, h + rh * 0.3, d / 2 + 0.008, 0);
  for (const s of [-1, 1]) for (const z of d > 0.95 ? [-0.24, 0.24] : [0]) win(s * (w / 2 + 0.008), h * 0.56, z * d, s * 90);
  win(0, h * 0.56, -d / 2 - 0.008, 180);
  if (chimney) l.push(box([0.14, 0.42, 0.14], [w * 0.24, h + rh * 0.72, -d * 0.2], 4), box([0.18, 0.045, 0.18], [w * 0.24, h + rh * 0.72 + 0.22, -d * 0.2], 4));
  if (wing)
    l.push(
      box([0.5, h * 0.7, d * 0.6], [w / 2 + 0.24, h * 0.35, 0], 0),
      P("box", { size: [0.62, 0.05, d * 0.74] }, { p: [w / 2 + 0.26, h * 0.74, 0], r: [0, 0, -14] }, 1),
    );
  return shade(join(l), false);
}
export function boat(L, W, H, sail) {
  const N = 14,
    M = 8,
    pos = [],
    f = [];
  const ring = (t, k) => {
    const u = t * 2 - 1,
      w = W * Math.pow(1 - Math.pow(Math.abs(u), 2.6), 0.62) * k,
      y0 = H * (0.05 + 0.42 * Math.pow(Math.abs(u), 3)),
      top = H * (1 + 0.42 * u * u);
    const o = [];
    for (let j = 0; j <= M; j++) {
      const a = (j / M) * Math.PI;
      o.push([Math.max(0.004, w / 2) * Math.cos(a), top - (top - y0) * Math.pow(Math.sin(a), 0.75) * (k < 1 ? 0.8 : 1), (u * L) / 2]);
    }
    return o;
  };
  for (const k of [1, 0.86]) for (let i = 0; i <= N; i++) pos.push(...ring(i / N, k));
  const at = (k, i, j) => k * (N + 1) * (M + 1) + i * (M + 1) + j;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < M; j++) {
      f.push([at(0, i, j), at(0, i, j + 1), at(0, i + 1, j + 1), at(0, i + 1, j)]);
      f.push([at(1, i, j), at(1, i + 1, j), at(1, i + 1, j + 1), at(1, i, j + 1)]);
    }
  for (let i = 0; i < N; i++) {
    f.push([at(0, i, 0), at(0, i + 1, 0), at(1, i + 1, 0), at(1, i, 0)]);
    f.push([at(0, i, M), at(1, i, M), at(1, i + 1, M), at(0, i + 1, M)]);
  }
  const l = [shade(poly(pos, f, 0), true)];
  for (const z of sail ? [-0.3] : [-0.2, 0.18]) l.push(box([W * 0.84, 0.02, 0.09], [0, H * 0.78, z * L], 1));
  if (sail) {
    l.push(
      P("cylinder", { radius: 0.016, depth: 1.5, vertices: 8 }, { p: [0, 0.85, 0.06] }, 1),
      P("cylinder", { radius: 0.012, depth: 0.72, vertices: 8 }, { p: [0, 0.38, -0.3], r: [90, 0, 0] }, 1),
    );
    const cloth = (a, b, c, belly, slot) => {
      const n = 9,
        q = [],
        g = [],
        ix = {};
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= n - i; j++) {
          const u = i / n,
            v = j / n,
            w = 1 - u - v;
          ix[`${i},${j}`] = q.length;
          q.push([0, 1, 2].map((k) => a[k] * w + b[k] * u + c[k] * v + (k === 0 ? belly * 27 * u * v * w * 0.6 + belly * 0.7 * (u * w + v * w) : 0)));
        }
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n - i; j++) {
          g.push([ix[`${i},${j}`], ix[`${i + 1},${j}`], ix[`${i},${j + 1}`]]);
          if (j < n - i - 1) g.push([ix[`${i + 1},${j}`], ix[`${i + 1},${j + 1}`], ix[`${i},${j + 1}`]]);
        }
      return shade(poly(q, g, slot), true);
    };
    l.push(cloth([0, 0.42, 0.02], [0, 0.42, -0.64], [0, 1.55, 0.05], 0.13, 2), cloth([0, 0.36, 0.55], [0, 0.4, 0.1], [0, 1.35, 0.08], 0.11, 3));
  }
  return join(l);
}

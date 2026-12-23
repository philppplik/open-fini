// Fast scalar versions of the noise functions for the CPU algebra (cpu.js). The definitions in nodes/noise.js stay the
// reference: the GPU builds its shaders from them, and tests/world/material/nodes.test.js compares both on the CPU.
// Without these loops a noise costs an array per operation, about ten times the time.
const at = (a, i) => (typeof a === "number" ? a : a[i]);
const fr = Math.fround;

// PCG3D of an integer cell; the three results are left here to avoid an allocation per call
let hx = 0;
let hy = 0;
let hz = 0;
function hash3(a, b, c) {
  let x = (Math.imul(a | 0, 1664525) + 1013904223) | 0;
  let y = (Math.imul(b | 0, 1664525) + 1013904223) | 0;
  let z = (Math.imul(c | 0, 1664525) + 1013904223) | 0;
  x = (x + Math.imul(y, z)) | 0;
  y = (y + Math.imul(z, x)) | 0;
  z = (z + Math.imul(x, y)) | 0;
  x ^= x >>> 16;
  y ^= y >>> 16;
  z ^= z >>> 16;
  x = (x + Math.imul(y, z)) | 0;
  y = (y + Math.imul(z, x)) | 0;
  z = (z + Math.imul(x, y)) | 0;
  hx = (x >>> 8) / 16777216;
  hy = (y >>> 8) / 16777216;
  hz = (z >>> 8) / 16777216;
}
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

const lattice = (corner, scale) => (x, y, z) => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);
  const n000 = corner(ix, iy, iz, fx, fy, fz);
  const n100 = corner(ix + 1, iy, iz, fx - 1, fy, fz);
  const n010 = corner(ix, iy + 1, iz, fx, fy - 1, fz);
  const n110 = corner(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz);
  const n001 = corner(ix, iy, iz + 1, fx, fy, fz - 1);
  const n101 = corner(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1);
  const n011 = corner(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1);
  const n111 = corner(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1);
  const a = n000 + (n100 - n000) * u;
  const b = n010 + (n110 - n010) * u;
  const c = n001 + (n101 - n001) * u;
  const d = n011 + (n111 - n011) * u;
  const e = a + (b - a) * v;
  return (e + (c + (d - c) * v - e) * w) * scale;
};
const perlin = lattice((a, b, c, x, y, z) => {
  hash3(a, b, c);
  return (hx * 2 - 1) * x + (hy * 2 - 1) * y + (hz * 2 - 1) * z;
}, 1.25);
const value = lattice((a, b, c) => {
  hash3(a, b, c);
  return hx;
}, 1);

const scalar = (f) => (p) => {
  const [x, y, z] = p;
  const n = Math.max(x.length || 0, y.length || 0, z.length || 0);
  if (!n) return f(fr(x), fr(y), fr(z));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = f(fr(at(x, i)), fr(at(y, i)), fr(at(z, i)));
  return out;
};

const DIST = {
  euclidean: (x, y, z) => x * x + y * y + z * z,
  manhattan: (x, y, z) => Math.abs(x) + Math.abs(y) + Math.abs(z),
  chebyshev: (x, y, z) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)),
};
const voronoi = (metric) => (p, jitter) => {
  const dist = DIST[metric];
  const root = metric === "euclidean";
  const [X, Y, Z] = p;
  const n = Math.max(X.length || 0, Y.length || 0, Z.length || 0, jitter.length || 0);
  const len = n || 1;
  const out = [0, 1, 2, 3].map(() => new Float32Array(len));
  for (let i = 0; i < len; i++) {
    const px = fr(at(X, i));
    const py = fr(at(Y, i));
    const pz = fr(at(Z, i));
    const j = at(jitter, i);
    const cx = Math.floor(px);
    const cy = Math.floor(py);
    const cz = Math.floor(pz);
    let d1 = 1e3;
    let d2 = 1e3;
    let r = 0;
    let s = 0;
    for (let z = -1; z <= 1; z++)
      for (let y = -1; y <= 1; y++)
        for (let x = -1; x <= 1; x++) {
          hash3(cx + x, cy + y, cz + z);
          const d = dist(x + 0.5 + (hx - 0.5) * j - (px - cx), y + 0.5 + (hy - 0.5) * j - (py - cy), z + 0.5 + (hz - 0.5) * j - (pz - cz));
          if (d < d1) {
            d2 = d1;
            d1 = d;
            r = hy;
            s = hz;
          } else if (d < d2) d2 = d;
        }
    out[0][i] = root ? Math.sqrt(d1) : d1;
    out[1][i] = root ? Math.sqrt(d2) : d2;
    out[2][i] = r;
    out[3][i] = s;
  }
  return n ? out : out.map((c) => c[0]);
};

export const KERNELS = { perlinNoise: scalar(perlin), valueNoise: scalar(value), voronoi_euclidean: voronoi("euclidean"), voronoi_manhattan: voronoi("manhattan"), voronoi_chebyshev: voronoi("chebyshev") };

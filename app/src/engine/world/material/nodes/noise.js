// Noise functions and nodes of the material graph (docs/concepts/world-studio.md §7.2), written against the algebra of
// ../cpu.js. All noises take a 3D position and are deterministic (an integer hash of the cell and the seed).
import { VECTOR } from "./common.js";

const seeded = (O, p, seed) => O.add(p, O.vec(O.mul(seed, 37), O.mul(seed, 17), O.mul(seed, 59)));
const corner = (O, c, x, y, z) => O.add(c, O.vec(x, y, z));
const fade = (O, f) => O.mul(f, f, f, O.add(O.mul(f, O.sub(O.mul(f, 6), 15)), 10));

/** Blends eight corner values with the weights `u`. */
function trilinear(O, value, u) {
  const [x, y, z] = [0, 1, 2].map((k) => O.comp(u, k));
  const edge = (j, k) => O.mix(value(0, j, k), value(1, j, k), x);
  return O.mix(O.mix(edge(0, 0), edge(1, 0), y), O.mix(edge(0, 1), edge(1, 1), y), z);
}

/** Value noise in 0..1. */
export const valueNoise = (O) =>
  O.fn("valueNoise", { p: "vec3" }, "float", (p) => {
    const c = O.floor(p);
    return trilinear(O, (x, y, z) => O.comp(O.hash(corner(O, c, x, y, z)), 0), fade(O, O.sub(p, c)));
  });

/** Gradient (Perlin) noise in about -1..1. */
export const perlinNoise = (O) =>
  O.fn("perlinNoise", { p: "vec3" }, "float", (p) => {
    const c = O.floor(p);
    const f = O.sub(p, c);
    const g = (x, y, z) => O.dot(O.sub(O.mul(O.hash(corner(O, c, x, y, z)), 2), 1), O.sub(f, O.vec(x, y, z)));
    return O.mul(trilinear(O, g, fade(O, f)), 1.25);
  });

/** Simplex noise in about -1..1. */
export const simplexNoise = (O) =>
  O.fn("simplexNoise", { p: "vec3" }, "float", (p) => {
    const c = O.floor(O.add(p, O.mul(O.dot(p, O.vec(1, 1, 1)), 1 / 3)));
    const x0 = O.add(O.sub(p, c), O.mul(O.dot(c, O.vec(1, 1, 1)), 1 / 6));
    const [x, y, z] = [0, 1, 2].map((k) => O.comp(x0, k));
    const xy = O.sub(1, O.lt(x, y)); // 1 where x ≥ y
    const xz = O.sub(1, O.lt(x, z));
    const yz = O.sub(1, O.lt(y, z));
    const rank = [O.add(xy, xz), O.add(O.sub(1, xy), yz), O.add(O.sub(1, xz), O.sub(1, yz))];
    const i1 = O.vec(...rank.map((r) => O.lt(1.5, r)));
    const i2 = O.vec(...rank.map((r) => O.lt(0.5, r)));
    const part = (o, d) => {
      const t = O.max(O.sub(0.6, O.dot(d, d)), 0);
      const g = O.sub(O.mul(O.hash(O.add(c, o)), 2), 1);
      return O.mul(t, t, t, t, O.dot(g, d));
    };
    const zero = O.vec(0, 0, 0);
    const one = O.vec(1, 1, 1);
    const d = (o, k) => O.add(O.sub(x0, o), k / 6);
    return O.mul(O.add(part(zero, x0), part(i1, d(i1, 1)), part(i2, d(i2, 2)), part(one, d(one, 3))), 30);
  });

const BASIS = {
  perlin: (O, p) => perlinNoise(O)(p),
  simplex: (O, p) => simplexNoise(O)(p),
  value: (O, p) => O.sub(O.mul(valueNoise(O)(p), 2), 1),
};

/**
 * Octaves of a noise: "soft" (fBm), "ridged" or "billow" (turbulence); 0..1. One shader function with a real loop: an
 * unrolled one takes seconds to compile, and the number of octaves would be part of the shader.
 */
export function fractal(O, p, { basis = "perlin", style = "soft", octaves = 4, gain = 0.5, lacunarity = 2 } = {}) {
  const f = BASIS[basis] || BASIS.perlin;
  return O.fn(`fractal_${basis}_${style}`, { p: "vec3", octaves: "float", gain: "float", lacunarity: "float" }, "float", (p0, count, g, l) => {
    const [sum, total] = O.loop(count, [0, 0, 1, p0], (k, sum, total, amp, q) => {
      let n = f(O, q);
      if (style === "billow") n = O.abs(n);
      if (style === "ridged") n = O.sub(1, O.abs(n));
      // the octaves are moved against each other so that their lattices do not line up
      return [O.add(sum, O.mul(n, amp)), O.add(total, amp), O.mul(amp, g), O.add(O.mul(q, l), O.vec(19.19, 7.73, 3.37))];
    });
    const v = O.div(sum, total);
    if (style === "ridged") return O.sat(O.mul(v, v));
    return style === "billow" ? O.sat(O.mul(v, 1.6)) : O.sat(O.add(0.5, O.mul(v, 0.5)));
  })(p, octaves, gain, lacunarity);
}

/** Moves a position by noise. */
export function distort(O, p, amount, scale = 1) {
  const n = perlinNoise(O);
  const q = O.mul(p, scale);
  return O.add(p, O.mul(O.vec(n(q), n(O.add(q, O.vec(31.7, 11.3, 5.9))), n(O.add(q, O.vec(7.1, 43.9, 23.3)))), amount));
}

/** Cells: nearest and second nearest random points → { d1, d2, id: vec3 of the nearest cell's random values }. */
function cells(O, p, jitter, metric) {
  const c = O.floor(p);
  const f = O.sub(p, c);
  const [d1, d2, id] = O.loop(27, [1e3, 1e3, O.vec(0, 0, 0)], (k, d1, d2, id) => {
    const o = O.sub(O.floor(O.vec(O.mod(k, 3), O.mod(O.div(k, 3), 3), O.div(k, 9))), 1);
    const h = O.hash(O.add(c, o));
    const v = O.sub(O.add(o, O.mix(O.vec(0.5, 0.5, 0.5), h, jitter)), f);
    const a = O.abs(v);
    const d = metric === "manhattan" ? O.add(O.comp(a, 0), O.comp(a, 1), O.comp(a, 2)) : metric === "chebyshev" ? O.max(O.comp(a, 0), O.comp(a, 1), O.comp(a, 2)) : O.dot(v, v);
    return [O.min(d, d1), O.min(O.max(d, d1), d2), O.select(O.lt(d, d1), h, id)];
  });
  if (metric === "euclidean") return [O.sqrt(d1), O.sqrt(d2), id];
  return [d1, d2, id];
}
/** vec4: nearest distance, second distance, and one random value per cell twice (packed for one shader function). */
const voronoi = (O, metric) =>
  O.fn(`voronoi_${metric}`, { p: "vec3", jitter: "float" }, "vec4", (p, jitter) => {
    const [d1, d2, id] = cells(O, p, jitter, metric);
    return O.vec(d1, d2, O.comp(id, 1), O.comp(id, 2));
  });

export const NOISE = {
  "noise.fbm": {
    group: "noise",
    inputs: {
      vector: VECTOR("object"),
      scale: { type: "float", def: 5, min: 0, max: 1000, soft: 30 },
      octaves: { type: "int", fixed: true, def: 4, min: 1, max: 10 },
      gain: { type: "float", def: 0.5, min: 0, max: 1 },
      lacunarity: { type: "float", def: 2, min: 1, max: 6 },
      warp: { type: "float", flag: true, def: 0, min: 0, max: 10, soft: 3 },
      seed: { type: "float", def: 0, min: 0, max: 1000, step: 1 },
      basis: { type: "enum", static: true, def: "perlin", of: ["perlin", "simplex", "value"] },
      style: { type: "enum", static: true, def: "soft", of: ["soft", "ridged", "billow"] },
    },
    outputs: { value: "float", color: "color" },
    run(O, i) {
      const o = { basis: i("basis"), style: i("style"), octaves: i("octaves"), gain: i("gain"), lacunarity: i("lacunarity") };
      let p = seeded(O, O.mul(i("vector"), i("scale")), i("seed"));
      if (i.used("warp")) p = distort(O, p, i("warp"));
      const value = fractal(O, p, o);
      return { value, color: () => O.vec(value, fractal(O, O.add(p, O.vec(41.3, 17.9, 71.7)), o), fractal(O, O.add(p, O.vec(11.1, 83.5, 29.3)), o)) };
    },
  },
  "noise.voronoi": {
    group: "noise",
    inputs: {
      vector: VECTOR("object"),
      scale: { type: "float", def: 5, min: 0, max: 1000, soft: 30 },
      jitter: { type: "float", def: 1, min: 0, max: 1 },
      seed: { type: "float", def: 0, min: 0, max: 1000, step: 1 },
      metric: { type: "enum", static: true, def: "euclidean", of: ["euclidean", "manhattan", "chebyshev"] },
    },
    outputs: { distance: "float", edge: "float", value: "float", color: "color" },
    run(O, i) {
      const v = voronoi(O, i("metric"))(seeded(O, O.mul(i("vector"), i("scale")), i("seed")), i("jitter"));
      const [d1, d2, r, s] = [0, 1, 2, 3].map((k) => O.comp(v, k));
      return { distance: d1, edge: O.sub(d2, d1), value: r, color: O.vec(r, s, O.fract(O.mul(O.add(r, s), 7.31))) };
    },
  },
  "noise.white": {
    group: "noise",
    inputs: { vector: VECTOR("object"), scale: { type: "float", def: 200, min: 0, max: 10000, soft: 1000 }, seed: { type: "float", def: 0, min: 0, max: 1000, step: 1 } },
    outputs: { value: "float", color: "color" },
    run(O, i) {
      const h = O.hash(O.floor(seeded(O, O.mul(i("vector"), i("scale")), i("seed"))));
      return { value: O.comp(h, 0), color: h };
    },
  },
};

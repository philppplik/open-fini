// Parametric primitives (concept 3.2). `primitive({ kind, …params })` builds a welded, outward-oriented mesh with
// one UV set ("UVMap"). Output depends only on the parameters (no randomness, no clock), so a node's `prim` can stay
// parametric and be regenerated anywhere. Units are meters, +Y is up, the front is +Z. Counts are clamped to safe
// ranges. The parameters, their defaults and ranges are the table ../prim-params.js; unknown ones are ignored here and
// reported by validate.js.

import { MeshError } from "./mesh.js";
import { PRIM_KINDS, normalizePrim } from "../prim-params.js";
import { Writer, boxAxis, extrudeOutlines, latticeBox, orientOutward, revolve, sweep } from "./build.js";

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

export const primitiveKinds = PRIM_KINDS;

/** Builds the mesh of a primitive. `prim` is { kind, …params } as stored on a mesh node. */
export function primitive(prim) {
  const kind = prim?.kind;
  const gen = Object.hasOwn(GEN, kind) ? GEN[kind] : null;
  if (!gen) throw new MeshError(`Unknown primitive "${kind}"`);
  return gen(normalizePrim(prim)); // complete and in range, so the generators read their parameters as they are
}

function box(p) {
  const { size, segments: segs } = p;
  const half = size.map((s) => s / 2);
  const r = clamp(p.radius, 0, Math.min(...half) * 0.999);
  const band = r > 0 ? Math.max(1, Math.round(p.radiusSegments / 2)) : 0;
  const w = new Writer();
  latticeBox(w, boxAxis(size[0], segs[0], r, band), boxAxis(size[1], segs[1], r, band), boxAxis(size[2], segs[2], r, band), { radius: r, half, smooth: r > 0 });
  return w.toMesh();
}

function roundedBox(p) {
  return box({ size: p.size, segments: [1, 1, 1], radius: p.radius, radiusSegments: p.segments * 2 });
}

function sphere(p) {
  const r = p.radius;
  const rings = p.rings;
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const phi = -Math.PI / 2 + (Math.PI * i) / rings;
    prof.push([i === 0 || i === rings ? 0 : r * Math.cos(phi), r * Math.sin(phi)]);
  }
  return revolve(new Writer(), prof, { segments: p.segments }).toMesh();
}

function icosphere(p) {
  const r = p.radius;
  const sub = p.subdivisions;
  const t = (1 + Math.sqrt(5)) / 2;
  let verts = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  verts = verts.map(unit);
  for (let s = 0; s < sub; s++) {
    const mid = new Map();
    const midpoint = (a, b) => {
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      let i = mid.get(k);
      if (i === undefined) {
        i = verts.length;
        verts.push(unit([(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2, (verts[a][2] + verts[b][2]) / 2]));
        mid.set(k, i);
      }
      return i;
    };
    const next = [];
    for (const [a, b, c] of faces) {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  const w = new Writer();
  for (const v of verts) w.vertex(v[0] * r, v[1] * r, v[2] * r);
  const sph = (v) => [0.5 + Math.atan2(v[0], v[2]) / (2 * Math.PI), 0.5 + Math.asin(Math.max(-1, Math.min(1, v[1]))) / Math.PI];
  for (const f of faces) {
    const uv = f.map((i) => sph(verts[i]));
    const us = uv.map((x) => x[0]);
    if (Math.max(...us) - Math.min(...us) > 0.5) for (const x of uv) if (x[0] < 0.5) x[0] += 1;
    // poles: use the average u of the other corners
    f.forEach((i, k) => {
      if (Math.abs(verts[i][1]) > 0.9999) {
        const o = uv.filter((_, j) => j !== k);
        uv[k][0] = (o[0][0] + o[1][0]) / 2;
      }
    });
    w.face(f, uv.flat(), 1);
  }
  return orientOutward(w.toMesh());
}

function unit(v) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cylinderLike(r1, r2, depth, vertices, segments, cap) {
  const h = depth / 2;
  const prof = [];
  const fan = cap === "fan";
  if (fan && r1 > 0) prof.push([0, -h]);
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const r = r1 + (r2 - r1) * t;
    prof.push([i === segments && r2 <= 1e-9 ? 0 : i === 0 && r1 <= 1e-9 ? 0 : r, -h + depth * t]);
  }
  if (fan && r2 > 0) prof.push([0, h]);
  const capMode = cap === "none" ? "none" : "ngon";
  const w = revolve(new Writer(), prof, { segments: vertices, capStart: capMode, capEnd: capMode, smooth: false });
  return w.toMesh();
}

function cylinder(p) {
  const r = p.radius;
  return cylinderLike(r, r, p.depth, p.vertices, p.segments, p.cap);
}

function cone(p) {
  const r1 = p.radius1;
  const r2 = p.radius2;
  if (r1 <= 1e-9 && r2 <= 1e-9) throw new MeshError("cone: one radius must be above zero");
  return cylinderLike(r1, r2, p.depth, p.vertices, p.segments, p.cap);
}

function torus(p) {
  const R = p.major;
  const r = clamp(p.minor, 1e-6, R * 0.999);
  const n = p.minorSegments;
  const prof = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    prof.push([R + r * Math.cos(a), r * Math.sin(a)]);
  }
  return revolve(new Writer(), prof, { segments: p.majorSegments, closed: true }).toMesh();
}

function gridMesh(sx, sz, nx, nz) {
  const w = new Writer();
  for (let i = 0; i <= nx; i++) for (let k = 0; k <= nz; k++) w.vertex(-sx / 2 + (sx * i) / nx, 0, -sz / 2 + (sz * k) / nz);
  const v = (i, k) => i * (nz + 1) + k;
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      const u0 = i / nx;
      const u1 = (i + 1) / nx;
      const t0 = 1 - k / nz;
      const t1 = 1 - (k + 1) / nz;
      w.face([v(i, k), v(i, k + 1), v(i + 1, k + 1), v(i + 1, k)], [u0, t0, u0, t1, u1, t1, u1, t0]);
    }
  }
  return w.toMesh();
}

function plane(p) {
  return gridMesh(p.size[0], p.size[1], 1, 1);
}

function grid(p) {
  return gridMesh(p.size[0], p.size[1], p.x, p.y);
}

function capsule(p) {
  const r = p.radius;
  const L = p.length;
  const rings = p.rings;
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const phi = -Math.PI / 2 + ((Math.PI / 2) * i) / rings;
    prof.push([i === 0 ? 0 : r * Math.cos(phi), -L / 2 + r * Math.sin(phi)]);
  }
  for (let i = L > 1e-9 ? 0 : 1; i <= rings; i++) {
    const phi = ((Math.PI / 2) * i) / rings;
    prof.push([i === rings ? 0 : r * Math.cos(phi), L / 2 + r * Math.sin(phi)]);
  }
  return revolve(new Writer(), prof, { segments: p.segments }).toMesh();
}

function disc(p) {
  const r = p.radius;
  const n = p.vertices;
  const w = new Writer();
  const ring = [];
  const uv = [];
  for (let j = 0; j < n; j++) {
    const t = (2 * Math.PI * j) / n;
    ring.push(w.vertex(r * Math.sin(t), 0, r * Math.cos(t)));
    uv.push(0.5 + 0.5 * Math.sin(t), 0.5 - 0.5 * Math.cos(t));
  }
  if (p.fill === "fan") {
    const c = w.vertex(0, 0, 0);
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      w.face([c, ring[j], ring[k]], [0.5, 0.5, uv[j * 2], uv[j * 2 + 1], uv[k * 2], uv[k * 2 + 1]]);
    }
  } else w.face(ring, uv);
  return w.toMesh();
}

function tube(p) {
  const ro = p.outer;
  const ri = clamp(p.inner, 1e-6, ro * 0.999);
  const h = p.depth / 2;
  const prof = [[ri, -h], [ro, -h], [ro, h], [ri, h]];
  return revolve(new Writer(), prof, { segments: p.vertices, closed: true, smooth: false }).toMesh();
}

function pyramid(p) {
  const n = p.sides;
  const size = p.size;
  const h = p.height;
  const r = n === 4 ? size / Math.SQRT2 : size / 2;
  const a0 = n === 4 ? Math.PI / 4 : 0;
  const w = new Writer();
  const ring = [];
  for (let j = 0; j < n; j++) {
    const t = a0 + (2 * Math.PI * j) / n;
    ring.push(w.vertex(r * Math.sin(t), 0, r * Math.cos(t)));
  }
  const apex = w.vertex(0, h, 0);
  const pos = w.pos;
  const base = ring.slice().reverse();
  w.face(base, base.flatMap((v) => [0.5 + pos[v * 3] / (2 * r), 0.5 + pos[v * 3 + 2] / (2 * r)]));
  for (let j = 0; j < n; j++) w.face([ring[j], ring[(j + 1) % n], apex], [0, 0, 1, 0, 0.5, 1]);
  return w.toMesh();
}

function prism(p) {
  const r = p.radius;
  const h = p.depth / 2;
  return revolve(new Writer(), [[r, -h], [r, h]], { segments: p.sides, smooth: false }).toMesh();
}

function stairs(p) {
  const n = p.steps;
  const W = p.width;
  const H = p.height;
  const D = p.depth;
  const pts = [0, 0, D, 0, D, H];
  for (let i = n; i >= 1; i--) {
    const x = (D * (i - 1)) / n;
    pts.push(x, (H * i) / n);
    if (i > 1) pts.push(x, (H * (i - 1)) / n);
  }
  // the last pushed point is (0, H / n); close back to (0, 0)
  const w = new Writer();
  extrudeOutlines(w, [{ outer: pts }], { depth: W });
  // run along -Z, width along X: (x, y, z) -> (z, y, -x), centered
  const pos = w.pos;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i];
    const z = pos[i + 2];
    pos[i] = z;
    pos[i + 2] = -(x - D / 2);
  }
  return w.toMesh();
}

function star(p) {
  const n = p.points;
  const ro = p.outer;
  const ri = p.inner;
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const t = (Math.PI * i) / n;
    const r = i % 2 ? ri : ro;
    pts.push(-r * Math.sin(t), r * Math.cos(t));
  }
  return extrudeOutlines(new Writer(), [{ outer: pts }], { depth: p.depth }).toMesh();
}

function heart(p) {
  const size = p.size;
  const n = p.segments;
  const k = size / 34;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n;
    const x = 16 * Math.sin(t) ** 3;
    const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push(x * k, (y + 2.5) * k);
  }
  const bevel = clamp(p.bevel, 0, size / 4);
  return extrudeOutlines(new Writer(), [{ outer: pts }], { depth: p.depth, bevel, bevelSegments: bevel > 0 ? 2 : 1, smooth: true }).toMesh();
}

function knot(p) {
  const P = p.p;
  const Q = p.q;
  const R = p.radius;
  const tubeR = clamp(p.tube, 1e-6, R);
  const n = p.segments;
  const sides = p.sides;
  const path = [];
  const s = R / 3;
  for (let i = 0; i < n; i++) {
    const phi = (2 * Math.PI * i) / n;
    const r = Math.cos(Q * phi) + 2;
    path.push(r * Math.cos(P * phi) * s, -Math.sin(Q * phi) * s, r * Math.sin(P * phi) * s);
  }
  const ring = [];
  for (let k = 0; k < sides; k++) {
    const a = (2 * Math.PI * k) / sides;
    ring.push(tubeR * Math.cos(a), tubeR * Math.sin(a));
  }
  return orientOutward(sweep(new Writer(), [ring], path, { closedPath: true }).toMesh());
}

function mascot(p) {
  const size = p.size;
  const seg = p.segments;
  const rings = Math.max(4, seg >> 1);
  // head profile: a slightly flattened sphere with a narrower chin
  const prof = [];
  for (let i = 0; i <= rings; i++) {
    const phi = -Math.PI / 2 + (Math.PI * i) / rings;
    const chin = phi < 0 ? 1 - 0.18 * Math.sin(-phi) ** 2 : 1;
    prof.push([i === 0 || i === rings ? 0 : 0.5 * Math.cos(phi) * chin, 0.47 * Math.sin(phi)]);
  }
  const w = revolve(new Writer(), prof, { segments: seg });
  const pos = w.pos;
  const ears = [unit([-0.62, 0.72, -0.1]), unit([0.62, 0.72, -0.1])];
  const snout = unit([0, -0.15, 1]);
  for (let i = 0; i < pos.length; i += 3) {
    const d = unit([pos[i], pos[i + 1], pos[i + 2]].map((x, k) => (Math.abs(x) < 1e-12 && k === 1 ? 1e-9 : x)));
    let bump = 0;
    for (const e of ears) {
      const c = d[0] * e[0] + d[1] * e[1] + d[2] * e[2];
      bump += 0.22 * Math.exp(-((1 - c) / 0.02));
    }
    const sc = d[0] * snout[0] + d[1] * snout[1] + d[2] * snout[2];
    bump += 0.06 * Math.exp(-((1 - sc) / 0.05));
    const l = 1 + bump;
    pos[i] *= l * size;
    pos[i + 1] *= l * size;
    pos[i + 2] *= l * size * 0.94;
  }
  return w.toMesh();
}

const GEN = {
  box,
  "rounded-box": roundedBox,
  sphere,
  icosphere,
  cylinder,
  cone,
  torus,
  plane,
  grid,
  capsule,
  disc,
  tube,
  pyramid,
  prism,
  stairs,
  star,
  heart,
  knot,
  mascot,
};

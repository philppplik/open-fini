// Generators shared by primitives (prims.js) and shapes (shapes.js): a small polygon writer with per-corner UVs,
// surfaces of revolution, lattice boxes, extruded outlines with bevels and sweeps along 3D paths. All output is
// welded (one vertex per position on the surface) and consistently oriented with normals pointing outward.

import { faceCount, signedVolume } from "./mesh.js";
import { ringArea, triangulatePolygon } from "./triangulate.js";

const TAU = Math.PI * 2;

/** Collects vertices and faces with one UV set ("UVMap"). */
export class Writer {
  constructor() {
    this.pos = [];
    this.fstart = [0];
    this.cv = [];
    this.uv = [];
    this.smooth = [];
    this.mats = [];
    this.sharpEdges = null;
  }
  get vertexCount() {
    return this.pos.length / 3;
  }
  vertex(x, y, z) {
    this.pos.push(x, y, z);
    return this.pos.length / 3 - 1;
  }
  /** Adds a face from vertex indices and flat per-corner uvs. */
  face(vs, uvs, smooth = 0, mat = 0) {
    for (let i = 0; i < vs.length; i++) {
      this.cv.push(vs[i]);
      this.uv.push(uvs ? uvs[i * 2] : 0, uvs ? uvs[i * 2 + 1] : 0);
    }
    this.fstart.push(this.cv.length);
    this.smooth.push(smooth ? 1 : 0);
    this.mats.push(mat);
    return this.fstart.length - 2;
  }
  toMesh() {
    const nc = this.cv.length;
    const nf = this.fstart.length - 1;
    const m = {
      positions: Float32Array.from(this.pos),
      faceStart: Uint32Array.from(this.fstart),
      corners: Uint32Array.from(this.cv),
      faceMat: Uint16Array.from(this.mats),
      faceSmooth: Uint8Array.from(this.smooth),
      crease: new Float32Array(nc),
      seam: new Uint8Array(nc),
      sharp: new Uint8Array(nc),
      attrs: [{ name: "UVMap", kind: "uv", domain: "corner", size: 2, data: Float32Array.from(this.uv) }],
    };
    if (nf !== faceCount(m)) throw new Error("writer face count");
    return m;
  }
}

/** Flips every face when the closed mesh has negative volume (keeps edge flags on their edges). */
export function orientOutward(m) {
  if (signedVolume(m) >= 0) return m;
  return reverseAll(m);
}

export function reverseAll(m) {
  const nc = m.corners.length;
  const corners = new Uint32Array(nc);
  const uvAttrs = m.attrs.map((a) => ({ ...a, data: a.domain === "corner" ? new Float32Array(a.data.length) : a.data.slice() }));
  const crease = new Float32Array(nc);
  const seam = new Uint8Array(nc);
  const sharp = new Uint8Array(nc);
  for (let f = 0; f < faceCount(m); f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    const n = e - s;
    for (let k = 0; k < n; k++) {
      // new corner k takes old corner (n - k) % n: v0, v(n-1), …, v1
      const src = s + ((n - k) % n);
      const dst = s + k;
      corners[dst] = m.corners[src];
      // new edge dst -> dst+1 is old edge (src-1 -> src), stored at src-1
      const ec = s + ((n - k - 1 + n) % n);
      crease[dst] = m.crease[ec];
      seam[dst] = m.seam[ec];
      sharp[dst] = m.sharp[ec];
      m.attrs.forEach((a, i) => {
        if (a.domain !== "corner") return;
        for (let q = 0; q < a.size; q++) uvAttrs[i].data[dst * a.size + q] = (a.kind === "normal" ? -1 : 1) * a.data[src * a.size + q];
      });
    }
  }
  return { ...m, corners, crease, seam, sharp, attrs: uvAttrs };
}

// ------------------------------------------------------------------------------------------------ revolve

/**
 * Surface of revolution around +Y. `profile` is [[r, y], …] from bottom to top (or a closed loop, counter-clockwise
 * in the (r, y) plane). Points with r = 0 at either end become poles. Options:
 * segments, closed (profile loop), angle (degrees, < 360 leaves the surface open), capStart / capEnd ("ngon" |
 * "none") for open ends with r > 0, smooth.
 */
export function revolve(w, profile, { segments = 32, closed = false, angle = 360, capStart = "ngon", capEnd = "ngon", smooth = true, mat = 0, startAngle = 0 } = {}) {
  const full = Math.abs(angle) >= 360 - 1e-9;
  const segs = Math.max(3, segments | 0);
  const cols = full ? segs : segs + 1;
  const n = profile.length;
  const eps = 1e-9;
  const pole = profile.map((p) => Math.abs(p[0]) < eps);
  if (closed && pole.some(Boolean)) throw new Error("revolve: a closed profile cannot touch the axis");
  // profile parameter for v
  const vparam = [0];
  for (let i = 1; i < n + (closed ? 1 : 0); i++) {
    const a = profile[(i - 1) % n];
    const b = profile[i % n];
    vparam.push(vparam[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const vlen = vparam[vparam.length - 1] || 1;
  const base = [];
  const a0 = (startAngle * Math.PI) / 180;
  const da = ((full ? 360 : angle) * Math.PI) / 180 / segs;
  for (let i = 0; i < n; i++) {
    const [r, y] = profile[i];
    if (pole[i]) {
      base.push(w.vertex(0, y, 0));
      continue;
    }
    base.push(w.vertexCount);
    for (let j = 0; j < cols; j++) {
      const t = a0 + j * da;
      w.vertex(r * Math.sin(t), y, r * Math.cos(t));
    }
  }
  const vid = (i, j) => (pole[i] ? base[i] : base[i] + (full ? j % segs : j));
  const rings = closed ? n : n - 1;
  for (let i = 0; i < rings; i++) {
    const i2 = (i + 1) % n;
    const v0 = 1 - vparam[i] / vlen;
    const v1 = 1 - vparam[i + 1] / vlen;
    for (let j = 0; j < segs; j++) {
      const u0 = j / segs;
      const u1 = (j + 1) / segs;
      if (pole[i] && pole[i2]) continue;
      if (pole[i]) w.face([vid(i, j), vid(i2, j + 1), vid(i2, j)], [(u0 + u1) / 2, v0, u1, v1, u0, v1], smooth, mat);
      else if (pole[i2]) w.face([vid(i, j), vid(i, j + 1), vid(i2, j)], [u0, v0, u1, v0, (u0 + u1) / 2, v1], smooth, mat);
      else w.face([vid(i, j), vid(i, j + 1), vid(i2, j + 1), vid(i2, j)], [u0, v0, u1, v0, u1, v1, u0, v1], smooth, mat);
    }
  }
  if (!closed && full) {
    const cap = (i, up) => {
      const r = profile[i][0];
      const vs = [];
      const uvs = [];
      for (let j = 0; j < segs; j++) {
        const jj = up ? j : segs - 1 - j;
        vs.push(vid(i, jj));
        const t = a0 + jj * da;
        uvs.push(0.5 + 0.5 * Math.sin(t) * (r >= 0 ? 1 : -1), 0.5 + 0.5 * Math.cos(t));
      }
      w.face(vs, uvs, 0, mat);
    };
    if (!pole[0] && capStart === "ngon") cap(0, false);
    if (!pole[n - 1] && capEnd === "ngon") cap(n - 1, true);
  }
  return w;
}

// ------------------------------------------------------------------------------------------------ boxes

/**
 * Box surface on a lattice with the given coordinates per axis (ascending), optionally rounded: every vertex is
 * projected onto the rounded box with corner radius `radius` (Minkowski sum of the inner box and a sphere).
 */
export function latticeBox(w, xs, ys, zs, { radius = 0, half = null, smooth = false } = {}) {
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const nz = zs.length - 1;
  const id = new Int32Array((nx + 1) * (ny + 1) * (nz + 1)).fill(-1);
  const key = (i, j, k) => (i * (ny + 1) + j) * (nz + 1) + k;
  const vert = (i, j, k) => {
    const q = key(i, j, k);
    if (id[q] >= 0) return id[q];
    let x = xs[i];
    let y = ys[j];
    let z = zs[k];
    if (radius > 0 && half) {
      const cx = clamp(x, -half[0] + radius, half[0] - radius);
      const cy = clamp(y, -half[1] + radius, half[1] - radius);
      const cz = clamp(z, -half[2] + radius, half[2] - radius);
      const dx = x - cx;
      const dy = y - cy;
      const dz = z - cz;
      const l = Math.hypot(dx, dy, dz);
      if (l > 1e-12) {
        x = cx + (dx / l) * radius;
        y = cy + (dy / l) * radius;
        z = cz + (dz / l) * radius;
      }
    }
    id[q] = w.vertex(x, y, z);
    return id[q];
  };
  // each side: two lattice axes (a, b) with a x b = outward normal
  const side = (fixedAxis, fixedIdx, aAxis, bAxis, flip) => {
    const n = [nx, ny, nz];
    const na = n[aAxis];
    const nb = n[bAxis];
    const at = (a, b) => {
      const ijk = [0, 0, 0];
      ijk[fixedAxis] = fixedIdx;
      ijk[aAxis] = a;
      ijk[bAxis] = b;
      return vert(ijk[0], ijk[1], ijk[2]);
    };
    for (let a = 0; a < na; a++) {
      for (let b = 0; b < nb; b++) {
        const vs = [at(a, b), at(a + 1, b), at(a + 1, b + 1), at(a, b + 1)];
        const uv = [a / na, b / nb, (a + 1) / na, b / nb, (a + 1) / na, (b + 1) / nb, a / na, (b + 1) / nb];
        if (flip) w.face([vs[0], vs[3], vs[2], vs[1]], [uv[0], uv[1], uv[6], uv[7], uv[4], uv[5], uv[2], uv[3]], smooth);
        else w.face(vs, uv, smooth);
      }
    }
  };
  side(0, nx, 1, 2, false); // +x: y x z = x
  side(0, 0, 1, 2, true);
  side(1, ny, 2, 0, false); // +y: z x x = y
  side(1, 0, 2, 0, true);
  side(2, nz, 0, 1, false); // +z: x x y = z
  side(2, 0, 0, 1, true);
  return w;
}

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Axis coordinates for a box side of length `len` with `segs` segments and rounded bands of `band` steps. */
export function boxAxis(len, segs, radius, band) {
  const h = len / 2;
  const out = [];
  if (radius <= 0 || band <= 0) {
    for (let i = 0; i <= segs; i++) out.push(-h + (len * i) / segs);
    return out;
  }
  const r = Math.min(radius, h);
  const inner = h - r;
  for (let k = band; k >= 1; k--) out.push(-inner - r * Math.tan((Math.PI / 4) * (k / band)));
  const n = inner > 1e-9 ? segs : 0;
  for (let i = 0; i <= n; i++) out.push(-inner + (2 * inner * i) / Math.max(n, 1));
  if (n === 0) out.push(0);
  for (let k = 1; k <= band; k++) out.push(inner + r * Math.tan((Math.PI / 4) * (k / band)));
  // remove duplicates from a zero inner span
  return out.filter((x, i) => i === 0 || Math.abs(x - out[i - 1]) > 1e-9);
}

// ------------------------------------------------------------------------------------------------ outlines

/** Normalizes rings: outer counter-clockwise, holes clockwise, drops repeated closing points. */
export function normalizeOutline({ outer, holes = [] }) {
  const clean = (r, ccw) => {
    const pts = [];
    for (let i = 0; i < r.length; i += 2) {
      const n = pts.length;
      if (n && Math.abs(pts[n - 2] - r[i]) < 1e-9 && Math.abs(pts[n - 1] - r[i + 1]) < 1e-9) continue;
      pts.push(r[i], r[i + 1]);
    }
    while (pts.length > 4 && Math.abs(pts[0] - pts[pts.length - 2]) < 1e-9 && Math.abs(pts[1] - pts[pts.length - 1]) < 1e-9) pts.length -= 2;
    if (ringArea(pts) > 0 !== ccw) {
      const rev = [];
      for (let i = pts.length - 2; i >= 0; i -= 2) rev.push(pts[i], pts[i + 1]);
      return rev;
    }
    return pts;
  };
  return { outer: clean(outer, true), holes: holes.map((h) => clean(h, false)).filter((h) => h.length >= 6) };
}

/** Offsets a ring to its left (into the material for normalized rings) by d with mitered corners. */
export function offsetRing(pts, d) {
  if (!d) return pts.slice();
  const n = pts.length / 2;
  const out = new Array(pts.length);
  for (let i = 0; i < n; i++) {
    const p = (i - 1 + n) % n;
    const q = (i + 1) % n;
    let ax = pts[i * 2] - pts[p * 2];
    let ay = pts[i * 2 + 1] - pts[p * 2 + 1];
    let bx = pts[q * 2] - pts[i * 2];
    let by = pts[q * 2 + 1] - pts[i * 2 + 1];
    const la = Math.hypot(ax, ay) || 1;
    const lb = Math.hypot(bx, by) || 1;
    ax /= la;
    ay /= la;
    bx /= lb;
    by /= lb;
    // left normals
    let nx = -ay - by;
    let ny = ax + bx;
    const ln = Math.hypot(nx, ny);
    if (ln < 1e-9) {
      nx = -ay;
      ny = ax;
    } else {
      nx /= ln;
      ny /= ln;
    }
    const cosHalf = Math.max(0.3, nx * -ay + ny * ax);
    out[i * 2] = pts[i * 2] + (nx * d) / cosHalf;
    out[i * 2 + 1] = pts[i * 2 + 1] + (ny * d) / cosHalf;
  }
  return out;
}

/**
 * Extrudes outlines (in the XY plane, front towards +Z) to a solid. Each outline is { outer, holes } with flat
 * x, y rings. depth: distance between the front and back faces of the side wall; bevel / bevelSegments round the
 * edges (the caps sit at ±(depth / 2 + bevel)). Caps without holes are single n-gons, caps with holes are
 * triangulated. Options: capFront, capBack (default true), smooth (side walls).
 */
export function extrudeOutlines(w, outlines, { depth = 1, bevel = 0, bevelSegments = 1, capFront = true, capBack = true, smooth = false, mat = 0, sideMat = mat } = {}) {
  const layers = [];
  const h = depth / 2;
  const bs = Math.max(1, bevelSegments | 0);
  if (bevel > 0) {
    for (let k = 0; k <= bs; k++) {
      const a = ((Math.PI / 2) * k) / bs;
      layers.push([bevel * (1 - Math.sin(a)), h + bevel * Math.cos(a)]);
    }
    if (depth > 1e-9) layers.push([0, -h]);
    for (let k = 1; k <= bs; k++) {
      const a = ((Math.PI / 2) * k) / bs;
      layers.push([bevel * (1 - Math.cos(a)), -h - bevel * Math.sin(a)]);
    }
  } else {
    layers.push([0, h]);
    layers.push([0, -h]);
  }
  for (const raw of outlines) {
    const o = normalizeOutline(raw);
    if (o.outer.length < 6) continue;
    const rings = [o.outer, ...o.holes];
    let minx = Infinity;
    let miny = Infinity;
    let maxx = -Infinity;
    let maxy = -Infinity;
    for (let i = 0; i < o.outer.length; i += 2) {
      minx = Math.min(minx, o.outer[i]);
      maxx = Math.max(maxx, o.outer[i]);
      miny = Math.min(miny, o.outer[i + 1]);
      maxy = Math.max(maxy, o.outer[i + 1]);
    }
    const sx = 1 / (maxx - minx || 1);
    const sy = 1 / (maxy - miny || 1);
    // vertices per layer per ring
    const ids = layers.map(([inset, z]) =>
      rings.map((r) => {
        const off = offsetRing(r, inset);
        const vs = [];
        for (let i = 0; i < off.length; i += 2) vs.push(w.vertex(off[i], off[i + 1], z));
        return { vs, pts: off };
      }),
    );
    // side walls
    for (let ri = 0; ri < rings.length; ri++) {
      const r = rings[ri];
      const n = r.length / 2;
      const len = [0];
      for (let i = 0; i < n; i++) len.push(len[i] + Math.hypot(r[((i + 1) % n) * 2] - r[i * 2], r[((i + 1) % n) * 2 + 1] - r[i * 2 + 1]));
      const total = len[n] || 1;
      for (let k = 0; k + 1 < layers.length; k++) {
        const hi = ids[k][ri].vs;
        const lo = ids[k + 1][ri].vs;
        const v0 = k / (layers.length - 1);
        const v1 = (k + 1) / (layers.length - 1);
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const u0 = len[i] / total;
          const u1 = len[i + 1] / total;
          w.face([lo[i], lo[j], hi[j], hi[i]], [u0, 1 - v1, u1, 1 - v1, u1, 1 - v0, u0, 1 - v0], smooth, sideMat);
        }
      }
    }
    const cap = (layer, front) => {
      const L = ids[layer];
      const uvOf = (x, y) => [(x - minx) * sx * (front ? 1 : -1) + (front ? 0 : 1), (y - miny) * sy];
      if (!o.holes.length) {
        const vs = L[0].vs.slice();
        const pts = L[0].pts;
        const uv = [];
        for (let i = 0; i < pts.length; i += 2) uv.push(...uvOf(pts[i], pts[i + 1]));
        if (front) w.face(vs, uv, 0, mat);
        else {
          const rv = [vs[0], ...vs.slice(1).reverse()];
          const ru = [uv[0], uv[1]];
          for (let i = vs.length - 1; i >= 1; i--) ru.push(uv[i * 2], uv[i * 2 + 1]);
          w.face(rv, ru, 0, mat);
        }
        return;
      }
      const tris = triangulatePolygon(L[0].pts, L.slice(1).map((x) => x.pts));
      const allV = L.flatMap((x) => x.vs);
      const allP = L.flatMap((x) => x.pts);
      for (let t = 0; t < tris.length; t += 3) {
        const tri = front ? [tris[t], tris[t + 1], tris[t + 2]] : [tris[t], tris[t + 2], tris[t + 1]];
        const uv = [];
        for (const i of tri) uv.push(...uvOf(allP[i * 2], allP[i * 2 + 1]));
        w.face(tri.map((i) => allV[i]), uv, 0, mat);
      }
    };
    if (capFront) cap(0, true);
    if (capBack) cap(layers.length - 1, false);
  }
  return w;
}

// ------------------------------------------------------------------------------------------------ sweeps

/**
 * Rotation-minimizing frames along a polyline (flat x, y, z). Returns { T, N, B } arrays of [x, y, z]. For a closed
 * path the twist left over at the end is spread along the path so the frames meet.
 */
export function pathFrames(path, closed) {
  const n = path.length / 3;
  const P = (i) => [path[i * 3], path[i * 3 + 1], path[i * 3 + 2]];
  const T = [];
  for (let i = 0; i < n; i++) {
    let a;
    let b;
    if (closed) {
      a = P((i - 1 + n) % n);
      b = P((i + 1) % n);
    } else {
      a = P(Math.max(0, i - 1));
      b = P(Math.min(n - 1, i + 1));
    }
    T.push(norm(sub(b, a)));
  }
  // initial normal: any vector perpendicular to T0
  const t0 = T[0];
  const ref = Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let N0 = norm(cross(cross(t0, ref), t0));
  const N = [N0];
  for (let i = 1; i < n; i++) {
    // double reflection (Wang et al.)
    const x0 = P(i - 1);
    const x1 = P(i);
    const v1 = sub(x1, x0);
    const c1 = dot(v1, v1) || 1e-30;
    const rL = sub(N[i - 1], scale(v1, (2 / c1) * dot(v1, N[i - 1])));
    const tL = sub(T[i - 1], scale(v1, (2 / c1) * dot(v1, T[i - 1])));
    const v2 = sub(T[i], tL);
    const c2 = dot(v2, v2);
    const r = c2 < 1e-30 ? rL : sub(rL, scale(v2, (2 / c2) * dot(v2, rL)));
    N.push(norm(sub(r, scale(T[i], dot(r, T[i])))));
  }
  if (closed && n > 2) {
    // transport once more to the start and measure the twist
    const x0 = P(n - 1);
    const x1 = P(0);
    const v1 = sub(x1, x0);
    const c1 = dot(v1, v1) || 1e-30;
    const rL = sub(N[n - 1], scale(v1, (2 / c1) * dot(v1, N[n - 1])));
    const tL = sub(T[n - 1], scale(v1, (2 / c1) * dot(v1, T[n - 1])));
    const v2 = sub(T[0], tL);
    const c2 = dot(v2, v2);
    const r = c2 < 1e-30 ? rL : sub(rL, scale(v2, (2 / c2) * dot(v2, rL)));
    const end = norm(sub(r, scale(T[0], dot(r, T[0]))));
    const twist = Math.atan2(dot(cross(end, N0), T[0]), dot(end, N0));
    for (let i = 1; i < n; i++) N[i] = rotateAbout(N[i], T[i], (twist * i) / n);
  }
  const B = T.map((t, i) => norm(cross(t, N[i])));
  return { T, N, B };
}

/**
 * Sweeps closed 2D rings (flat x, y in the frame's N, B plane) along a 3D path. Options: closedPath, caps (open
 * paths), twist (degrees over the path), scaleEnd (cross-section scale at the end), smooth.
 */
export function sweep(w, rings, path, { closedPath = false, caps = true, twist = 0, scaleEnd = 1, smooth = true, mat = 0 } = {}) {
  const n = path.length / 3;
  const { N, B } = pathFrames(path, closedPath);
  const o = normalizeOutline({ outer: rings[0], holes: rings.slice(1) });
  const norm0 = [o.outer, ...o.holes];
  const ids = [];
  for (let i = 0; i < n; i++) {
    const f = n > 1 ? i / (closedPath ? n : n - 1) : 0;
    const tw = ((twist * Math.PI) / 180) * f;
    const sc = 1 + (scaleEnd - 1) * f;
    const ct = Math.cos(tw);
    const st = Math.sin(tw);
    ids.push(
      norm0.map((r) => {
        const vs = [];
        for (let k = 0; k < r.length; k += 2) {
          const x = (r[k] * ct - r[k + 1] * st) * sc;
          const y = (r[k] * st + r[k + 1] * ct) * sc;
          vs.push(w.vertex(path[i * 3] + N[i][0] * x + B[i][0] * y, path[i * 3 + 1] + N[i][1] * x + B[i][1] * y, path[i * 3 + 2] + N[i][2] * x + B[i][2] * y));
        }
        return vs;
      }),
    );
  }
  const segs = closedPath ? n : n - 1;
  for (let ri = 0; ri < norm0.length; ri++) {
    const m = norm0[ri].length / 2;
    for (let i = 0; i < segs; i++) {
      const a = ids[i][ri];
      const b = ids[(i + 1) % n][ri];
      for (let k = 0; k < m; k++) {
        const k2 = (k + 1) % m;
        w.face([a[k], a[k2], b[k2], b[k]], [k / m, i / segs, (k + 1) / m, i / segs, (k + 1) / m, (i + 1) / segs, k / m, (i + 1) / segs], smooth, mat);
      }
    }
  }
  if (!closedPath && caps) {
    const cap = (i, flip) => {
      const L = ids[i];
      if (L.length === 1) {
        const vs = flip ? L[0].slice().reverse() : L[0];
        const uv = [];
        for (let k = 0; k < norm0[0].length; k += 2) uv.push(0.5 + norm0[0][k], 0.5 + norm0[0][k + 1]);
        w.face(vs, flip ? reversePairs(uv) : uv, 0, mat);
        return;
      }
      const tris = triangulatePolygon(norm0[0], norm0.slice(1));
      const allV = L.flat();
      for (let t = 0; t < tris.length; t += 3) {
        const tri = flip ? [tris[t], tris[t + 2], tris[t + 1]] : [tris[t], tris[t + 1], tris[t + 2]];
        w.face(tri.map((x) => allV[x]), null, 0, mat);
      }
    };
    cap(0, true);
    cap(n - 1, false);
  }
  return w;
}

function reversePairs(a) {
  const out = [];
  for (let i = a.length - 2; i >= 0; i -= 2) out.push(a[i], a[i + 1]);
  return out;
}

// ------------------------------------------------------------------------------------------------ vector helpers

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export function norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-30 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
export function rotateAbout(v, axis, ang) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const k = norm(axis);
  const kv = cross(k, v);
  const kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}

export { TAU };

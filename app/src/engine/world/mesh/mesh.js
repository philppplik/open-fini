// World Studio mesh kernel: the polygon mesh on typed arrays (concept 3.4 and 5.1).
//
// A mesh is a plain object:
//
//   positions  Float32Array(3 * vertexCount)
//   faceStart  Uint32Array(faceCount + 1)   corners of face f are faceStart[f] .. faceStart[f + 1] - 1
//   corners    Uint32Array(cornerCount)     corner -> vertex
//   faceMat    Uint16Array(faceCount)       material slot per face
//   faceSmooth Uint8Array(faceCount)        1 = smooth shaded
//   crease     Float32Array(cornerCount)    edge flags: the edge from a corner to the next corner of its face
//   seam       Uint8Array(cornerCount)        carries the value; both sides of an edge hold the same value and
//   sharp      Uint8Array(cornerCount)        readers take the maximum (see edgeFlag)
//   attrs      [{ name, kind: "uv" | "color" | "normal" | "weight", domain: "corner" | "vertex", size, data }]
//
// The OFWM body (14.2) stores the same arrays with a face-size array instead of faceStart and per-edge flags;
// faceSizes() and the half-edge index convert. Every function here is pure: it never changes its input.
// Attribute interpolation rules (documented in docs/concepts/world-studio.md 5.1): corner attributes (UV sets,
// corner colors, custom split normals) are copied from the source corner, interpolated linearly along an edge, or
// averaged over a face; vertex attributes (vertex colors, weights) follow the source vertex the same way; face
// attributes (material, smooth) come from the source face; edge flags come from the source edge or are cleared on
// new edges.

export class MeshError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "MeshError";
    Object.assign(this, details);
  }
}

const ATTR_SIZES = { uv: 2, color: 4, normal: 3, weight: 1 };

/** Creates an empty mesh with the attribute layout of `like` (or none). */
export function emptyMesh(like) {
  return {
    positions: new Float32Array(0),
    faceStart: new Uint32Array(1),
    corners: new Uint32Array(0),
    faceMat: new Uint16Array(0),
    faceSmooth: new Uint8Array(0),
    crease: new Float32Array(0),
    seam: new Uint8Array(0),
    sharp: new Uint8Array(0),
    attrs: like ? like.attrs.map((a) => ({ ...a, data: new Float32Array(0) })) : [],
  };
}

/**
 * Builds a mesh from plain arrays.
 * @param {ArrayLike<number>} positions flat x, y, z
 * @param {number[][]} faces vertex indices per face
 * @param {object} [opts] { uv: flat per-corner u, v (in face order) | null, mats, smooth, uvName }
 */
export function fromPolygons(positions, faces, opts = {}) {
  const nf = faces.length;
  let nc = 0;
  for (const f of faces) nc += f.length;
  const faceStart = new Uint32Array(nf + 1);
  const corners = new Uint32Array(nc);
  let c = 0;
  for (let f = 0; f < nf; f++) {
    faceStart[f] = c;
    for (const v of faces[f]) corners[c++] = v;
  }
  faceStart[nf] = c;
  const mesh = {
    positions: Float32Array.from(positions),
    faceStart,
    corners,
    faceMat: opts.mats ? Uint16Array.from(opts.mats) : new Uint16Array(nf),
    faceSmooth: opts.smooth != null ? (typeof opts.smooth === "number" || typeof opts.smooth === "boolean" ? new Uint8Array(nf).fill(opts.smooth ? 1 : 0) : Uint8Array.from(opts.smooth)) : new Uint8Array(nf),
    crease: new Float32Array(nc),
    seam: new Uint8Array(nc),
    sharp: new Uint8Array(nc),
    attrs: [],
  };
  if (opts.uv) mesh.attrs.push({ name: opts.uvName || "UVMap", kind: "uv", domain: "corner", size: 2, data: Float32Array.from(opts.uv) });
  return mesh;
}

export const vertexCount = (m) => m.positions.length / 3;
export const faceCount = (m) => m.faceStart.length - 1;
export const cornerCount = (m) => m.corners.length;
export const faceSize = (m, f) => m.faceStart[f + 1] - m.faceStart[f];

/** Face-size array as stored in the OFWM body. */
export function faceSizes(m) {
  const nf = faceCount(m);
  const out = new Uint32Array(nf);
  for (let f = 0; f < nf; f++) out[f] = m.faceStart[f + 1] - m.faceStart[f];
  return out;
}

/** Face index per corner. */
export function cornerFaces(m) {
  const nf = faceCount(m);
  const out = new Uint32Array(m.corners.length);
  for (let f = 0; f < nf; f++) out.fill(f, m.faceStart[f], m.faceStart[f + 1]);
  return out;
}

/** Next corner in the same face. */
export function nextCorner(m, c, f) {
  return c + 1 < m.faceStart[f + 1] ? c + 1 : m.faceStart[f];
}

/** Previous corner in the same face. */
export function prevCorner(m, c, f) {
  return c > m.faceStart[f] ? c - 1 : m.faceStart[f + 1] - 1;
}

export function getAttr(m, name) {
  return m.attrs.find((a) => a.name === name) || null;
}

/** Returns a copy with a new zero-filled attribute (or the same mesh when it exists). */
export function addAttr(m, { name, kind = "uv", domain, size }) {
  if (getAttr(m, name)) return m;
  const dom = domain || (kind === "weight" ? "vertex" : "corner");
  const sz = size || ATTR_SIZES[kind] || 1;
  const n = dom === "vertex" ? vertexCount(m) : m.corners.length;
  const data = new Float32Array(n * sz);
  if (kind === "color") for (let i = 3; i < data.length; i += 4) data[i] = 1;
  return { ...m, attrs: [...m.attrs, { name, kind, domain: dom, size: sz, data }] };
}

export function cloneMesh(m) {
  return {
    positions: m.positions.slice(),
    faceStart: m.faceStart.slice(),
    corners: m.corners.slice(),
    faceMat: m.faceMat.slice(),
    faceSmooth: m.faceSmooth.slice(),
    crease: m.crease.slice(),
    seam: m.seam.slice(),
    sharp: m.sharp.slice(),
    attrs: m.attrs.map((a) => ({ ...a, data: a.data.slice() })),
  };
}

/** Same topology, new positions. */
export function withPositions(m, positions) {
  return { ...m, positions };
}

/** Axis-aligned bounds [[minx, miny, minz], [maxx, maxy, maxz]] (zeros for an empty mesh). */
export function bounds(m) {
  const p = m.positions;
  if (!p.length) return [[0, 0, 0], [0, 0, 0]];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const x = p[i + k];
      if (x < lo[k]) lo[k] = x;
      if (x > hi[k]) hi[k] = x;
    }
  }
  return [lo, hi];
}

/** Undirected edge count (vertex pairs used by faces). */
export function edgeCount(m) {
  const nv = vertexCount(m);
  const seen = new Set();
  const nf = faceCount(m);
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    for (let c = s; c < e; c++) {
      const a = m.corners[c];
      const b = m.corners[c + 1 < e ? c + 1 : s];
      seen.add(a < b ? a * nv + b : b * nv + a);
    }
  }
  return seen.size;
}

export function counts(m) {
  return { v: vertexCount(m), f: faceCount(m), c: m.corners.length, e: edgeCount(m) };
}

/** Euler characteristic V - E + F. */
export function euler(m) {
  return vertexCount(m) - edgeCount(m) + faceCount(m);
}

/**
 * Checks structural validity. Returns a list of problems (empty when valid): array lengths, indices in range, faces
 * with at least 3 corners and no repeated vertex, finite positions and attributes.
 */
export function validateMesh(m) {
  const errs = [];
  const nv = m.positions.length / 3;
  if (!Number.isInteger(nv)) errs.push("positions length is not a multiple of 3");
  const nf = m.faceStart.length - 1;
  const nc = m.corners.length;
  if (m.faceStart[0] !== 0 || m.faceStart[nf] !== nc) errs.push("faceStart does not cover the corners");
  if (m.faceMat.length !== nf || m.faceSmooth.length !== nf) errs.push("face attribute length");
  if (m.crease.length !== nc || m.seam.length !== nc || m.sharp.length !== nc) errs.push("edge flag length");
  for (let i = 0; i < m.positions.length; i++) {
    if (!Number.isFinite(m.positions[i])) {
      errs.push(`vertex ${Math.floor(i / 3)} has a non-finite coordinate`);
      break;
    }
  }
  const mark = new Int32Array(Math.max(nv, 0)).fill(-1);
  for (let f = 0; f < nf && errs.length < 20; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    if (e - s < 3) {
      errs.push(`face ${f} has ${e - s} corners`);
      continue;
    }
    for (let c = s; c < e; c++) {
      const v = m.corners[c];
      if (v >= nv) {
        errs.push(`face ${f} uses missing vertex ${v}`);
        break;
      }
      if (mark[v] === f) {
        errs.push(`face ${f} repeats vertex ${v}`);
        break;
      }
      mark[v] = f;
    }
  }
  for (let i = 0; i < nc; i++) {
    const k = m.crease[i];
    if (!(k >= 0 && k <= 1)) {
      errs.push(`crease out of range at corner ${i}`);
      break;
    }
  }
  for (const a of m.attrs) {
    const n = a.domain === "vertex" ? nv : nc;
    if (a.data.length !== n * a.size) errs.push(`attribute ${a.name} has length ${a.data.length}, expected ${n * a.size}`);
    for (let i = 0; i < a.data.length; i++) {
      if (!Number.isFinite(a.data[i])) {
        errs.push(`attribute ${a.name} has a non-finite value`);
        break;
      }
    }
  }
  return errs;
}

export function assertValid(m, what = "mesh") {
  const errs = validateMesh(m);
  if (errs.length) throw new MeshError(`${what} is invalid: ${errs.slice(0, 5).join("; ")}`, { problems: errs });
  return m;
}

// ------------------------------------------------------------------------------------------------ hashing

/** Stable 64-bit content hash (hex) of geometry and attributes, positions quantized to 1e-5. Not cryptographic. */
export function meshHash(m) {
  let h1 = 0x811c9dc5 | 0;
  let h2 = 0x9e3779b9 | 0;
  const word = (w) => {
    h1 = Math.imul(h1 ^ w, 0x01000193);
    h2 = Math.imul(h2 ^ w, 0x5bd1e995);
    h2 ^= h2 >>> 15;
  };
  const quant = (x) => word(Math.round(x * 1e5) | 0);
  word(vertexCount(m));
  word(faceCount(m));
  for (let i = 0; i < m.positions.length; i++) quant(m.positions[i]);
  for (let i = 0; i < m.faceStart.length; i++) word(m.faceStart[i]);
  for (let i = 0; i < m.corners.length; i++) word(m.corners[i]);
  for (let i = 0; i < m.faceMat.length; i++) word((m.faceMat[i] << 1) | m.faceSmooth[i]);
  for (let i = 0; i < m.corners.length; i++) if (m.crease[i] || m.seam[i] || m.sharp[i]) word(i ^ (m.seam[i] << 20) ^ (m.sharp[i] << 21) ^ Math.round(m.crease[i] * 255));
  for (const a of m.attrs) {
    for (let i = 0; i < a.name.length; i++) word(a.name.charCodeAt(i));
    for (let i = 0; i < a.data.length; i++) quant(a.data[i]);
  }
  const hex = (x) => (x >>> 0).toString(16).padStart(8, "0");
  return hex(h1) + hex(h2);
}

// ------------------------------------------------------------------------------------------------ builder

/**
 * Incremental writer used by primitives and operations. Attribute layout comes from `src` (the input mesh); every
 * corner names where its attributes come from in `src` so that attributes are kept by the rules above.
 */
export class MeshBuilder {
  constructor(src, hint = {}) {
    this.src = src || emptyMesh();
    const s = this.src;
    this.vAttrs = s.attrs.filter((a) => a.domain === "vertex");
    this.cAttrs = s.attrs.filter((a) => a.domain === "corner");
    const vcap = Math.max(16, hint.vertices || vertexCount(s));
    const fcap = Math.max(16, hint.faces || faceCount(s));
    const ccap = Math.max(16, hint.corners || s.corners.length);
    this.nv = 0;
    this.nf = 0;
    this.nc = 0;
    this.pos = new Float32Array(vcap * 3);
    this.vdata = this.vAttrs.map((a) => new Float32Array(vcap * a.size));
    this.fstart = new Uint32Array(fcap + 1);
    this.fmat = new Uint16Array(fcap);
    this.fsmooth = new Uint8Array(fcap);
    this.cv = new Uint32Array(ccap);
    this.ccrease = new Float32Array(ccap);
    this.cseam = new Uint8Array(ccap);
    this.csharp = new Uint8Array(ccap);
    this.cdata = this.cAttrs.map((a) => new Float32Array(ccap * a.size));
    this.open = false;
    this.runStart = 0;
    this.runEnd = 0;
  }

  _growV(n) {
    if (n <= this.pos.length / 3) return;
    const cap = Math.max(n, (this.pos.length / 3) * 2);
    this.pos = grow(this.pos, cap * 3);
    this.vdata = this.vdata.map((d, i) => grow(d, cap * this.vAttrs[i].size));
  }

  _growF(n) {
    if (n < this.fmat.length) return;
    const cap = Math.max(n + 1, this.fmat.length * 2);
    this.fstart = grow(this.fstart, cap + 1);
    this.fmat = grow(this.fmat, cap);
    this.fsmooth = grow(this.fsmooth, cap);
  }

  _growC(n) {
    if (n <= this.cv.length) return;
    const cap = Math.max(n, this.cv.length * 2);
    this.cv = grow(this.cv, cap);
    this.ccrease = grow(this.ccrease, cap);
    this.cseam = grow(this.cseam, cap);
    this.csharp = grow(this.csharp, cap);
    this.cdata = this.cdata.map((d, i) => grow(d, cap * this.cAttrs[i].size));
  }

  /** Copies every source vertex (positions and vertex attributes) as vertices 0 .. n-1. */
  copyVertices() {
    const n = vertexCount(this.src);
    this._growV(this.nv + n);
    this.pos.set(this.src.positions, this.nv * 3);
    for (let i = 0; i < this.vAttrs.length; i++) this.vdata[i].set(this.vAttrs[i].data, this.nv * this.vAttrs[i].size);
    const base = this.nv;
    this.nv += n;
    return base;
  }

  /** Adds a vertex; vertex attributes are copied from source vertex `sv` (zero when -1). */
  addVertex(x, y, z, sv = -1) {
    const v = this.nv++;
    if (v >= this.pos.length / 3) this._growV(v + 1);
    const p = this.pos;
    p[v * 3] = x;
    p[v * 3 + 1] = y;
    p[v * 3 + 2] = z;
    for (let i = 0; i < this.vAttrs.length; i++) {
      const a = this.vAttrs[i];
      const d = this.vdata[i];
      const sz = a.size;
      if (sv >= 0) for (let k = 0; k < sz; k++) d[v * sz + k] = a.data[sv * sz + k];
      else defaultValue(a, d, v);
    }
    return v;
  }

  /** Adds a vertex whose vertex attributes are interpolated between source vertices a and b. */
  addVertexLerp(x, y, z, a, b, t) {
    const v = this.addVertex(x, y, z, a);
    if (b >= 0 && t !== 0) {
      for (let i = 0; i < this.vAttrs.length; i++) {
        const at = this.vAttrs[i];
        const d = this.vdata[i];
        const sz = at.size;
        for (let k = 0; k < sz; k++) d[v * sz + k] = at.data[a * sz + k] * (1 - t) + at.data[b * sz + k] * t;
      }
    }
    return v;
  }

  setPosition(v, x, y, z) {
    this.pos[v * 3] = x;
    this.pos[v * 3 + 1] = y;
    this.pos[v * 3 + 2] = z;
  }

  /** Writes the pending run of unchanged source faces. */
  _flush() {
    const f0 = this.runStart;
    const f1 = this.runEnd;
    if (!(f1 > f0)) return;
    this.runStart = this.runEnd = 0;
    const s = this.src;
    const cs = s.faceStart[f0];
    const ce = s.faceStart[f1];
    const n = f1 - f0;
    const k = ce - cs;
    this._growF(this.nf + n);
    this._growC(this.nc + k);
    const shift = this.nc - cs;
    for (let i = 0; i < n; i++) this.fstart[this.nf + i] = s.faceStart[f0 + i] + shift;
    this.fmat.set(s.faceMat.subarray(f0, f1), this.nf);
    this.fsmooth.set(s.faceSmooth.subarray(f0, f1), this.nf);
    this.cv.set(s.corners.subarray(cs, ce), this.nc);
    this.ccrease.set(s.crease.subarray(cs, ce), this.nc);
    this.cseam.set(s.seam.subarray(cs, ce), this.nc);
    this.csharp.set(s.sharp.subarray(cs, ce), this.nc);
    for (let i = 0; i < this.cAttrs.length; i++) {
      const sz = this.cAttrs[i].size;
      this.cdata[i].set(this.cAttrs[i].data.subarray(cs * sz, ce * sz), this.nc * sz);
    }
    this.nf += n;
    this.nc += k;
    this.fstart[this.nf] = this.nc;
  }

  /** Starts a face; material and smooth flag come from source face `sf` (or `mat` / `smooth`). */
  beginFace(sf = -1, mat = 0, smooth = 0) {
    if (this.runEnd > this.runStart) this._flush();
    this._growF(this.nf + 1);
    this.fstart[this.nf] = this.nc;
    if (sf >= 0) {
      this.fmat[this.nf] = this.src.faceMat[sf];
      this.fsmooth[this.nf] = this.src.faceSmooth[sf];
    } else {
      this.fmat[this.nf] = mat;
      this.fsmooth[this.nf] = smooth;
    }
    this.open = true;
  }

  _edge(c, ec) {
    if (ec >= 0) {
      const s = this.src;
      this.ccrease[c] = s.crease[ec];
      this.cseam[c] = s.seam[ec];
      this.csharp[c] = s.sharp[ec];
    } else {
      this.ccrease[c] = 0;
      this.cseam[c] = 0;
      this.csharp[c] = 0;
    }
  }

  /** Appends a corner at vertex v with corner attributes from source corner sc and edge flags from source corner ec. */
  corner(v, sc = -1, ec = -1) {
    const c = this.nc++;
    if (c >= this.cv.length) this._growC(c + 1);
    this.cv[c] = v;
    this._edge(c, ec);
    for (let i = 0; i < this.cAttrs.length; i++) {
      const a = this.cAttrs[i];
      const d = this.cdata[i];
      const sz = a.size;
      if (sc >= 0) for (let k = 0; k < sz; k++) d[c * sz + k] = a.data[sc * sz + k];
      else defaultValue(a, d, c);
    }
    return c;
  }

  /** Corner with attributes interpolated between source corners a and b. */
  cornerLerp(v, a, b, t, ec = -1) {
    const c = this.corner(v, a, ec);
    if (b >= 0 && t !== 0) {
      for (let i = 0; i < this.cAttrs.length; i++) {
        const at = this.cAttrs[i];
        const d = this.cdata[i];
        const sz = at.size;
        for (let k = 0; k < sz; k++) d[c * sz + k] = at.data[a * sz + k] * (1 - t) + at.data[b * sz + k] * t;
        if (at.kind === "normal") normalize3(d, c * 3);
      }
    }
    return c;
  }

  /** Corner with attributes lerp(source corner sc, average of source face f, t). sc = -1 means the average. */
  cornerFace(v, f, sc, t, ec = -1) {
    const c = this.corner(v, sc, ec);
    if (!this.cAttrs.length) return c;
    const s = this.src;
    const fs = s.faceStart[f];
    const fe = s.faceStart[f + 1];
    const w = 1 / (fe - fs);
    if (sc < 0) t = 1;
    for (let i = 0; i < this.cAttrs.length; i++) {
      const at = this.cAttrs[i];
      const d = this.cdata[i];
      const sz = at.size;
      for (let k = 0; k < sz; k++) {
        let avg = 0;
        for (let q = fs; q < fe; q++) avg += at.data[q * sz + k];
        avg *= w;
        const base = sc >= 0 ? at.data[sc * sz + k] : avg;
        d[c * sz + k] = base * (1 - t) + avg * t;
      }
      if (at.kind === "normal") normalize3(d, c * 3);
    }
    return c;
  }

  /** Corner with attributes as a weighted sum of source corners (weights should sum to 1). */
  cornerWeighted(v, srcs, weights, ec = -1) {
    const c = this.corner(v, srcs[0], ec);
    for (let i = 0; i < this.cAttrs.length; i++) {
      const at = this.cAttrs[i];
      const d = this.cdata[i];
      const sz = at.size;
      for (let k = 0; k < sz; k++) {
        let acc = 0;
        for (let j = 0; j < srcs.length; j++) acc += at.data[srcs[j] * sz + k] * weights[j];
        d[c * sz + k] = acc;
      }
      if (at.kind === "normal") normalize3(d, c * 3);
    }
    return c;
  }

  /** Sets one corner attribute value directly (primitives use it for generated UVs). */
  setCornerAttr(c, attrIndex, ...vals) {
    const a = this.cAttrs[attrIndex];
    for (let k = 0; k < a.size; k++) this.cdata[attrIndex][c * a.size + k] = vals[k];
  }

  /** Ends the face. Faces with fewer than 3 corners are dropped (returns -1). */
  endFace() {
    this.open = false;
    if (this.nc - this.fstart[this.nf] < 3) {
      this.nc = this.fstart[this.nf];
      return -1;
    }
    this.nf++;
    this.fstart[this.nf] = this.nc;
    return this.nf - 1;
  }

  /**
   * Copies source face f, vertices remapped through vmap (identity when omitted). Unmapped copies of consecutive
   * source faces are batched and written with typed-array copies (see _flush).
   */
  copyFace(f, vmap) {
    if (!vmap) {
      if (this.runEnd === f && this.runEnd > this.runStart) {
        this.runEnd++;
        return this.nf + (this.runEnd - this.runStart) - 1;
      }
      this._flush();
      this.runStart = f;
      this.runEnd = f + 1;
      return this.nf;
    }
    this._flush();
    const s = this.src;
    this.beginFace(f);
    const fs = s.faceStart[f];
    const fe = s.faceStart[f + 1];
    for (let c = fs; c < fe; c++) this.corner(vmap ? vmap[s.corners[c]] : s.corners[c], c, c);
    return this.endFace();
  }

  /** Copies source face f reversed (flipped normal), edge flags kept on their edges. */
  copyFaceReversed(f, vmap) {
    const s = this.src;
    this.beginFace(f);
    const fs = s.faceStart[f];
    const fe = s.faceStart[f + 1];
    for (let c = fe - 1; c >= fs; c--) {
      // reversed edge from c to c-1 is the source edge starting at c-1
      const ec = c > fs ? c - 1 : fe - 1;
      const nc = this.corner(vmap ? vmap[s.corners[c]] : s.corners[c], c, ec);
      this._flipNormal(nc);
    }
    return this.endFace();
  }

  _flipNormal(c) {
    for (let i = 0; i < this.cAttrs.length; i++) {
      if (this.cAttrs[i].kind !== "normal") continue;
      const d = this.cdata[i];
      d[c * 3] = -d[c * 3];
      d[c * 3 + 1] = -d[c * 3 + 1];
      d[c * 3 + 2] = -d[c * 3 + 2];
    }
  }

  /** Overrides the edge flags of the most recent corner from source corner ec. */
  setEdgeFrom(c, ec) {
    this._edge(c, ec);
  }

  build() {
    this._flush();
    const { nv, nf, nc } = this;
    const fstart = this.fstart.slice(0, nf + 1);
    fstart[nf] = nc;
    return {
      positions: this.pos.slice(0, nv * 3),
      faceStart: fstart,
      corners: this.cv.slice(0, nc),
      faceMat: this.fmat.slice(0, nf),
      faceSmooth: this.fsmooth.slice(0, nf),
      crease: this.ccrease.slice(0, nc),
      seam: this.cseam.slice(0, nc),
      sharp: this.csharp.slice(0, nc),
      attrs: [
        ...this.vAttrs.map((a, i) => ({ ...a, data: this.vdata[i].slice(0, nv * a.size) })),
        ...this.cAttrs.map((a, i) => ({ ...a, data: this.cdata[i].slice(0, nc * a.size) })),
      ].sort((x, y) => this.src.attrs.findIndex((a) => a.name === x.name) - this.src.attrs.findIndex((a) => a.name === y.name)),
    };
  }
}

function grow(arr, n) {
  if (arr.length >= n) return arr;
  const out = new arr.constructor(n);
  out.set(arr);
  return out;
}

function defaultValue(a, d, i) {
  const sz = a.size;
  for (let k = 0; k < sz; k++) d[i * sz + k] = 0;
  if (a.kind === "color") d[i * sz + 3] = 1;
}

function normalize3(d, o) {
  const l = Math.hypot(d[o], d[o + 1], d[o + 2]);
  if (l > 1e-12) {
    d[o] /= l;
    d[o + 1] /= l;
    d[o + 2] /= l;
  }
}

// ------------------------------------------------------------------------------------------------ cleanup

/**
 * Remaps vertices (vmap[v] = new index, or -1 to drop faces that use v), removes repeated consecutive vertices and
 * drops faces left with fewer than 3 corners or a repeated vertex. Vertex data of the target index comes from the
 * first source vertex mapped to it unless `positions` is given. The result keeps only vertices used by faces when
 * `keepLoose` is false.
 */
export function remapMesh(m, vmap, { keepLoose = false, positions = null } = {}) {
  const nv = vertexCount(m);
  const nf = faceCount(m);
  let maxT = -1;
  for (let v = 0; v < nv; v++) if (vmap[v] > maxT) maxT = vmap[v];
  const b = new MeshBuilder(m, { vertices: maxT + 1, faces: nf, corners: m.corners.length });
  // target vertex -> first source vertex
  const firstSrc = new Int32Array(maxT + 1).fill(-1);
  for (let v = 0; v < nv; v++) if (vmap[v] >= 0 && firstSrc[vmap[v]] < 0) firstSrc[vmap[v]] = v;
  const used = new Uint8Array(maxT + 1);
  const mark = new Int32Array(maxT + 1).fill(-1);
  const keepFace = new Uint8Array(nf);
  const scratch = [];
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    scratch.length = 0;
    let ok = true;
    for (let c = s; c < e; c++) {
      const t = vmap[m.corners[c]];
      if (t < 0) {
        ok = false;
        break;
      }
      if (scratch.length && vmap[m.corners[scratch[scratch.length - 1]]] === t) continue;
      scratch.push(c);
    }
    while (ok && scratch.length > 1 && vmap[m.corners[scratch[0]]] === vmap[m.corners[scratch[scratch.length - 1]]]) scratch.pop();
    if (!ok || scratch.length < 3) continue;
    for (const c of scratch) {
      const t = vmap[m.corners[c]];
      if (mark[t] === f) ok = false;
      mark[t] = f;
    }
    if (!ok) continue;
    keepFace[f] = 1;
    for (const c of scratch) used[vmap[m.corners[c]]] = 1;
  }
  const out = new Int32Array(maxT + 1).fill(-1);
  for (let t = 0; t <= maxT; t++) {
    if (firstSrc[t] < 0 || (!keepLoose && !used[t])) continue;
    const sv = firstSrc[t];
    const p = positions || m.positions;
    const pi = positions ? t : sv;
    out[t] = b.addVertex(p[pi * 3], p[pi * 3 + 1], p[pi * 3 + 2], sv);
  }
  for (let f = 0; f < nf; f++) {
    if (!keepFace[f]) continue;
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    b.beginFace(f);
    // keep corners whose target differs from the previous kept one
    let first = -1;
    let last = -1;
    const kept = [];
    for (let c = s; c < e; c++) {
      const t = vmap[m.corners[c]];
      if (kept.length && t === last) {
        // the edge that survives starts at the last kept corner: take flags from this corner's edge
        kept[kept.length - 1][1] = c;
        continue;
      }
      kept.push([c, c]);
      last = t;
      if (first < 0) first = t;
    }
    // trailing corners that land on the first vertex fold into it (the edge leaving that group is kept[0]'s)
    while (kept.length > 1 && vmap[m.corners[kept[kept.length - 1][0]]] === first) kept.pop();
    for (const [c, ec] of kept) b.corner(out[vmap[m.corners[c]]], c, ec);
    b.endFace();
  }
  const res = b.build();
  // old vertex -> new vertex (-1 when dropped); not enumerable so copies of the mesh do not carry it along
  Object.defineProperty(res, "vertexMap", { value: remapThrough(vmap, out, nv), enumerable: false });
  return res;
}

function remapThrough(vmap, out, nv) {
  const r = new Int32Array(nv);
  for (let v = 0; v < nv; v++) r[v] = vmap[v] >= 0 ? out[vmap[v]] : -1;
  return r;
}

/** Removes vertices no face uses. */
export function compactMesh(m) {
  const nv = vertexCount(m);
  const used = new Uint8Array(nv);
  const corners = m.corners;
  for (let c = 0; c < corners.length; c++) used[corners[c]] = 1;
  const map = new Int32Array(nv);
  let k = 0;
  for (let v = 0; v < nv; v++) map[v] = used[v] ? k++ : -1;
  if (k === nv) return m;
  const positions = new Float32Array(k * 3);
  for (let v = 0; v < nv; v++) {
    const t = map[v];
    if (t < 0) continue;
    positions[t * 3] = m.positions[v * 3];
    positions[t * 3 + 1] = m.positions[v * 3 + 1];
    positions[t * 3 + 2] = m.positions[v * 3 + 2];
  }
  const nc = new Uint32Array(corners.length);
  for (let c = 0; c < corners.length; c++) nc[c] = map[corners[c]];
  const attrs = m.attrs.map((a) => {
    if (a.domain !== "vertex") return a;
    const data = new Float32Array(k * a.size);
    for (let v = 0; v < nv; v++) if (map[v] >= 0) for (let q = 0; q < a.size; q++) data[map[v] * a.size + q] = a.data[v * a.size + q];
    return { ...a, data };
  });
  const out = { ...m, positions, corners: nc, attrs };
  Object.defineProperty(out, "vertexMap", { value: map, enumerable: false });
  return out;
}

/**
 * Concatenates meshes. Attributes are matched by name; a mesh without an attribute gets default values. Material
 * indices are kept (callers that merge material slots remap them first).
 */
export function concatMeshes(list) {
  const layout = [];
  for (const m of list) for (const a of m.attrs) if (!layout.some((l) => l.name === a.name)) layout.push({ name: a.name, kind: a.kind, domain: a.domain, size: a.size });
  let nv = 0;
  let nf = 0;
  let nc = 0;
  for (const m of list) {
    nv += vertexCount(m);
    nf += faceCount(m);
    nc += m.corners.length;
  }
  const out = {
    positions: new Float32Array(nv * 3),
    faceStart: new Uint32Array(nf + 1),
    corners: new Uint32Array(nc),
    faceMat: new Uint16Array(nf),
    faceSmooth: new Uint8Array(nf),
    crease: new Float32Array(nc),
    seam: new Uint8Array(nc),
    sharp: new Uint8Array(nc),
    attrs: layout.map((l) => ({ ...l, data: new Float32Array((l.domain === "vertex" ? nv : nc) * l.size) })),
  };
  let ov = 0;
  let of = 0;
  let oc = 0;
  for (const m of list) {
    const mv = vertexCount(m);
    const mf = faceCount(m);
    const mc = m.corners.length;
    out.positions.set(m.positions, ov * 3);
    for (let f = 0; f < mf; f++) out.faceStart[of + f] = m.faceStart[f] + oc;
    for (let c = 0; c < mc; c++) out.corners[oc + c] = m.corners[c] + ov;
    out.faceMat.set(m.faceMat, of);
    out.faceSmooth.set(m.faceSmooth, of);
    out.crease.set(m.crease, oc);
    out.seam.set(m.seam, oc);
    out.sharp.set(m.sharp, oc);
    for (const a of out.attrs) {
      const src = m.attrs.find((x) => x.name === a.name && x.size === a.size && x.domain === a.domain);
      const base = (a.domain === "vertex" ? ov : oc) * a.size;
      const n = (a.domain === "vertex" ? mv : mc) * a.size;
      if (src) a.data.set(src.data, base);
      else if (a.kind === "color") for (let i = base + 3; i < base + n; i += 4) a.data[i] = 1;
    }
    ov += mv;
    of += mf;
    oc += mc;
  }
  out.faceStart[nf] = nc;
  return out;
}

// ------------------------------------------------------------------------------------------------ geometry helpers

/** Newell normal of face f (unnormalized, length = 2 * area for planar faces) into out[o..o+2]. */
export function faceNormalInto(m, f, out, o = 0) {
  const p = m.positions;
  const s = m.faceStart[f];
  const e = m.faceStart[f + 1];
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let c = s; c < e; c++) {
    const a = m.corners[c] * 3;
    const b = m.corners[c + 1 < e ? c + 1 : s] * 3;
    nx += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]);
    ny += (p[a + 2] - p[b + 2]) * (p[a] + p[b]);
    nz += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
  }
  out[o] = nx;
  out[o + 1] = ny;
  out[o + 2] = nz;
  return out;
}

/** Unit normal of face f as [x, y, z] ([0, 0, 0] for a degenerate face). */
export function faceNormal(m, f) {
  const n = faceNormalInto(m, f, [0, 0, 0]);
  const l = Math.hypot(n[0], n[1], n[2]);
  return l > 1e-20 ? [n[0] / l, n[1] / l, n[2] / l] : [0, 0, 0];
}

export function faceCenter(m, f) {
  const p = m.positions;
  const s = m.faceStart[f];
  const e = m.faceStart[f + 1];
  let x = 0;
  let y = 0;
  let z = 0;
  for (let c = s; c < e; c++) {
    const v = m.corners[c] * 3;
    x += p[v];
    y += p[v + 1];
    z += p[v + 2];
  }
  const k = 1 / (e - s);
  return [x * k, y * k, z * k];
}

/** Signed volume of a closed mesh (positive when faces point outward). */
export function signedVolume(m) {
  const p = m.positions;
  const nf = faceCount(m);
  let vol = 0;
  for (let f = 0; f < nf; f++) {
    const s = m.faceStart[f];
    const e = m.faceStart[f + 1];
    const a = m.corners[s] * 3;
    for (let c = s + 1; c < e - 1; c++) {
      const b = m.corners[c] * 3;
      const d = m.corners[c + 1] * 3;
      vol +=
        p[a] * (p[b + 1] * p[d + 2] - p[b + 2] * p[d + 1]) -
        p[a + 1] * (p[b] * p[d + 2] - p[b + 2] * p[d]) +
        p[a + 2] * (p[b] * p[d + 1] - p[b + 1] * p[d]);
    }
  }
  return vol / 6;
}

/** Total surface area. */
export function surfaceArea(m) {
  const n = [0, 0, 0];
  let a = 0;
  for (let f = 0; f < faceCount(m); f++) {
    faceNormalInto(m, f, n);
    a += Math.hypot(n[0], n[1], n[2]) / 2;
  }
  return a;
}

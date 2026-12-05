// PLY (ASCII, binary little and big endian): reader and writer (docs/concepts/world-studio.md §9). Pure.
//
//   readPly(bytes, { name, limits, timeLimit }) → { scene, report }
//       vertices (x, y, z, normals, UVs as u/v, s/t or texture_u/texture_v, colors red/green/blue/alpha) and faces
//       (vertex_indices or vertex_index lists, n-gons kept). A file without faces is a point cloud: a mesh with
//       vertices and no faces, colors kept in the mesh body's PCOL section (u8 RGBA per vertex).
//   writePly(scene, { name, ascii, matrix, report }) → { files: [name.ply], report }
//       one mesh in world space; vertices split where normals, UVs or colors differ per corner.
import { FormatError, Report, Clock, limitsOf, plural, toBytes, decodeText, baseName, fileSafe, mulMat } from "./common.js";
import { emptyScene, irNode, polygonsToMesh, flattenScene, transformMesh, concatMeshData, cornerNormalsOf, splitCorners } from "./interchange.js";

const TYPES = {
  char: [1, "getInt8"], int8: [1, "getInt8"], uchar: [1, "getUint8"], uint8: [1, "getUint8"],
  short: [2, "getInt16"], int16: [2, "getInt16"], ushort: [2, "getUint16"], uint16: [2, "getUint16"],
  int: [4, "getInt32"], int32: [4, "getInt32"], uint: [4, "getUint32"], uint32: [4, "getUint32"],
  float: [4, "getFloat32"], float32: [4, "getFloat32"], double: [8, "getFloat64"], float64: [8, "getFloat64"],
};
const MAX_FACE = 65535;

function parseHeader(bytes, limits) {
  const head = decodeText(bytes.subarray(0, Math.min(bytes.length, 65536)));
  if (!/^ply\r?\n/.test(head)) throw new FormatError("This is not a PLY file (it does not start with “ply”).", "format");
  const end = head.search(/end_header\r?\n/);
  if (end < 0) throw new FormatError("The PLY header has no end_header line.", "format");
  const headerBytes = new TextEncoder().encode(head.slice(0, end)).length + head.slice(end).match(/^end_header\r?\n/)[0].length;
  let format = null;
  const elements = [];
  for (const raw of head.slice(0, end).split(/\r?\n/).slice(1)) {
    const t = raw.trim().split(/\s+/);
    if (!t[0] || t[0] === "comment" || t[0] === "obj_info") continue;
    if (t[0] === "format") {
      if (!["ascii", "binary_little_endian", "binary_big_endian"].includes(t[1]) || t[2] !== "1.0") throw new FormatError(`PLY format “${t.slice(1).join(" ")}” is not supported.`, "format");
      format = t[1];
    } else if (t[0] === "element") {
      const count = Number(t[2]);
      if (!Number.isInteger(count) || count < 0) throw new FormatError(`The element “${t[1]}” has an invalid count.`, "format");
      if (count > limits.corners) throw new FormatError(`The element “${t[1]}” has ${count} entries; at most ${limits.corners} are supported.`, "limit");
      elements.push({ name: t[1], count, props: [] });
    } else if (t[0] === "property") {
      const el = elements[elements.length - 1];
      if (!el) throw new FormatError("A PLY property appears before any element.", "format");
      if (t[1] === "list") {
        if (!TYPES[t[2]] || !TYPES[t[3]] || !t[4]) throw new FormatError(`The list property “${t[4]}” has an unknown type.`, "format");
        el.props.push({ name: t[4], list: true, countType: t[2], type: t[3] });
      } else {
        if (!TYPES[t[1]] || !t[2]) throw new FormatError(`The property “${t[2]}” has an unknown type “${t[1]}”.`, "format");
        el.props.push({ name: t[2], type: t[1] });
      }
    } else throw new FormatError(`Unknown PLY header line “${raw.slice(0, 80)}”.`, "format");
  }
  if (!format) throw new FormatError("The PLY header has no format line.", "format");
  return { format, elements, headerBytes };
}

/** Reads a PLY file. */
export function readPly(input, o = {}) {
  const bytes = toBytes(input);
  const limits = limitsOf(o.limits);
  const report = o.report || new Report("PLY");
  const clock = o.clock || new Clock(o.timeLimit ?? limits.timeMs);
  if (bytes.length > limits.fileBytes) throw new FormatError(`The file is larger than ${Math.round(limits.fileBytes / 1048576)} MiB.`, "limit");
  const { format, elements, headerBytes } = parseHeader(bytes, limits);
  const vEl = elements.find((e) => e.name === "vertex");
  if (!vEl || !vEl.count) throw new FormatError("The PLY file has no vertices.", "empty");
  if (vEl.count > limits.vertices) throw new FormatError(`The file has ${vEl.count} vertices; at most ${limits.vertices} are supported.`, "limit");
  const V = vEl.count;
  const pi = (names) => vEl.props.findIndex((p) => !p.list && names.includes(p.name));
  const ix = [pi(["x"]), pi(["y"]), pi(["z"])];
  if (ix.some((i) => i < 0)) throw new FormatError("The vertices have no x, y and z.", "format");
  const inx = [pi(["nx"]), pi(["ny"]), pi(["nz"])];
  const iuv = [pi(["u", "s", "texture_u", "texture_s"]), pi(["v", "t", "texture_v", "texture_t"])];
  const icol = [pi(["red", "r", "diffuse_red"]), pi(["green", "g", "diffuse_green"]), pi(["blue", "b", "diffuse_blue"]), pi(["alpha", "a"])];
  const hasN = inx.every((i) => i >= 0);
  const hasUv = iuv.every((i) => i >= 0);
  const hasCol = icol.slice(0, 3).every((i) => i >= 0);
  const positions = new Float32Array(V * 3);
  const normals = hasN ? new Float32Array(V * 3) : null;
  const uvs = hasUv ? new Float32Array(V * 2) : null;
  const colors = hasCol ? new Float32Array(V * 4).fill(1) : null;
  const colScale = (p) => (p && /int|char|short/.test(p.type) ? (TYPES[p.type][0] === 1 ? 255 : TYPES[p.type][0] === 2 ? 65535 : 4294967295) : 1);
  const cs = icol.map((i) => colScale(vEl.props[i]));
  const faceSizes = [];
  const corners = [];
  const store = (el, row, vals) => {
    if (el === vEl) {
      for (let k = 0; k < 3; k++) {
        const v = vals[ix[k]];
        if (!Number.isFinite(v)) throw new FormatError(`Vertex ${row} has a coordinate that is not a number.`, "value");
        positions[row * 3 + k] = v;
      }
      if (normals) for (let k = 0; k < 3; k++) normals[row * 3 + k] = vals[inx[k]];
      if (uvs) (uvs[row * 2] = vals[iuv[0]]), (uvs[row * 2 + 1] = vals[iuv[1]]);
      if (colors) for (let k = 0; k < 4; k++) if (icol[k] >= 0) colors[row * 4 + k] = vals[icol[k]] / cs[k];
    } else if (el.name === "face") {
      const list = vals[el.faceProp];
      if (!list || list.length < 3) return;
      for (const v of list) if (!Number.isInteger(v) || v < 0 || v >= V) throw new FormatError(`Face ${row} uses vertex ${v}, which does not exist.`, "index");
      faceSizes.push(list.length);
      for (const v of list) corners.push(v);
      if (corners.length > limits.corners) throw new FormatError(`The file has more than ${limits.corners} face corners.`, "limit");
    }
  };
  for (const el of elements) if (el.name === "face") el.faceProp = el.props.findIndex((p) => p.list && (p.name === "vertex_indices" || p.name === "vertex_index"));
  const fEl = elements.find((e) => e.name === "face");
  if (fEl && fEl.count > limits.facesPerMesh) throw new FormatError(`The file has ${fEl.count} faces; a mesh can have at most ${limits.facesPerMesh}.`, "limit");
  if (format === "ascii") readAsciiBody(bytes, headerBytes, elements, store, clock);
  else readBinaryBody(bytes, headerBytes, elements, store, clock, format === "binary_little_endian");
  const others = elements.filter((e) => e !== vEl && e.name !== "face" && e.count).map((e) => e.name);
  if (others.length) report.drop(`PLY elements ${others.map((x) => `“${x}”`).join(", ")} were not imported.`);
  const ir = emptyScene();
  const nm = baseName(o.name) || "PLY";
  let data;
  if (!faceSizes.length) {
    const extra = colors ? [{ tag: "PCOL", bytes: Uint8Array.from(colors, (x) => Math.round(Math.max(0, Math.min(1, x)) * 255)) }] : [];
    data = { positions, faceSizes: new Uint32Array(0), corners: new Uint32Array(0), uvs: [], colors: [], faceMats: null, faceSmooth: null, edgeCrease: null, edgeSeam: null, edgeSharp: null, normals: null, extra };
    report.note(`A point cloud of ${plural(V, "point")} (shown as points).`);
  } else {
    const built = polygonsToMesh(
      { positions, faceSizes: Uint32Array.from(faceSizes), corners: Uint32Array.from(corners), smooth: !!normals, normals, uvs: uvs ? [{ name: "UVMap", data: uvs }] : [], colors: colors ? [{ name: "Col", data: colors }] : [] },
      { weld: false, clock },
    );
    if (built.dropped) report.warn(`${plural(built.dropped, "degenerate face")} were removed.`);
    data = built.data;
  }
  const mesh = ir.meshes.push({ name: nm, data, mats: [] }) - 1;
  ir.nodes.push(irNode(nm, { mesh, mats: [] }));
  ir.scenes.push({ name: "Scene", nodes: [0] });
  report.stats = { vertices: V, faces: data.faceSizes.length };
  return { scene: ir, report };
}

function readAsciiBody(bytes, start, elements, store, clock) {
  const text = decodeText(bytes.subarray(start));
  const tok = text.split(/\s+/);
  let t = tok[0] === "" ? 1 : 0;
  const next = () => {
    if (t >= tok.length || tok[t] === "") throw new FormatError("The PLY data ends early.", "truncated");
    const v = Number(tok[t++]);
    if (Number.isNaN(v)) throw new FormatError(`“${tok[t - 1].slice(0, 20)}” is not a number.`, "value");
    return v;
  };
  for (const el of elements) {
    if (el.count * Math.max(1, el.props.length) > tok.length - t + 1) throw new FormatError(`The PLY data is too short for ${el.count} ${el.name} entries.`, "truncated");
    for (let row = 0; row < el.count; row++) {
      clock.tick();
      const vals = el.props.map((p) => {
        if (!p.list) return next();
        const n = next();
        if (!Number.isInteger(n) || n < 0 || n > MAX_FACE) throw new FormatError(`A list in “${el.name}” has an invalid length.`, "value");
        const out = new Array(n);
        for (let k = 0; k < n; k++) out[k] = next();
        return out;
      });
      store(el, row, vals);
    }
  }
}

function readBinaryBody(bytes, start, elements, store, clock, le) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = start;
  const read = (type) => {
    const [n, g] = TYPES[type];
    if (o + n > bytes.length) throw new FormatError("The PLY data ends early.", "truncated");
    const v = dv[g](o, le);
    o += n;
    return v;
  };
  for (const el of elements) {
    const rowMin = el.props.reduce((s, p) => s + TYPES[p.list ? p.countType : p.type][0], 0);
    if (el.count * rowMin > bytes.length - o) throw new FormatError(`The PLY data is too short for ${el.count} ${el.name} entries.`, "truncated");
    for (let row = 0; row < el.count; row++) {
      clock.tick();
      const vals = el.props.map((p) => {
        if (!p.list) return read(p.type);
        const n = read(p.countType);
        if (!Number.isInteger(n) || n < 0 || n > MAX_FACE) throw new FormatError(`A list in “${el.name}” has an invalid length.`, "value");
        if (o + n * TYPES[p.type][0] > bytes.length) throw new FormatError("The PLY data ends early.", "truncated");
        const out = new Array(n);
        for (let k = 0; k < n; k++) out[k] = read(p.type);
        return out;
      });
      store(el, row, vals);
    }
  }
}

/** Writes the meshes of a scene as one PLY mesh (or a point cloud). */
export function writePly(ir, { name = "scene", ascii = false, matrix = null, report = new Report("PLY"), clock = new Clock() } = {}) {
  const parts = flattenScene(ir).map((it) => transformMesh(it.mesh.data, matrix ? mulMat(matrix, it.matrix) : it.matrix));
  if (!parts.length) throw new FormatError("There is no mesh to write.", "empty");
  const withFaces = parts.filter((p) => p.faceSizes.length);
  let V;
  let pos;
  let nrm = null;
  let uv = null;
  let col = null;
  let faces = [];
  if (!withFaces.length) {
    pos = concatF32(parts.map((p) => p.positions));
    V = pos.length / 3;
    const pc = parts.map((p) => (p.extra || []).find((x) => x.tag === "PCOL")?.bytes);
    if (pc.every((x, i) => x && x.length === (parts[i].positions.length / 3) * 4)) col = concatU8(pc);
  } else {
    if (withFaces.length < parts.length) report.drop("Point clouds mixed with meshes were not written.");
    const d = concatMeshData(withFaces.map((p) => ({ ...p, normals: cornerNormalsOf(p) })));
    if ((d.uvs?.length || 0) > 1) report.drop("PLY holds one UV set; extra UV sets were not written.");
    const attrs = [{ data: d.normals, size: 3 }];
    if (d.uvs?.[0]) attrs.push({ data: d.uvs[0].data, size: 2 });
    if (d.colors?.[0]) attrs.push({ data: d.colors[0].data, size: 4 });
    const split = splitCorners(d.corners, attrs, clock);
    V = split.count;
    const gather = (data, size, perVertex) => {
      const out = new Float32Array(V * size);
      for (let v = 0; v < V; v++) {
        const s = perVertex ? d.corners[split.source[v]] : split.source[v];
        for (let k = 0; k < size; k++) out[v * size + k] = data[s * size + k];
      }
      return out;
    };
    pos = gather(d.positions, 3, true);
    nrm = gather(d.normals, 3, false);
    if (d.uvs?.[0]) uv = gather(d.uvs[0].data, 2, false);
    if (d.colors?.[0]) col = Uint8Array.from(gather(d.colors[0].data, 4, false), (x) => Math.round(Math.max(0, Math.min(1, x)) * 255));
    let base = 0;
    for (let f = 0; f < d.faceSizes.length; f++) {
      const n = d.faceSizes[f];
      faces.push(Array.from({ length: n }, (_, k) => split.ofCorner[base + k]));
      base += n;
    }
  }
  const header = ["ply", `format ${ascii ? "ascii" : "binary_little_endian"} 1.0`, "comment Written by OpenFini", `element vertex ${V}`, "property float x", "property float y", "property float z"];
  if (nrm) header.push("property float nx", "property float ny", "property float nz");
  if (uv) header.push("property float s", "property float t");
  if (col) header.push("property uchar red", "property uchar green", "property uchar blue", "property uchar alpha");
  if (faces.length) header.push(`element face ${faces.length}`, "property list uchar uint vertex_indices");
  header.push("end_header", "");
  const head = new TextEncoder().encode(header.join("\n"));
  let body;
  if (ascii) {
    const lines = [];
    const f = (x) => String(Math.round(x * 1e6) / 1e6 || 0);
    for (let v = 0; v < V; v++) {
      const row = [f(pos[v * 3]), f(pos[v * 3 + 1]), f(pos[v * 3 + 2])];
      if (nrm) row.push(f(nrm[v * 3]), f(nrm[v * 3 + 1]), f(nrm[v * 3 + 2]));
      if (uv) row.push(f(uv[v * 2]), f(uv[v * 2 + 1]));
      if (col) row.push(col[v * 4], col[v * 4 + 1], col[v * 4 + 2], col[v * 4 + 3]);
      lines.push(row.join(" "));
    }
    for (const fc of faces) {
      if (fc.length > 255) throw new FormatError("A face has more than 255 corners, which PLY lists cannot hold here.", "limit");
      lines.push(`${fc.length} ${fc.join(" ")}`);
    }
    body = new TextEncoder().encode(lines.join("\n") + "\n");
  } else {
    const per = 12 + (nrm ? 12 : 0) + (uv ? 8 : 0) + (col ? 4 : 0);
    const size = V * per + faces.reduce((s, fc) => s + 1 + 4 * fc.length, 0);
    body = new Uint8Array(size);
    const dv = new DataView(body.buffer);
    let o = 0;
    for (let v = 0; v < V; v++) {
      for (let k = 0; k < 3; k++) (dv.setFloat32(o, pos[v * 3 + k], true), (o += 4));
      if (nrm) for (let k = 0; k < 3; k++) (dv.setFloat32(o, nrm[v * 3 + k], true), (o += 4));
      if (uv) for (let k = 0; k < 2; k++) (dv.setFloat32(o, uv[v * 2 + k], true), (o += 4));
      if (col) for (let k = 0; k < 4; k++) body[o++] = col[v * 4 + k];
    }
    for (const fc of faces) {
      if (fc.length > 255) throw new FormatError("A face has more than 255 corners, which PLY lists cannot hold here.", "limit");
      body[o++] = fc.length;
      for (const i of fc) (dv.setUint32(o, i, true), (o += 4));
    }
  }
  const bytes = new Uint8Array(head.length + body.length);
  bytes.set(head);
  bytes.set(body, head.length);
  if (ir.materials?.length) report.drop("PLY holds no materials or textures.");
  report.stats = { ...report.stats, vertices: V, faces: faces.length, bytes: bytes.length };
  return { files: [{ name: `${fileSafe(baseName(name), "scene")}.ply`, bytes, mime: "application/x-ply" }], report };
}

const concatF32 = (list) => {
  const out = new Float32Array(list.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of list) (out.set(a, o), (o += a.length));
  return out;
};
const concatU8 = (list) => {
  const out = new Uint8Array(list.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of list) (out.set(a, o), (o += a.length));
  return out;
};

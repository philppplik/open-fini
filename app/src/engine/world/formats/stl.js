// STL (binary and ASCII): reader and writer (docs/concepts/world-studio.md §9). Pure.
//
//   readStl(bytes, { name, limits, timeLimit }) → { scene, report }
//       triangles welded into one mesh per solid (ASCII files may hold several); flat shading. Units and the up axis
//       are converted by import.js (STL defaults: millimeters, +Z up).
//   writeStl(scene, { name, ascii, matrix, report }) → { files: [name.stl], report }
//       every mesh of the scene in world space, triangulated, one solid; the report says whether the result is
//       watertight (closed and manifold), which 3D printing needs.
import { FormatError, Report, Clock, limitsOf, finite, plural, toBytes, decodeText, baseName, fileSafe, mulMat } from "./common.js";
import { emptyScene, irNode, polygonsToMesh, flattenScene, transformMesh, triangulateCorners, concatMeshData } from "./interchange.js";
import { fromMeshData } from "../mesh/ofwm.js";
import { checkManifold } from "../mesh/halfedge.js";
import { weldPositions } from "./common.js";

/** True when the bytes are a binary STL (the size matches the triangle count in the header). */
export function isBinaryStl(b) {
  if (b.length < 84) return false;
  const n = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(80, true);
  return 84 + n * 50 === b.length;
}

/** Reads an STL file. */
export function readStl(input, o = {}) {
  const bytes = toBytes(input);
  const limits = limitsOf(o.limits);
  const report = o.report || new Report("STL");
  const clock = o.clock || new Clock(o.timeLimit ?? limits.timeMs);
  if (bytes.length > limits.fileBytes) throw new FormatError(`The file is larger than ${Math.round(limits.fileBytes / 1048576)} MiB.`, "limit");
  const solids = isBinaryStl(bytes) ? [readBinary(bytes, limits, clock)] : readAscii(bytes, limits, clock, o.name);
  const ir = emptyScene();
  const roots = [];
  for (const s of solids) {
    const T = s.tris.length / 9;
    if (!T) continue;
    const built = polygonsToMesh({ positions: s.tris, faceSizes: new Uint32Array(T).fill(3), corners: Uint32Array.from({ length: T * 3 }, (_, i) => i) }, { weld: true, clock });
    if (built.dropped) report.warn(`${plural(built.dropped, "degenerate triangle")} were removed.`);
    if (!built.data.faceSizes.length) continue;
    const mesh = ir.meshes.push({ name: s.name, data: built.data, mats: [] }) - 1;
    roots.push(ir.nodes.push(irNode(s.name, { mesh, mats: [] })) - 1);
  }
  if (!roots.length) throw new FormatError("The STL file has no triangles.", "empty");
  ir.scenes.push({ name: "Scene", nodes: roots });
  report.stats = { meshes: ir.meshes.length, faces: ir.meshes.reduce((n, m) => n + m.data.faceSizes.length, 0) };
  return { scene: ir, report };
}

function readBinary(b, limits, clock) {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = dv.getUint32(80, true);
  if (n > limits.facesPerMesh) throw new FormatError(`The file has ${n} triangles; a mesh can have at most ${limits.facesPerMesh}.`, "limit");
  const tris = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) {
    clock.tick();
    const o = 84 + t * 50 + 12;
    for (let k = 0; k < 9; k++) {
      const v = dv.getFloat32(o + k * 4, true);
      if (!Number.isFinite(v)) throw new FormatError(`Triangle ${t + 1} has a coordinate that is not a number.`, "value");
      tris[t * 9 + k] = v;
    }
  }
  let name = decodeText(b.subarray(0, 80)).replace(/\0[\s\S]*$/, "").trim();
  if (/^solid\b/i.test(name)) name = name.slice(5).trim();
  return { name: name.slice(0, 256) || "STL", tris };
}

function readAscii(b, limits, clock, fileName) {
  const text = decodeText(b);
  if (!/^\s*solid\b/i.test(text)) throw new FormatError("This is not an STL file (neither binary nor ASCII “solid”).", "format");
  const solids = [];
  let cur = null;
  let verts = [];
  let total = 0;
  const re = /([A-Za-z_]+)([^\n]*)/g;
  let m;
  let lines = 0;
  while ((m = re.exec(text))) {
    clock.tick();
    if (++lines > 4 * limits.facesPerDocument) throw new FormatError("The file is too large.", "limit");
    const key = m[1].toLowerCase();
    const rest = m[2].trim();
    if (key === "solid") {
      cur = { name: rest.slice(0, 256) || baseName(fileName) || "STL", list: [] };
      solids.push(cur);
    } else if (key === "vertex") {
      const n = rest.split(/\s+/).map(Number);
      if (n.length < 3 || !n.slice(0, 3).every(finite)) throw new FormatError(`Line ${lines}: a vertex needs three numbers.`, "value");
      verts.push(n[0], n[1], n[2]);
    } else if (key === "endloop") {
      if (!cur) throw new FormatError("A facet appears outside a solid.", "format");
      const nv = verts.length / 3;
      for (let k = 1; k + 1 < nv; k++) {
        // polygons with more than three vertices are fanned
        cur.list.push(verts[0], verts[1], verts[2], verts[k * 3], verts[k * 3 + 1], verts[k * 3 + 2], verts[k * 3 + 3], verts[k * 3 + 4], verts[k * 3 + 5]);
        if (++total > limits.facesPerDocument) throw new FormatError(`The file has more than ${limits.facesPerDocument} triangles.`, "limit");
      }
      verts = [];
    } else if (key === "endsolid") cur = null;
  }
  return solids.map((s) => ({ name: s.name, tris: Float32Array.from(s.list) }));
}

/** Writes the meshes of a scene as one STL solid. */
export function writeStl(ir, { name = "scene", ascii = false, matrix = null, report = new Report("STL"), clock = new Clock() } = {}) {
  const parts = [];
  for (const it of flattenScene(ir)) {
    if (!it.mesh.data.faceSizes.length) continue;
    parts.push(transformMesh({ ...it.mesh.data, normals: null, uvs: [], colors: [] }, matrix ? mulMat(matrix, it.matrix) : it.matrix));
  }
  if (!parts.length) throw new FormatError("There is no mesh to write.", "empty");
  const d = concatMeshData(parts.map((p) => ({ ...p, normals: null, faceSmooth: null, faceMats: null })));
  d.normals = null;
  const { tris } = triangulateCorners(d, clock);
  const T = tris.length / 3;
  const p = d.positions;
  const normal = (t) => {
    const a = d.corners[tris[t * 3]] * 3;
    const b = d.corners[tris[t * 3 + 1]] * 3;
    const c = d.corners[tris[t * 3 + 2]] * 3;
    const ux = p[b] - p[a];
    const uy = p[b + 1] - p[a + 1];
    const uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a];
    const vy = p[c + 1] - p[a + 1];
    const vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    return [nx / l, ny / l, nz / l];
  };
  const solid = fileSafe(baseName(name), "OpenFini");
  let bytes;
  if (ascii) {
    const f = (x) => (Object.is(x, -0) ? 0 : x).toExponential(6);
    const out = [`solid ${solid}`];
    for (let t = 0; t < T; t++) {
      out.push(`  facet normal ${normal(t).map(f).join(" ")}`, "    outer loop");
      for (let k = 0; k < 3; k++) {
        const v = d.corners[tris[t * 3 + k]] * 3;
        out.push(`      vertex ${f(p[v])} ${f(p[v + 1])} ${f(p[v + 2])}`);
      }
      out.push("    endloop", "  endfacet");
    }
    out.push(`endsolid ${solid}`);
    bytes = new TextEncoder().encode(out.join("\n") + "\n");
  } else {
    bytes = new Uint8Array(84 + T * 50);
    const head = new TextEncoder().encode(`OpenFini STL ${solid}`.slice(0, 79));
    bytes.set(head);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(80, T, true);
    for (let t = 0; t < T; t++) {
      const o = 84 + t * 50;
      const n = normal(t);
      for (let k = 0; k < 3; k++) dv.setFloat32(o + k * 4, n[k], true);
      for (let k = 0; k < 3; k++) {
        const v = d.corners[tris[t * 3 + k]] * 3;
        dv.setFloat32(o + 12 + k * 12, p[v], true);
        dv.setFloat32(o + 16 + k * 12, p[v + 1], true);
        dv.setFloat32(o + 20 + k * 12, p[v + 2], true);
      }
    }
  }
  const tight = watertight(d);
  if (!tight.ok) report.warn(`The mesh is not watertight (${tight.text}); 3D printing software may refuse or repair it.`);
  if (ir.materials?.length) report.drop("STL holds no materials, colors or UVs.");
  report.stats = { ...report.stats, triangles: T, watertight: tight.ok, bytes: bytes.length };
  return { files: [{ name: `${solid}.stl`, bytes, mime: "model/stl" }], report };
}

/** Whether welded geometry is closed and manifold (the print check of the STL export). */
export function watertight(d) {
  const w = weldPositions(d.positions);
  const corners = Uint32Array.from(d.corners, (c) => w.remap[c]);
  let ok = true;
  const sizes = [];
  const cs = [];
  let base = 0;
  for (let f = 0; f < d.faceSizes.length; f++) {
    const n = d.faceSizes[f];
    const set = new Set(corners.subarray(base, base + n));
    if (set.size === n) {
      sizes.push(n);
      for (let k = 0; k < n; k++) cs.push(corners[base + k]);
    }
    base += n;
  }
  const m = fromMeshData({ positions: w.positions, faceSizes: Uint32Array.from(sizes), corners: Uint32Array.from(cs), uvs: [], colors: [] });
  const c = checkManifold(m);
  ok = c.closed && c.manifold && c.oriented;
  const why = [];
  if (c.boundaryEdges) why.push(plural(c.boundaryEdges, "open edge"));
  if (c.nonManifoldEdges.length) why.push(plural(c.nonManifoldEdges.length, "non-manifold edge"));
  if (c.flippedEdges.length) why.push(plural(c.flippedEdges.length, "flipped edge"));
  if (c.nonManifoldVertices.length) why.push(plural(c.nonManifoldVertices.length, "non-manifold vertex", "non-manifold vertices"));
  return { ok, text: why.join(", "), check: c };
}

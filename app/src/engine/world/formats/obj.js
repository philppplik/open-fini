// Wavefront OBJ (+ MTL): reader and writer (docs/concepts/world-studio.md §9). Pure.
//
//   readObj(bytes, { name, resolve, limits, timeLimit }) → Promise<{ scene, report }>
//       objects (`o`) and groups (`g`) become one mesh node each; n-gons are kept; UVs, normals (custom split normals),
//       vertex colors (`v x y z r g b`), smoothing groups and materials (`usemtl`, `mtllib` through `resolve`) are read.
//       Lines (`l`), points (`p`), curves and surfaces are skipped and reported.
//   writeObj(scene, { name, report }) → { files: [name.obj, name.mtl, images…], report }
//       one `o` per mesh node in world space (OBJ has no hierarchy), n-gons kept, MTL with the PBR extensions.
import { FormatError, Report, Clock, limitsOf, finite, plural, toBytes, decodeText, safePath, dirOf, baseName, fileSafe, fetchResource, checkImage, IMAGE_EXT, mulMat } from "./common.js";
import { emptyScene, irNode, polygonsToMesh, flattenScene, transformMesh, cornerNormalsOf } from "./interchange.js";
import { parseMtl, writeMtl } from "./mtl.js";

const IGNORED = new Set(["l", "p", "curv", "curv2", "surf", "cstype", "deg", "bmat", "step", "parm", "trim", "hole", "scrv", "sp", "end", "con", "mg", "lod", "shadow_obj", "trace_obj", "ctech", "stech", "bevel", "c_interp", "d_interp", "vp", "maplib", "usemap"]);

/** Reads an OBJ file (and its MTL libraries and textures through `resolve`). */
export async function readObj(input, o = {}) {
  const bytes = toBytes(input);
  const limits = limitsOf(o.limits);
  const report = o.report || new Report("OBJ");
  const clock = o.clock || new Clock(o.timeLimit ?? limits.timeMs);
  if (bytes.length > limits.fileBytes) throw new FormatError(`The file is larger than ${Math.round(limits.fileBytes / 1048576)} MiB.`, "limit");
  const text = decodeText(bytes);
  const pos = [];
  const col = [];
  const uv = [];
  const nrm = [];
  let anyColor = false;
  const groups = [];
  let group = null;
  let objName = "";
  let mtl = null;
  let smooth = false;
  const libs = [];
  const skipped = new Set();
  let faces = 0;
  const startGroup = (name) => {
    group = { name, faces: [], sizes: [], v: [], t: [], n: [], mats: [], smooth: [], matNames: [] };
    groups.push(group);
  };
  const vCount = () => pos.length / 3;
  const ref = (s, count, line, what) => {
    if (s === "" || s === undefined) return -1;
    const k = Number(s);
    if (!Number.isInteger(k) || k === 0) throw new FormatError(`Line ${line}: “${s}” is not a valid ${what} index.`, "index");
    const i = k < 0 ? count + k : k - 1;
    if (i < 0 || i >= count) throw new FormatError(`Line ${line}: the ${what} index ${k} is out of range.`, "index");
    return i;
  };
  let lineNo = 0;
  let start = 0;
  while (start <= text.length) {
    let end = text.indexOf("\n", start);
    if (end < 0) end = text.length;
    lineNo++;
    if (end - start > limits.textLineBytes) throw new FormatError(`Line ${lineNo} is longer than ${limits.textLineBytes} characters.`, "limit");
    let line = text.slice(start, end);
    start = end + 1;
    clock.tick();
    const hash = line.indexOf("#");
    if (hash >= 0) line = line.slice(0, hash);
    line = line.trim();
    if (!line) continue;
    while (line.endsWith("\\") && start < text.length) {
      let e2 = text.indexOf("\n", start);
      if (e2 < 0) e2 = text.length;
      line = line.slice(0, -1) + " " + text.slice(start, e2).trim();
      start = e2 + 1;
    }
    const sp = line.search(/\s/);
    const key = sp < 0 ? line : line.slice(0, sp);
    const rest = sp < 0 ? "" : line.slice(sp + 1).trim();
    switch (key) {
      case "v": {
        const n = rest.split(/\s+/).map(Number);
        if (n.length < 3 || !n.slice(0, 3).every(finite)) throw new FormatError(`Line ${lineNo}: a vertex needs three numbers.`, "value");
        if (pos.length / 3 >= limits.vertices) throw new FormatError(`The file has more than ${limits.vertices} vertices.`, "limit");
        pos.push(n[0], n[1], n[2]);
        if (n.length >= 6 && n.slice(3, 6).every(finite)) {
          anyColor = true;
          col.push(n[3], n[4], n[5]);
        } else col.push(1, 1, 1);
        break;
      }
      case "vt": {
        const n = rest.split(/\s+/).map(Number);
        if (!finite(n[0])) throw new FormatError(`Line ${lineNo}: a texture coordinate needs numbers.`, "value");
        if (uv.length / 2 >= limits.corners) throw new FormatError("Too many texture coordinates.", "limit");
        uv.push(n[0], finite(n[1]) ? n[1] : 0);
        break;
      }
      case "vn": {
        const n = rest.split(/\s+/).map(Number);
        if (n.length < 3 || !n.slice(0, 3).every(finite)) throw new FormatError(`Line ${lineNo}: a normal needs three numbers.`, "value");
        if (nrm.length / 3 >= limits.corners) throw new FormatError("Too many normals.", "limit");
        nrm.push(n[0], n[1], n[2]);
        break;
      }
      case "f": {
        const tok = rest.split(/\s+/);
        if (tok.length < 3) {
          skipped.add("faces with fewer than three corners");
          break;
        }
        if (tok.length > 65535) throw new FormatError(`Line ${lineNo}: a face has too many corners.`, "limit");
        if (!group) startGroup(objName || baseName(o.name) || "Object");
        if (++faces > limits.facesPerDocument) throw new FormatError(`The file has more than ${limits.facesPerDocument} faces.`, "limit");
        for (const t of tok) {
          const [a, b, c] = t.split("/");
          group.v.push(ref(a, vCount(), lineNo, "vertex"));
          group.t.push(ref(b, uv.length / 2, lineNo, "texture coordinate"));
          group.n.push(ref(c, nrm.length / 3, lineNo, "normal"));
        }
        if (group.v.length > limits.corners) throw new FormatError(`An object has more than ${limits.corners} corners.`, "limit");
        group.sizes.push(tok.length);
        let slot = group.matNames.indexOf(mtl);
        if (slot < 0) slot = group.matNames.push(mtl) - 1;
        group.mats.push(slot);
        group.smooth.push(smooth ? 1 : 0);
        break;
      }
      case "o":
        objName = rest.slice(0, 256);
        startGroup(objName || `Object ${groups.length + 1}`);
        break;
      case "g":
        startGroup(rest ? (objName && rest !== objName ? `${objName}/${rest}` : rest).slice(0, 256) : objName || `Group ${groups.length + 1}`);
        break;
      case "usemtl":
        mtl = rest || null;
        break;
      case "mtllib":
        libs.push(...rest.split(/\s+(?=\S+\.mtl\b)/i).filter(Boolean));
        break;
      case "s":
        smooth = !(rest === "off" || rest === "0");
        break;
      default:
        if (IGNORED.has(key)) skipped.add(key === "l" ? "lines" : key === "p" ? "points" : "curves and surfaces");
    }
  }
  for (const s of skipped) report.drop(`OBJ ${s} were not imported.`);

  const ir = emptyScene();
  // materials and their textures
  const base = dirOf(o.name || "");
  const matIndex = new Map();
  const imageIndex = new Map();
  const loadImage = async (file) => {
    const p = safePath(base, file);
    if (!p) {
      report.drop(`The texture path “${file.slice(0, 200)}” points outside the imported folder and was skipped.`);
      return null;
    }
    if (imageIndex.has(p)) return imageIndex.get(p);
    let res = null;
    const bytesOf = await fetchResource(o.resolve, p);
    if (!bytesOf) report.drop(`The texture “${p}” was not found.`);
    else
      try {
        const info = checkImage(bytesOf, limits, `The texture “${p}”`);
        const im = ir.images.push({ name: p.split("/").pop(), mime: info.mime, bytes: bytesOf, w: info.w, h: info.h }) - 1;
        res = ir.textures.push({ name: p.split("/").pop(), image: im, wrap: ["repeat", "repeat"], filter: "linear", mip: true }) - 1;
      } catch (e) {
        if (!(e instanceof FormatError)) throw e;
        report.drop(`${e.detail} It was skipped.`);
      }
    imageIndex.set(p, res);
    return res;
  };
  for (const lib of libs) {
    const p = safePath(base, lib);
    const data = p ? await fetchResource(o.resolve, p) : null;
    if (!data) {
      report.warn(`The material library “${lib.slice(0, 200)}” was not found; default materials are used.`);
      continue;
    }
    for (const m of parseMtl(decodeText(data), { report })) {
      if (matIndex.has(m.name)) continue;
      const maps = {};
      for (const [slot, map] of Object.entries(m.maps)) {
        if (slot === "roughness" || slot === "metallic") {
          report.drop(`The ${slot} map of “${m.name}” was not imported (glTF-style materials pack them into one texture).`);
          continue;
        }
        const t = await loadImage(map.file);
        if (t !== null) maps[slot] = { texture: t, uv: 0, ...(map.transform ? { transform: map.transform } : {}) };
      }
      matIndex.set(m.name, ir.materials.push({ name: m.name, pbr: m.pbr, maps, side: "front", blend: m.blend, alphaCutoff: 0.5 }) - 1);
    }
  }

  const root = [];
  for (const g of groups) {
    if (!g.sizes.length) continue;
    clock.check();
    const hasUv = g.t.some((x) => x >= 0);
    const hasN = g.n.length && g.n.every((x) => x >= 0);
    const C = g.v.length;
    const cornerUv = hasUv ? new Float32Array(C * 2) : null;
    const cornerN = hasN ? new Float32Array(C * 3) : null;
    for (let c = 0; c < C; c++) {
      if (cornerUv && g.t[c] >= 0) (cornerUv[c * 2] = uv[g.t[c] * 2]), (cornerUv[c * 2 + 1] = uv[g.t[c] * 2 + 1]);
      if (cornerN) (cornerN[c * 3] = nrm[g.n[c] * 3]), (cornerN[c * 3 + 1] = nrm[g.n[c] * 3 + 1]), (cornerN[c * 3 + 2] = nrm[g.n[c] * 3 + 2]);
    }
    // the vertices this object uses, in order
    const local = new Map();
    const lpos = [];
    const lcol = [];
    const corners = new Uint32Array(C);
    for (let c = 0; c < C; c++) {
      let k = local.get(g.v[c]);
      if (k === undefined) {
        k = local.size;
        local.set(g.v[c], k);
        lpos.push(pos[g.v[c] * 3], pos[g.v[c] * 3 + 1], pos[g.v[c] * 3 + 2]);
        lcol.push(col[g.v[c] * 3], col[g.v[c] * 3 + 1], col[g.v[c] * 3 + 2], 1);
      }
      corners[c] = k;
    }
    const built = polygonsToMesh(
      {
        positions: Float32Array.from(lpos),
        faceSizes: Uint32Array.from(g.sizes),
        corners,
        faceMats: g.matNames.length > 1 ? Uint16Array.from(g.mats) : null,
        smooth: hasN ? true : Uint8Array.from(g.smooth),
        normals: cornerN,
        normalsPerCorner: true,
        uvs: cornerUv ? [{ name: "UVMap", data: cornerUv, perCorner: true }] : [],
        colors: anyColor ? [{ name: "Col", data: Float32Array.from(lcol) }] : [],
      },
      { weld: false, clock },
    );
    if (built.dropped) report.warn(`${plural(built.dropped, "degenerate face")} of “${g.name}” were removed.`);
    if (!built.data.faceSizes.length) continue;
    if (built.data.faceSizes.length > limits.facesPerMesh) throw new FormatError(`“${g.name}” has more than ${limits.facesPerMesh} faces.`, "limit");
    const mats = g.matNames.map((nm) => {
      if (nm === null) return null;
      if (!matIndex.has(nm)) matIndex.set(nm, ir.materials.push({ name: nm, pbr: { baseColor: [0.8, 0.8, 0.8, 1], metallic: 0, roughness: 0.5 }, maps: {}, side: "front", blend: "opaque", alphaCutoff: 0.5 }) - 1);
      return matIndex.get(nm);
    });
    const mesh = ir.meshes.push({ name: g.name, data: built.data, mats }) - 1;
    root.push(ir.nodes.push(irNode(g.name, { mesh, mats })) - 1);
  }
  ir.scenes.push({ name: "Scene", nodes: root });
  report.stats = { nodes: ir.nodes.length, meshes: ir.meshes.length, materials: ir.materials.length, textures: ir.textures.length, faces: ir.meshes.reduce((s, m) => s + m.data.faceSizes.length, 0) };
  return { scene: ir, report };
}

const n6 = (x) => {
  const r = Math.round(x * 1e6) / 1e6;
  return Object.is(r, -0) ? "0" : String(r);
};

/** Writes an interchange scene as OBJ + MTL (+ texture files). `matrix` (optional) is applied after world transforms. */
export function writeObj(ir, { name = "scene", report = new Report("OBJ"), matrix = null, clock = new Clock() } = {}) {
  const base = fileSafe(baseName(name), "scene");
  const items = flattenScene(ir);
  const out = [`# Written by OpenFini`, `mtllib ${base}.mtl`];
  const usedMats = new Map();
  const mtlName = (mi) => {
    if (!usedMats.has(mi)) {
      const m = ir.materials[mi];
      let nm = fileSafe(m?.name || `Material_${mi}`, `Material_${mi}`);
      while ([...usedMats.values()].includes(nm)) nm += "_";
      usedMats.set(mi, nm);
    }
    return usedMats.get(mi);
  };
  let vBase = 1;
  let tBase = 1;
  let nBase = 1;
  let faces = 0;
  const names = new Set();
  for (const it of items) {
    clock.check();
    const m = matrix ? mulMat(matrix, it.matrix) : it.matrix;
    const d = transformMesh({ ...it.mesh.data, normals: it.mesh.data.faceSizes.length ? cornerNormalsOf(it.mesh.data) : null }, m);
    if (!d.faceSizes.length) {
      report.drop(`Point clouds (“${it.name}”) cannot be written to OBJ.`);
      continue;
    }
    let nm = fileSafe(it.name, "Object");
    while (names.has(nm)) nm += "_";
    names.add(nm);
    out.push(`o ${nm}`);
    const V = d.positions.length / 3;
    for (let v = 0; v < V; v++) out.push(`v ${n6(d.positions[v * 3])} ${n6(d.positions[v * 3 + 1])} ${n6(d.positions[v * 3 + 2])}`);
    const C = d.corners.length;
    const dedupe = (data, size, prefix) => {
      const map = new Map();
      const idxOf = new Uint32Array(C);
      for (let c = 0; c < C; c++) {
        const vals = [];
        for (let k = 0; k < size; k++) vals.push(n6(data[c * size + k]));
        const key = vals.join(" ");
        let i = map.get(key);
        if (i === undefined) {
          i = map.size;
          map.set(key, i);
          out.push(`${prefix} ${key}`);
        }
        idxOf[c] = i;
      }
      return { idxOf, count: map.size };
    };
    const uvs = d.uvs?.[0] ? dedupe(d.uvs[0].data, 2, "vt") : null;
    if ((d.uvs?.length || 0) > 1) report.drop("OBJ holds one UV set; extra UV sets were not written.");
    if (d.colors?.length) report.drop("Vertex colors were not written to OBJ.");
    const nrms = dedupe(d.normals, 3, "vn");
    let base0 = 0;
    let lastMat;
    let lastSmooth;
    for (let f = 0; f < d.faceSizes.length; f++) {
      const slot = d.faceMats ? d.faceMats[f] : 0;
      const mi = it.mats[slot];
      if (mi !== lastMat) {
        if (Number.isInteger(mi) && ir.materials[mi]) out.push(`usemtl ${mtlName(mi)}`);
        lastMat = mi;
      }
      const sm = d.faceSmooth?.[f] ? 1 : 0;
      if (sm !== lastSmooth) (out.push(sm ? "s 1" : "s off"), (lastSmooth = sm));
      const parts = [];
      for (let k = 0; k < d.faceSizes[f]; k++) {
        const c = base0 + k;
        parts.push(`${d.corners[c] + vBase}/${uvs ? uvs.idxOf[c] + tBase : ""}/${nrms.idxOf[c] + nBase}`);
      }
      out.push(`f ${parts.join(" ")}`);
      base0 += d.faceSizes[f];
      faces++;
    }
    vBase += V;
    if (uvs) tBase += uvs.count;
    nBase += nrms.count;
  }
  const files = [{ name: `${base}.obj`, bytes: new TextEncoder().encode(out.join("\n") + "\n"), mime: "model/obj" }];
  const imageFiles = new Map();
  const imageFile = (map) => {
    const t = ir.textures[map?.texture];
    const im = t ? ir.images[t.image] : null;
    if (!im) return null;
    if (!imageFiles.has(t.image)) {
      const file = `${base}_${imageFiles.size}_${fileSafe(baseName(im.name || "texture"))}.${IMAGE_EXT[im.mime] || "bin"}`;
      imageFiles.set(t.image, file);
      files.push({ name: file, bytes: im.bytes, mime: im.mime });
    }
    return imageFiles.get(t.image);
  };
  const mats = [...usedMats.entries()].map(([mi, nm]) => ({ ...ir.materials[mi], mtlName: nm }));
  const mtl = writeMtl(mats, { imageFile });
  for (const p of mtl.problems) report.drop(`OBJ/MTL cannot hold ${p}.`);
  files.splice(1, 0, { name: `${base}.mtl`, bytes: new TextEncoder().encode(mtl.text), mime: "model/mtl" });
  if (ir.animations?.length) report.drop("Animations cannot be written to OBJ.");
  report.stats = { ...report.stats, objects: names.size, faces, materials: mats.length, bytes: files.reduce((s, f) => s + f.bytes.length, 0) };
  return { files, report };
}


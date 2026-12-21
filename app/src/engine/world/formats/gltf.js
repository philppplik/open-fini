// glTF 2.0 and GLB: reader and writer (docs/concepts/world-studio.md §9, §16.2; Khronos glTF 2.0 specification). Pure:
// no DOM, no GPU, no three.js; imports in plain Node.
//
//   readGltf(bytes, { name, resolve, limits, codecs, timeLimit }) → Promise<{ scene, report }>
//       `bytes` is a GLB file or the JSON of a .gltf file. External files (buffers, images) are asked from
//       `resolve(path)` (bytes or null) with paths inside the imported folder only (common.js ▸ safePath); http(s)
//       URIs are never fetched: they are listed in `report.external`. `data:` URIs are size-capped.
//   writeGltf(scene, { binary = true, name, quantize, report }) → { files: [{ name, bytes, mime }], report }
//       GLB: one file with the images embedded; glTF: name.gltf + name.bin + one file per image.
//
// Every count, offset, stride and index is checked against the bytes before anything is allocated; accessors without
// data cannot be larger than the file (no amplification). Compressed extensions decode through `codecs` (the
// meshoptimizer and Draco decoders are vendored by other tasks and passed in by the worker or the CLI):
//   codecs.meshopt.decodeGltfBuffer(target: Uint8Array, count, stride, source: Uint8Array, mode, filter)
//   codecs.draco.decode(bytes: Uint8Array, { attributes: { POSITION: id, … } }) →
//     { indices?: Uint32Array, attributes: { POSITION: Float32Array, NORMAL?, TEXCOORD_0?, COLOR_0? } }
// Without a codec a file that requires the extension fails with a message; an optional one falls back to the
// uncompressed data.
import { FormatError, Report, Clock, limitsOf, isObj, finite, plural, toBytes, decodeText, decodeDataUri, uriKind, safePath, dirOf, baseName, fileSafe, fetchResource, checkImage, IMAGE_EXT, decompose, normQuat, round6 } from "./common.js";
import { emptyScene, irNode, polygonsToMesh, triangulateCorners, cornerNormalsOf, splitCorners } from "./interchange.js";
import { PBR_DEFAULTS, SLOTS } from "./materials.js";

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

/** Component types: [bytes, DataView getter, normalization divisor]. */
const COMP = {
  5120: [1, "getInt8", 127],
  5121: [1, "getUint8", 255],
  5122: [2, "getInt16", 32767],
  5123: [2, "getUint16", 65535],
  5125: [4, "getUint32", 0],
  5126: [4, "getFloat32", 0],
};
const TYPES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

/** Extensions this reader understands (the codec-backed ones need their decoder for required use). */
export const READ_EXTENSIONS = Object.freeze([
  "KHR_materials_emissive_strength", "KHR_materials_clearcoat", "KHR_materials_sheen", "KHR_materials_transmission", "KHR_materials_volume",
  "KHR_materials_ior", "KHR_materials_specular", "KHR_materials_iridescence", "KHR_materials_anisotropy", "KHR_materials_unlit",
  "KHR_materials_dispersion", "KHR_texture_transform", "KHR_lights_punctual", "KHR_mesh_quantization", "KHR_materials_variants",
  "EXT_mesh_gpu_instancing", "EXT_meshopt_compression", "KHR_meshopt_compression", "KHR_draco_mesh_compression", "KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif",
]);
/** Extensions this writer emits (when the scene uses the feature). */
export const WRITE_EXTENSIONS = Object.freeze([
  "KHR_materials_emissive_strength", "KHR_materials_clearcoat", "KHR_materials_sheen", "KHR_materials_transmission", "KHR_materials_volume",
  "KHR_materials_ior", "KHR_materials_specular", "KHR_materials_iridescence", "KHR_materials_anisotropy", "KHR_materials_unlit",
  "KHR_materials_dispersion", "KHR_texture_transform", "KHR_lights_punctual", "KHR_mesh_quantization", "KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif",
]);
const KNOWN = new Set(READ_EXTENSIONS);
const MESHOPT = ["EXT_meshopt_compression", "KHR_meshopt_compression"];

const WRAP = { 33071: "clamp", 33648: "mirror", 10497: "repeat" };
const WRAP_GL = { clamp: 33071, mirror: 33648, repeat: 10497 };
const DEG = 180 / Math.PI;

/** Keys that make an extension's content refer to other glTF objects (such data cannot be carried along blindly). */
const INDEX_KEYS = new Set(["index", "source", "texture", "sampler", "bufferView", "accessor", "buffer", "node", "nodes", "mesh", "material", "camera", "light", "skin", "image", "images", "textures", "variants", "mappings"]);
function opaque(v, depth = 0) {
  if (depth > 16) return false;
  if (Array.isArray(v)) return v.every((x) => opaque(x, depth + 1));
  if (isObj(v)) return Object.entries(v).every(([k, x]) => !INDEX_KEYS.has(k) && opaque(x, depth + 1));
  return true;
}

/** Unknown extensions of an object that are safe to carry along (opaque), and the names of the others. */
function keepExtensions(obj, report, where) {
  if (!isObj(obj?.extensions)) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(obj.extensions)) {
    if (KNOWN.has(k)) continue;
    if (opaque(v)) out[k] = v;
    else report.drop(`The ${k} extension data on ${where} refers to other parts of the file and was not kept.`);
  }
  return Object.keys(out).length ? out : undefined;
}

const jsonClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ================================================================================================= reading

/** True when the bytes start like a GLB file. */
export const isGlb = (b) => b?.length >= 12 && new DataView(b.buffer, b.byteOffset, 12).getUint32(0, true) === GLB_MAGIC;

function parseContainer(bytes, limits) {
  if (bytes.length > limits.fileBytes) throw new FormatError(`The file is larger than ${Math.round(limits.fileBytes / 1048576)} MiB.`, "limit");
  if (!isGlb(bytes)) {
    if (bytes.length > limits.jsonBytes) throw new FormatError(`The glTF JSON is larger than ${Math.round(limits.jsonBytes / 1048576)} MiB.`, "limit");
    return { json: parseJson(decodeText(bytes)), bin: null };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new FormatError(`GLB version ${version} is not supported (only version 2).`, "version");
  const length = dv.getUint32(8, true);
  if (length > bytes.length) throw new FormatError("The GLB file is shorter than its header says (it was cut off).", "truncated");
  let off = 12;
  let json = null;
  let bin = null;
  let first = true;
  while (off + 8 <= length) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    if (off + 8 + len > length) throw new FormatError("A GLB chunk is longer than the file.", "truncated");
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (first && type !== CHUNK_JSON) throw new FormatError("The first GLB chunk must be the JSON chunk.", "glb");
    if (type === CHUNK_JSON && first) {
      if (len > limits.jsonBytes) throw new FormatError(`The glTF JSON is larger than ${Math.round(limits.jsonBytes / 1048576)} MiB.`, "limit");
      json = parseJson(decodeText(data));
    } else if (type === CHUNK_BIN && !bin) bin = data;
    first = false;
    off += 8 + len;
    off = (off + 3) & ~3;
  }
  if (!json) throw new FormatError("The GLB file has no JSON chunk.", "glb");
  return { json, bin };
}

function parseJson(text) {
  let json;
  try {
    json = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    throw new FormatError(`The glTF JSON cannot be parsed (${String(e.message).slice(0, 120)}).`, "json");
  }
  if (!isObj(json)) throw new FormatError("The glTF JSON is not an object.", "json");
  return json;
}

const arr = (v) => (Array.isArray(v) ? v : []);
const idx = (v, n, path) => {
  if (!Number.isInteger(v) || v < 0 || v >= n) throw new FormatError(`Index ${JSON.stringify(v)} is out of range (0–${n - 1}).`, "index", path);
  return v;
};
const num = (v, d) => (finite(v) ? v : d);
const vec = (v, n, d) => (Array.isArray(v) && v.length >= n && v.slice(0, n).every(finite) ? v.slice(0, n) : d);

class Reader {
  constructor(json, bin, o) {
    this.json = json;
    this.bin = bin;
    this.limits = o.limits;
    this.report = o.report;
    this.clock = o.clock;
    this.codecs = o.codecs || {};
    this.resolve = o.resolve;
    this.base = dirOf(o.name || "");
    this.buffers = [];
    this.views = new Map();
    this.accessors = new Map();
    this.totalBytes = o.fileBytes;
  }

  count(key, max) {
    const a = this.json[key];
    if (a !== undefined && !Array.isArray(a)) throw new FormatError(`“${key}” must be a list.`, "json", key);
    if (a && a.length > max) throw new FormatError(`The file has ${a.length} ${key}; at most ${max} are supported.`, "limit", key);
    return arr(a);
  }

  async loadBuffers() {
    const list = this.count("buffers", this.limits.buffers);
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const path = `buffers[${i}]`;
      if (!isObj(b) || !Number.isInteger(b.byteLength) || b.byteLength < 0) throw new FormatError("A buffer needs a byteLength.", "json", path);
      if (b.byteLength > this.limits.fileBytes) throw new FormatError("A buffer is larger than the file size limit.", "limit", path);
      const fallback = MESHOPT.some((k) => b.extensions?.[k]?.fallback);
      let data = null;
      if (b.uri === undefined) {
        if (i === 0 && this.bin) data = this.bin;
        else if (!fallback) throw new FormatError("A buffer has no data (no URI and no GLB binary chunk).", "buffer", path);
      } else {
        const kind = uriKind(b.uri);
        if (kind === "data") data = decodeDataUri(b.uri, this.limits.dataUriBytes).bytes;
        else if (kind === "remote") {
          this.report.external.push(b.uri);
          if (!fallback) throw new FormatError(`The geometry is stored at ${String(b.uri).slice(0, 200)}, which is not fetched automatically. Download it next to the file and import again.`, "external", path);
        } else {
          const p = safePath(this.base, b.uri);
          if (!p) throw new FormatError(`The buffer path “${String(b.uri).slice(0, 200)}” points outside the imported folder.`, "path", path);
          data = await fetchResource(this.resolve, p);
          if (!data && !fallback) throw new FormatError(`The buffer file “${p}” was not found. Import the .gltf together with its .bin file (or as a GLB).`, "missing", path);
        }
      }
      if (data && data.length < b.byteLength) throw new FormatError(`The buffer has ${data.length} bytes, not ${b.byteLength}.`, "truncated", path);
      this.buffers.push(data ? data.subarray(0, b.byteLength) : null);
    }
  }

  /** { bytes, stride } of a buffer view (decoded when meshopt-compressed). */
  view(i) {
    if (this.views.has(i)) return this.views.get(i);
    const list = this.count("bufferViews", this.limits.bufferViews);
    idx(i, list.length, "bufferView");
    const v = list[i];
    const path = `bufferViews[${i}]`;
    if (!isObj(v)) throw new FormatError("A buffer view must be an object.", "json", path);
    const off = num(v.byteOffset, 0);
    const len = v.byteLength;
    if (!Number.isInteger(off) || off < 0 || !Number.isInteger(len) || len < 1) throw new FormatError("A buffer view needs a byte offset and length.", "json", path);
    if (v.byteStride !== undefined && (!Number.isInteger(v.byteStride) || v.byteStride < 4 || v.byteStride > 252 || v.byteStride % 4)) throw new FormatError("A buffer view stride must be 4 to 252 and a multiple of 4.", "json", path);
    let out;
    const mo = MESHOPT.map((k) => v.extensions?.[k]).find(Boolean);
    if (mo && this.codecs.meshopt?.decodeGltfBuffer) {
      const b = idx(mo.buffer, this.buffers.length, `${path}.extensions.meshopt.buffer`);
      const src = this.buffers[b];
      const mOff = num(mo.byteOffset, 0);
      if (!src || !Number.isInteger(mo.byteLength) || mOff + mo.byteLength > src.length) throw new FormatError("The compressed data is outside its buffer.", "bounds", path);
      if (!Number.isInteger(mo.count) || !Number.isInteger(mo.byteStride) || mo.count * mo.byteStride !== len) throw new FormatError("The compressed view's count and stride do not match its length.", "json", path);
      const target = new Uint8Array(len);
      try {
        this.codecs.meshopt.decodeGltfBuffer(target, mo.count, mo.byteStride, src.subarray(mOff, mOff + mo.byteLength), mo.mode, mo.filter || "NONE");
      } catch (e) {
        throw new FormatError(`The meshopt-compressed data cannot be decoded (${String(e?.message || e).slice(0, 120)}).`, "codec", path);
      }
      out = { bytes: target, stride: v.byteStride || 0 };
    } else {
      const b = idx(v.buffer, this.buffers.length, `${path}.buffer`);
      const data = this.buffers[b];
      if (!data) throw new FormatError("The data of this view is meshopt-compressed and the meshoptimizer decoder is not available.", "codec", path);
      if (off + len > data.length) throw new FormatError("The buffer view is outside its buffer.", "bounds", path);
      out = { bytes: data.subarray(off, off + len), stride: v.byteStride || 0 };
    }
    this.views.set(i, out);
    return out;
  }

  accessorInfo(i) {
    const list = this.count("accessors", this.limits.accessors);
    idx(i, list.length, "accessor");
    const a = list[i];
    const path = `accessors[${i}]`;
    if (!isObj(a)) throw new FormatError("An accessor must be an object.", "json", path);
    const comp = COMP[a.componentType];
    const size = TYPES[a.type];
    if (!comp) throw new FormatError(`Unknown component type ${a.componentType}.`, "json", path);
    if (!size) throw new FormatError(`Unknown accessor type ${JSON.stringify(a.type)}.`, "json", path);
    if (!Number.isInteger(a.count) || a.count < 1) throw new FormatError("An accessor needs a count of at least 1.", "json", path);
    if (a.count > this.limits.corners) throw new FormatError(`An accessor has ${a.count} elements; at most ${this.limits.corners} are supported.`, "limit", path);
    return { a, comp, size, path };
  }

  /**
   * The values of an accessor as a Float32Array (normalized integers mapped to −1…1 or 0…1) or, with `int`, as a
   * Uint32Array (indices). Cached.
   */
  accessor(i, { int = false } = {}) {
    const key = `${i}:${int}`;
    if (this.accessors.has(key)) return this.accessors.get(key);
    const { a, comp, size, path } = this.accessorInfo(i);
    const [bytesPer, getter, norm] = comp;
    const elem = bytesPer * size;
    const n = a.count * size;
    if (a.bufferView === undefined && n * bytesPer > 4 * this.totalBytes + 1048576) throw new FormatError("An accessor without data is larger than the file allows.", "limit", path);
    const out = int ? new Uint32Array(n) : new Float32Array(n);
    const div = a.normalized && !int ? norm : 0;
    if (a.normalized && !norm) throw new FormatError("Only integer accessors can be normalized.", "json", path);
    if (a.bufferView !== undefined) {
      const { bytes, stride } = this.view(a.bufferView);
      const off = num(a.byteOffset, 0);
      const st = stride || elem;
      if (!Number.isInteger(off) || off < 0 || off % bytesPer) throw new FormatError("The accessor offset is not aligned to its component size.", "json", path);
      if (stride && stride < elem) throw new FormatError("The buffer view stride is smaller than one element.", "json", path);
      if (off + st * (a.count - 1) + elem > bytes.length) throw new FormatError("The accessor reads past the end of its buffer view.", "bounds", path);
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (let e = 0; e < a.count; e++) {
        if ((e & 0xffff) === 0) this.clock.tick(65536);
        const base = off + e * st;
        for (let k = 0; k < size; k++) {
          const v = dv[getter](base + k * bytesPer, true);
          out[e * size + k] = div ? Math.max(v / div, -1) : v;
        }
      }
    }
    if (isObj(a.sparse)) this.sparse(a, out, size, div, path);
    if (!int && comp === COMP[5126]) for (let k = 0; k < out.length; k++) if (!Number.isFinite(out[k])) throw new FormatError("An accessor holds a value that is not a finite number.", "value", path);
    this.accessors.set(key, out);
    return out;
  }

  sparse(a, out, size, div, path) {
    const s = a.sparse;
    if (!Number.isInteger(s.count) || s.count < 1 || s.count > a.count) throw new FormatError("The sparse count is out of range.", "json", `${path}.sparse`);
    const ic = COMP[s.indices?.componentType];
    if (!ic || ![5121, 5123, 5125].includes(s.indices.componentType)) throw new FormatError("Sparse indices must be unsigned integers.", "json", `${path}.sparse`);
    const iv = this.view(s.indices.bufferView);
    const vv = this.view(s.values?.bufferView);
    const io = num(s.indices.byteOffset, 0);
    const vo = num(s.values.byteOffset, 0);
    const [vb, vg] = COMP[a.componentType];
    if (io + ic[0] * s.count > iv.bytes.length || vo + vb * size * s.count > vv.bytes.length) throw new FormatError("The sparse data reads past its buffer views.", "bounds", `${path}.sparse`);
    const idv = new DataView(iv.bytes.buffer, iv.bytes.byteOffset, iv.bytes.byteLength);
    const vdv = new DataView(vv.bytes.buffer, vv.bytes.byteOffset, vv.bytes.byteLength);
    for (let j = 0; j < s.count; j++) {
      const e = idv[ic[1]](io + j * ic[0], true);
      if (e >= a.count) throw new FormatError("A sparse index is out of range.", "index", `${path}.sparse`);
      for (let k = 0; k < size; k++) {
        const v = vdv[vg](vo + (j * size + k) * vb, true);
        out[e * size + k] = div ? Math.max(v / div, -1) : v;
      }
    }
  }

  accessorOf(i, types, what) {
    const { a, path } = this.accessorInfo(i);
    if (!types.includes(a.type)) throw new FormatError(`${what} must be ${types.join(" or ")}, not ${a.type}.`, "json", path);
    return { values: this.accessor(i), count: a.count, size: TYPES[a.type], a };
  }
}

/** Reads a glTF or GLB file into an interchange scene. */
export async function readGltf(input, o = {}) {
  const bytes = toBytes(input);
  const limits = limitsOf(o.limits);
  const report = o.report || new Report(isGlb(bytes) ? "GLB" : "glTF");
  const clock = o.clock || new Clock(o.timeLimit ?? limits.timeMs);
  const { json, bin } = parseContainer(bytes, limits);
  const version = String(json.asset?.version ?? "");
  if (!/^2\.\d+$/.test(version)) throw new FormatError(`glTF version “${version || "?"}” is not supported (OpenFini reads glTF 2.0).`, "version");
  if (json.asset?.minVersion && !/^2\.0$/.test(String(json.asset.minVersion))) throw new FormatError(`The file needs glTF ${json.asset.minVersion}, newer than 2.0.`, "version");
  const used = arr(json.extensionsUsed).filter((x) => typeof x === "string");
  const required = arr(json.extensionsRequired).filter((x) => typeof x === "string");
  report.extensions.used = used.slice(0, 64);
  report.extensions.unsupported = used.filter((x) => !KNOWN.has(x)).slice(0, 64);
  for (const x of required) {
    if (!KNOWN.has(x)) throw new FormatError(`The file requires the ${x} extension, which OpenFini does not support.`, "extension");
    if (MESHOPT.includes(x) && !o.codecs?.meshopt) throw new FormatError(`The file is compressed with ${x}; its decoder (meshoptimizer) is not available here.`, "codec");
    if (x === "KHR_draco_mesh_compression" && !o.codecs?.draco) throw new FormatError("The file is compressed with Draco (KHR_draco_mesh_compression); the Draco decoder is not available here.", "codec");
  }
  for (const x of report.extensions.unsupported) report.warn(`The ${x} extension is not supported; what it adds was ignored.`);
  const r = new Reader(json, bin, { ...o, limits, report, clock, fileBytes: bytes.length });
  await r.loadBuffers();
  const ir = emptyScene();
  ir.asset = { generator: typeof json.asset?.generator === "string" ? json.asset.generator.slice(0, 200) : undefined, copyright: typeof json.asset?.copyright === "string" ? json.asset.copyright.slice(0, 1000) : undefined };
  if (json.asset?.extras !== undefined) ir.asset.extras = jsonClone(json.asset.extras);

  await readImages(r, ir);
  readTextures(r, ir);
  readMaterials(r, ir);
  readMeshes(r, ir);
  readNodes(r, ir);
  readAnimations(r, ir);
  if (isObj(json.extensions?.KHR_materials_variants)) {
    const v = arr(json.extensions.KHR_materials_variants.variants);
    if (v.length) report.drop(`${plural(v.length, "material variant")} (KHR_materials_variants) were not imported; the default materials are used.`);
  }
  clock.check();
  report.stats = { nodes: ir.nodes.length, meshes: ir.meshes.length, materials: ir.materials.length, textures: ir.textures.length, images: ir.images.length, animations: ir.animations.length, faces: ir.meshes.reduce((s, m) => s + m.data.faceSizes.length, 0) };
  return { scene: ir, report };
}

async function readImages(r, ir) {
  const list = r.count("images", Infinity);
  if (list.length > r.limits.images) throw new FormatError(`The file has ${list.length} images; at most ${r.limits.images} are supported.`, "limit", "images");
  r.imageMap = [];
  for (let i = 0; i < list.length; i++) {
    const im = list[i];
    const path = `images[${i}]`;
    let bytes = null;
    let name = typeof im?.name === "string" ? im.name : "";
    try {
      if (!isObj(im)) throw new FormatError("An image must be an object.", "json", path);
      if (im.bufferView !== undefined) bytes = r.view(im.bufferView).bytes.slice();
      else if (typeof im.uri === "string") {
        const kind = uriKind(im.uri);
        if (kind === "data") bytes = decodeDataUri(im.uri, r.limits.dataUriBytes).bytes;
        else if (kind === "remote") {
          r.report.external.push(im.uri);
          r.report.drop(`An image at ${im.uri.slice(0, 200)} was not fetched (remote files are never downloaded automatically).`);
        } else {
          const p = safePath(r.base, im.uri);
          if (!p) r.report.drop(`The image path “${im.uri.slice(0, 200)}” points outside the imported folder and was skipped.`);
          else {
            bytes = await fetchResource(r.resolve, p);
            if (!bytes) r.report.drop(`The image file “${p}” was not found.`);
            name ||= p.split("/").pop();
          }
        }
      }
      if (bytes) {
        const info = checkImage(bytes, r.limits, `The image “${name || i}”`);
        r.imageMap[i] = ir.images.push({ name: name || `Image ${i + 1}`, mime: info.mime, bytes, w: info.w, h: info.h }) - 1;
      } else r.imageMap[i] = null;
    } catch (e) {
      if (!(e instanceof FormatError) || e.code === "time") throw e;
      r.report.drop(`${e.detail || e.message} The image was skipped.`);
      r.imageMap[i] = null;
    }
  }
}

function readTextures(r, ir) {
  const list = r.count("textures", r.limits.textures);
  const samplers = r.count("samplers", 4096);
  r.textureMap = [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!isObj(t)) throw new FormatError("A texture must be an object.", "json", `textures[${i}]`);
    const ext = t.extensions || {};
    const candidates = [ext.EXT_texture_webp?.source, ext.EXT_texture_avif?.source, t.source, ext.KHR_texture_basisu?.source];
    let image = null;
    for (const s of candidates) {
      if (s === undefined) continue;
      idx(s, r.imageMap.length, `textures[${i}].source`);
      if (r.imageMap[s] !== null && r.imageMap[s] !== undefined) {
        image = r.imageMap[s];
        break;
      }
    }
    if (image === null) {
      r.textureMap[i] = null;
      continue;
    }
    let wrap = ["repeat", "repeat"];
    let filter = "linear";
    let mip = true;
    if (t.sampler !== undefined) {
      const s = samplers[idx(t.sampler, samplers.length, `textures[${i}].sampler`)] || {};
      wrap = [WRAP[s.wrapS] || "repeat", WRAP[s.wrapT] || "repeat"];
      if (s.magFilter === 9728) filter = "nearest";
      if (s.minFilter === 9728 || s.minFilter === 9729) mip = false;
    }
    r.textureMap[i] = ir.textures.push({ name: typeof t.name === "string" ? t.name : ir.images[image].name, image, wrap, filter, mip }) - 1;
  }
}

function textureInfo(r, info, path) {
  if (!isObj(info)) return null;
  const t = idx(info.index, r.textureMap.length, `${path}.index`);
  if (r.textureMap[t] === null || r.textureMap[t] === undefined) return null;
  const map = { texture: r.textureMap[t], uv: Number.isInteger(info.texCoord) && info.texCoord >= 0 && info.texCoord < 8 ? info.texCoord : 0 };
  const tt = info.extensions?.KHR_texture_transform;
  if (isObj(tt)) {
    map.transform = { offset: vec(tt.offset, 2, [0, 0]), rotation: num(tt.rotation, 0), scale: vec(tt.scale, 2, [1, 1]) };
    if (Number.isInteger(tt.texCoord) && tt.texCoord >= 0 && tt.texCoord < 8) map.uv = tt.texCoord;
  }
  return map;
}

function readMaterials(r, ir) {
  const list = r.count("materials", r.limits.materials);
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const path = `materials[${i}]`;
    if (!isObj(m)) throw new FormatError("A material must be an object.", "json", path);
    const pm = isObj(m.pbrMetallicRoughness) ? m.pbrMetallicRoughness : {};
    const ext = isObj(m.extensions) ? m.extensions : {};
    const pbr = { ...PBR_DEFAULTS, baseColor: vec(pm.baseColorFactor, 4, [1, 1, 1, 1]), metallic: num(pm.metallicFactor, 1), roughness: num(pm.roughnessFactor, 1), emissive: vec(m.emissiveFactor, 3, [0, 0, 0]) };
    const maps = {};
    const tex = (slot, info, p) => {
      const t = textureInfo(r, info, p);
      if (t) maps[slot] = t;
      return t;
    };
    tex("baseColor", pm.baseColorTexture, `${path}.pbrMetallicRoughness.baseColorTexture`);
    tex("metallicRoughness", pm.metallicRoughnessTexture, `${path}.pbrMetallicRoughness.metallicRoughnessTexture`);
    if (tex("normal", m.normalTexture, `${path}.normalTexture`)) pbr.normalScale = num(m.normalTexture.scale, 1);
    if (tex("occlusion", m.occlusionTexture, `${path}.occlusionTexture`)) pbr.occlusionStrength = num(m.occlusionTexture.strength, 1);
    tex("emissive", m.emissiveTexture, `${path}.emissiveTexture`);
    const e = (k) => (isObj(ext[k]) ? ext[k] : null);
    let x;
    if ((x = e("KHR_materials_emissive_strength"))) pbr.emissiveStrength = num(x.emissiveStrength, 1);
    if ((x = e("KHR_materials_ior"))) pbr.ior = num(x.ior, 1.5);
    if ((x = e("KHR_materials_dispersion"))) pbr.dispersion = num(x.dispersion, 0);
    if ((x = e("KHR_materials_transmission"))) {
      pbr.transmission = num(x.transmissionFactor, 0);
      tex("transmission", x.transmissionTexture, `${path}.transmissionTexture`);
    }
    if ((x = e("KHR_materials_volume"))) {
      pbr.thickness = num(x.thicknessFactor, 0);
      pbr.attenuationDistance = num(x.attenuationDistance, Infinity);
      pbr.attenuationColor = vec(x.attenuationColor, 3, [1, 1, 1]);
      tex("thickness", x.thicknessTexture, `${path}.thicknessTexture`);
    }
    if ((x = e("KHR_materials_clearcoat"))) {
      pbr.clearcoat = num(x.clearcoatFactor, 0);
      pbr.clearcoatRoughness = num(x.clearcoatRoughnessFactor, 0);
      tex("clearcoat", x.clearcoatTexture, `${path}.clearcoatTexture`);
      tex("clearcoatRoughness", x.clearcoatRoughnessTexture, `${path}.clearcoatRoughnessTexture`);
      if (tex("clearcoatNormal", x.clearcoatNormalTexture, `${path}.clearcoatNormalTexture`)) pbr.clearcoatNormalScale = num(x.clearcoatNormalTexture.scale, 1);
    }
    if ((x = e("KHR_materials_sheen"))) {
      pbr.sheenColor = vec(x.sheenColorFactor, 3, [0, 0, 0]);
      pbr.sheenRoughness = num(x.sheenRoughnessFactor, 0);
      tex("sheenColor", x.sheenColorTexture, `${path}.sheenColorTexture`);
      tex("sheenRoughness", x.sheenRoughnessTexture, `${path}.sheenRoughnessTexture`);
    }
    if ((x = e("KHR_materials_specular"))) {
      pbr.specular = num(x.specularFactor, 1);
      pbr.specularColor = vec(x.specularColorFactor, 3, [1, 1, 1]);
      tex("specular", x.specularTexture, `${path}.specularTexture`);
      tex("specularColor", x.specularColorTexture, `${path}.specularColorTexture`);
    }
    if ((x = e("KHR_materials_iridescence"))) {
      pbr.iridescence = num(x.iridescenceFactor, 0);
      pbr.iridescenceIor = num(x.iridescenceIor, 1.3);
      pbr.iridescenceThicknessMin = num(x.iridescenceThicknessMinimum, 100);
      pbr.iridescenceThicknessMax = num(x.iridescenceThicknessMaximum, 400);
      tex("iridescence", x.iridescenceTexture, `${path}.iridescenceTexture`);
      tex("iridescenceThickness", x.iridescenceThicknessTexture, `${path}.iridescenceThicknessTexture`);
    }
    if ((x = e("KHR_materials_anisotropy"))) {
      pbr.anisotropy = num(x.anisotropyStrength, 0);
      pbr.anisotropyRotation = num(x.anisotropyRotation, 0);
      tex("anisotropy", x.anisotropyTexture, `${path}.anisotropyTexture`);
    }
    const blend = m.alphaMode === "BLEND" ? "blend" : m.alphaMode === "MASK" ? "mask" : "opaque";
    const mat = { name: typeof m.name === "string" ? m.name.slice(0, 256) : `Material ${i + 1}`, unlit: !!e("KHR_materials_unlit"), pbr, maps, side: m.doubleSided ? "double" : "front", blend, alphaCutoff: Math.min(1, Math.max(0, num(m.alphaCutoff, 0.5))) };
    if (m.extras !== undefined) mat.extras = jsonClone(m.extras);
    const kept = keepExtensions(m, r.report, `material “${mat.name}”`);
    if (kept) mat.extensions = kept;
    ir.materials.push(mat);
  }
}

const MODES = { 0: "points", 1: "lines", 2: "lines", 3: "lines", 4: "triangles", 5: "strip", 6: "fan" };

function readMeshes(r, ir) {
  const list = r.count("meshes", r.limits.meshes);
  r.meshMap = [];
  let docFaces = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const path = `meshes[${i}]`;
    if (!isObj(m) || !Array.isArray(m.primitives) || !m.primitives.length) throw new FormatError("A mesh needs a list of primitives.", "json", path);
    if (m.primitives.length > r.limits.primitives) throw new FormatError(`A mesh has more than ${r.limits.primitives} primitives.`, "limit", path);
    const name = typeof m.name === "string" ? m.name.slice(0, 256) : `Mesh ${i + 1}`;
    const prims = [];
    for (let k = 0; k < m.primitives.length; k++) {
      const p = m.primitives[k];
      const pp = `${path}.primitives[${k}]`;
      if (!isObj(p) || !isObj(p.attributes)) throw new FormatError("A primitive needs attributes.", "json", pp);
      const mode = MODES[p.mode ?? 4];
      if (!mode) throw new FormatError(`Unknown primitive mode ${p.mode}.`, "json", pp);
      if (mode === "lines") {
        r.report.drop(`Lines in “${name}” were not imported (World meshes are made of faces).`);
        continue;
      }
      if (p.targets) r.report.drop(`Morph targets of “${name}” were not imported (the base shape is used).`);
      if (p.attributes.JOINTS_0 !== undefined) r.report.drop(`The skin of “${name}” was not imported; the mesh is in its rest pose.`);
      prims.push({ p, pp, mode, data: readPrimitive(r, p, pp, name) });
    }
    const faces = prims.filter((x) => x.mode !== "points");
    const material = (p) => (p.material === undefined ? null : idx(p.material, ir.materials.length, "material"));
    if (!faces.length) {
      if (!prims.length) {
        r.meshMap[i] = null;
        continue;
      }
      // a point cloud: positions (and colors as the PCOL section) without faces
      const pos = concatF32(prims.map((x) => x.data.positions));
      const extra = [];
      if (prims.every((x) => x.data.colors[0])) extra.push({ tag: "PCOL", bytes: toU8Colors(concatF32(prims.map((x) => x.data.colors[0]))) });
      r.meshMap[i] = ir.meshes.push({ name, data: { positions: pos, faceSizes: new Uint32Array(0), corners: new Uint32Array(0), uvs: [], colors: [], faceMats: null, faceSmooth: null, edgeCrease: null, edgeSeam: null, edgeSharp: null, normals: null, extra }, mats: [material(prims[0].p)] }) - 1;
      continue;
    }
    if (faces.length < prims.length) r.report.drop(`Points mixed with faces in “${name}” were not imported.`);
    // one mesh: the primitives' vertices one after the other, a material slot per distinct material
    const slots = [];
    const slotOf = (mi) => {
      let s = slots.indexOf(mi);
      if (s < 0) s = slots.push(mi) - 1;
      return s;
    };
    let V = 0;
    let T = 0;
    for (const f of faces) {
      V += f.data.count;
      T += f.data.tris.length / 3;
    }
    if (V > r.limits.vertices) throw new FormatError(`“${name}” has ${V} vertices; at most ${r.limits.vertices} are supported.`, "limit", path);
    if (T > r.limits.facesPerMesh) throw new FormatError(`“${name}” has ${T} triangles; a mesh can have at most ${r.limits.facesPerMesh}.`, "limit", path);
    docFaces += T;
    if (docFaces > r.limits.facesPerDocument) throw new FormatError(`The file has more than ${r.limits.facesPerDocument} faces.`, "limit", path);
    const nUv = Math.min(r.limits.uvSets, Math.max(...faces.map((f) => f.data.uvs.length)));
    const nCol = Math.min(r.limits.colorSets, Math.max(...faces.map((f) => f.data.colors.length)));
    const anyNormals = faces.some((f) => f.data.normals);
    const positions = new Float32Array(V * 3);
    const normals = anyNormals ? new Float32Array(V * 3) : null;
    const uvs = Array.from({ length: nUv }, () => new Float32Array(V * 2));
    const colors = Array.from({ length: nCol }, () => new Float32Array(V * 4).fill(1));
    const corners = new Uint32Array(T * 3);
    const faceMats = new Uint16Array(T);
    const smooth = new Uint8Array(T);
    let v0 = 0;
    let t0 = 0;
    for (const f of faces) {
      const d = f.data;
      positions.set(d.positions, v0 * 3);
      if (normals && d.normals) normals.set(d.normals, v0 * 3);
      d.uvs.slice(0, nUv).forEach((u, k) => uvs[k].set(u, v0 * 2));
      d.colors.slice(0, nCol).forEach((c, k) => colors[k].set(c, v0 * 4));
      const slot = slotOf(material(f.p));
      for (let t = 0; t < d.tris.length; t++) corners[t0 * 3 + t] = d.tris[t] + v0;
      faceMats.fill(slot, t0, t0 + d.tris.length / 3);
      if (d.normals) smooth.fill(1, t0, t0 + d.tris.length / 3);
      v0 += d.count;
      t0 += d.tris.length / 3;
    }
    r.clock.tick(T);
    const built = polygonsToMesh(
      {
        positions,
        faceSizes: new Uint32Array(T).fill(3),
        corners,
        faceMats: slots.length > 1 ? faceMats : null,
        smooth,
        normals,
        uvs: uvs.map((data, k) => ({ name: k ? `UVMap${k}` : "UVMap", data })),
        colors: colors.map((data, k) => ({ name: k ? `Col${k}` : "Col", data })),
      },
      { weld: true, clock: r.clock },
    );
    if (built.dropped) r.report.warn(`${plural(built.dropped, "degenerate triangle")} of “${name}” were removed.`);
    if (normals && !faces.every((f) => f.data.normals)) flatNormalsWhereSharp(built.data);
    if (!built.data.faceSizes.length) {
      r.meshMap[i] = null;
      continue;
    }
    const mesh = { name, data: built.data, mats: slots };
    if (m.extras !== undefined) mesh.extras = jsonClone(m.extras);
    r.meshMap[i] = ir.meshes.push(mesh) - 1;
  }
}

/** Corners of flat faces get their face normal (custom normals would otherwise make them look smooth). */
function flatNormalsWhereSharp(d) {
  if (!d.normals) return;
  let base = 0;
  const p = d.positions;
  for (let f = 0; f < d.faceSizes.length; f++) {
    const n = d.faceSizes[f];
    if (!d.faceSmooth || !d.faceSmooth[f]) {
      let nx = 0;
      let ny = 0;
      let nz = 0;
      for (let k = 0; k < n; k++) {
        const a = d.corners[base + k] * 3;
        const b = d.corners[base + ((k + 1) % n)] * 3;
        nx += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]);
        ny += (p[a + 2] - p[b + 2]) * (p[a] + p[b]);
        nz += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      for (let k = 0; k < n; k++) d.normals.set([nx / l, ny / l, nz / l], (base + k) * 3);
    }
    base += n;
  }
}

const concatF32 = (list) => {
  const out = new Float32Array(list.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of list) (out.set(a, o), (o += a.length));
  return out;
};
const toU8Colors = (f) => Uint8Array.from(f, (x) => Math.round(Math.max(0, Math.min(1, x)) * 255));

/** Positions, attributes and triangles (vertex indices) of one primitive. */
function readPrimitive(r, p, pp, name) {
  const at = p.attributes;
  const draco = p.extensions?.KHR_draco_mesh_compression;
  if (isObj(draco) && r.codecs.draco?.decode) return readDraco(r, p, draco, pp, name);
  if (isObj(draco) && at.POSITION !== undefined && !r.json.accessors?.[at.POSITION]?.bufferView && r.json.accessors?.[at.POSITION]?.sparse === undefined)
    throw new FormatError(`“${name}” is Draco-compressed and the Draco decoder is not available here.`, "codec", pp);
  if (at.POSITION === undefined) throw new FormatError("A primitive has no POSITION attribute.", "json", pp);
  const pos = r.accessorOf(at.POSITION, ["VEC3"], "POSITION");
  const count = pos.count;
  if (count > r.limits.vertices) throw new FormatError(`A primitive has more than ${r.limits.vertices} vertices.`, "limit", pp);
  const sameCount = (acc, what) => {
    if (acc.count !== count) throw new FormatError(`${what} has ${acc.count} values for ${count} vertices.`, "json", pp);
    return acc;
  };
  const normals = at.NORMAL !== undefined ? sameCount(r.accessorOf(at.NORMAL, ["VEC3"], "NORMAL"), "NORMAL").values : null;
  const uvs = [];
  for (let k = 0; k < 8 && at[`TEXCOORD_${k}`] !== undefined; k++) uvs.push(sameCount(r.accessorOf(at[`TEXCOORD_${k}`], ["VEC2"], `TEXCOORD_${k}`), `TEXCOORD_${k}`).values);
  const colors = [];
  for (let k = 0; k < 8 && at[`COLOR_${k}`] !== undefined; k++) {
    const c = sameCount(r.accessorOf(at[`COLOR_${k}`], ["VEC3", "VEC4"], `COLOR_${k}`), `COLOR_${k}`);
    colors.push(c.size === 4 ? c.values : expandRgb(c.values));
  }
  let indices = null;
  if (p.indices !== undefined) {
    const { a } = r.accessorInfo(p.indices);
    if (a.type !== "SCALAR" || ![5121, 5123, 5125].includes(a.componentType)) throw new FormatError("Indices must be unsigned integer scalars.", "json", `${pp}.indices`);
    indices = r.accessor(p.indices, { int: true });
    for (let k = 0; k < indices.length; k++) if (indices[k] >= count) throw new FormatError(`Index ${indices[k]} is out of range (the primitive has ${count} vertices).`, "index", `${pp}.indices`);
  }
  const mode = MODES[p.mode ?? 4];
  return { count, positions: pos.values, normals, uvs, colors, tris: mode === "points" ? new Uint32Array(0) : toTriangles(mode, indices, count, pp) };
}

const expandRgb = (v) => {
  const out = new Float32Array((v.length / 3) * 4);
  for (let i = 0, j = 0; i < v.length; i += 3, j += 4) (out[j] = v[i]), (out[j + 1] = v[i + 1]), (out[j + 2] = v[i + 2]), (out[j + 3] = 1);
  return out;
};

function toTriangles(mode, indices, count, pp) {
  const n = indices ? indices.length : count;
  const at = (i) => (indices ? indices[i] : i);
  if (mode === "triangles") {
    if (n % 3) throw new FormatError("The number of triangle indices is not a multiple of three.", "json", pp);
    return indices ? indices : Uint32Array.from({ length: n }, (_, i) => i);
  }
  if (n < 3) return new Uint32Array(0);
  const out = new Uint32Array((n - 2) * 3);
  for (let i = 0; i < n - 2; i++) {
    if (mode === "fan") (out[i * 3] = at(0)), (out[i * 3 + 1] = at(i + 1)), (out[i * 3 + 2] = at(i + 2));
    else if (i % 2 === 0) (out[i * 3] = at(i)), (out[i * 3 + 1] = at(i + 1)), (out[i * 3 + 2] = at(i + 2));
    else (out[i * 3] = at(i + 1)), (out[i * 3 + 1] = at(i)), (out[i * 3 + 2] = at(i + 2));
  }
  return out;
}

function readDraco(r, p, draco, pp, name) {
  const view = r.view(draco.bufferView);
  let res;
  try {
    res = r.codecs.draco.decode(view.bytes, { attributes: isObj(draco.attributes) ? draco.attributes : {} });
  } catch (e) {
    throw new FormatError(`The Draco data of “${name}” cannot be decoded (${String(e?.message || e).slice(0, 120)}).`, "codec", pp);
  }
  const a = res?.attributes || {};
  if (!(a.POSITION instanceof Float32Array) || a.POSITION.length % 3) throw new FormatError("The Draco decoder returned no positions.", "codec", pp);
  const count = a.POSITION.length / 3;
  const ok = (v, size) => (v instanceof Float32Array && v.length === count * size ? v : null);
  const indices = res.indices instanceof Uint32Array ? res.indices : null;
  if (indices) for (let k = 0; k < indices.length; k++) if (indices[k] >= count) throw new FormatError("The Draco data has an index out of range.", "codec", pp);
  const uvs = [];
  for (let k = 0; k < 8 && ok(a[`TEXCOORD_${k}`], 2); k++) uvs.push(a[`TEXCOORD_${k}`]);
  const colors = [];
  if (ok(a.COLOR_0, 4)) colors.push(a.COLOR_0);
  else if (ok(a.COLOR_0, 3)) colors.push(expandRgb(a.COLOR_0));
  return { count, positions: a.POSITION, normals: ok(a.NORMAL, 3), uvs, colors, tris: toTriangles(MODES[p.mode ?? 4], indices, count, pp) };
}

function readNodes(r, ir) {
  const list = r.count("nodes", r.limits.nodes);
  const cams = r.count("cameras", 4096);
  const lights = arr(r.json.extensions?.KHR_lights_punctual?.lights);
  const parentOf = new Int32Array(list.length).fill(-1);
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const path = `nodes[${i}]`;
    if (!isObj(n)) throw new FormatError("A node must be an object.", "json", path);
    const node = irNode(typeof n.name === "string" ? n.name.slice(0, 256) : "", {});
    if (Array.isArray(n.matrix)) {
      if (n.matrix.length !== 16 || !n.matrix.every(finite)) throw new FormatError("A node matrix needs 16 numbers.", "json", path);
      const d = decompose(n.matrix);
      Object.assign(node, d);
    } else {
      node.p = vec(n.translation, 3, [0, 0, 0]);
      node.q = normQuat(vec(n.rotation, 4, [0, 0, 0, 1]));
      node.s = vec(n.scale, 3, [1, 1, 1]);
    }
    for (const c of arr(n.children)) {
      idx(c, list.length, `${path}.children`);
      if (c === i || parentOf[c] >= 0) throw new FormatError("A node has two parents or is its own child (glTF nodes form trees).", "json", `${path}.children`);
      parentOf[c] = i;
      node.children.push(c);
    }
    if (n.mesh !== undefined) {
      const mi = idx(n.mesh, r.meshMap.length, `${path}.mesh`);
      if (r.meshMap[mi] !== null) {
        node.mesh = r.meshMap[mi];
        node.mats = ir.meshes[node.mesh].mats.slice();
        node.name ||= ir.meshes[node.mesh].name;
      }
    }
    if (n.camera !== undefined) node.camera = readCamera(cams[idx(n.camera, cams.length, `${path}.camera`)], `cameras[${n.camera}]`);
    const lp = n.extensions?.KHR_lights_punctual;
    if (isObj(lp)) node.light = readLight(lights[idx(lp.light, lights.length, `${path}.extensions.KHR_lights_punctual.light`)], path);
    const inst = n.extensions?.EXT_mesh_gpu_instancing;
    if (isObj(inst) && node.mesh !== undefined) node.instances = readInstances(r, inst, `${path}.extensions.EXT_mesh_gpu_instancing`);
    if (n.skin !== undefined) r.report.drop("Skins were not imported; skinned meshes are shown in their rest pose.");
    if (n.extras !== undefined) node.extras = jsonClone(n.extras);
    const kept = keepExtensions(n, r.report, `node “${node.name || i}”`);
    if (kept) node.extensions = kept;
    node.name ||= node.camera ? "Camera" : node.light ? "Light" : `Node ${i + 1}`;
    ir.nodes.push(node);
  }
  // depth (cycles are impossible with one parent each and no self-reference, but a loop of parents is)
  for (let i = 0; i < list.length; i++) {
    let d = 0;
    for (let p = parentOf[i]; p >= 0; p = parentOf[p]) if (++d > r.limits.depth) throw new FormatError(`The node hierarchy is deeper than ${r.limits.depth} levels or has a loop.`, "json", `nodes[${i}]`);
  }
  const scenes = r.count("scenes", 256);
  for (let s = 0; s < scenes.length; s++) {
    const sc = scenes[s];
    if (!isObj(sc)) throw new FormatError("A scene must be an object.", "json", `scenes[${s}]`);
    const roots = arr(sc.nodes).map((x) => idx(x, list.length, `scenes[${s}].nodes`));
    for (const x of roots) if (parentOf[x] >= 0) throw new FormatError("A scene lists a node that is not a root.", "json", `scenes[${s}].nodes`);
    ir.scenes.push({ name: typeof sc.name === "string" ? sc.name.slice(0, 256) : `Scene ${s + 1}`, nodes: roots, ...(sc.extras !== undefined ? { extras: jsonClone(sc.extras) } : {}) });
  }
  if (!ir.scenes.length) ir.scenes.push({ name: "Scene", nodes: list.map((_, i) => i).filter((i) => parentOf[i] < 0) });
  ir.scene = Number.isInteger(r.json.scene) && r.json.scene >= 0 && r.json.scene < ir.scenes.length ? r.json.scene : 0;
}

function readCamera(c, path) {
  if (!isObj(c)) throw new FormatError("A camera must be an object.", "json", path);
  if (c.type === "orthographic") {
    const o = c.orthographic || {};
    const ymag = Math.abs(num(o.ymag, 1)) || 1;
    return { kind: "ortho", fov: 39.6, size: ymag * 2, aspect: Math.abs(num(o.xmag, ymag)) / ymag, near: Math.max(1e-6, num(o.znear, 0.01)), far: Math.max(num(o.zfar, 1000), num(o.znear, 0.01) + 1e-6), name: c.name };
  }
  const p = c.perspective || {};
  const near = Math.max(1e-6, num(p.znear, 0.1));
  const out = { kind: "persp", fov: Math.min(179, Math.max(0.01, num(p.yfov, 0.6911) * DEG)), near, far: finite(p.zfar) && p.zfar > near ? p.zfar : Math.max(near * 1e6, 1000), name: c.name };
  if (finite(p.aspectRatio) && p.aspectRatio > 0) out.aspect = p.aspectRatio;
  if (!finite(p.zfar)) out.infinite = true;
  return out;
}

function readLight(l, path) {
  if (!isObj(l)) throw new FormatError("A light must be an object.", "json", path);
  const kind = l.type === "directional" ? "dir" : l.type === "spot" ? "spot" : "point";
  const out = { kind, color: vec(l.color, 3, [1, 1, 1]), intensity: Math.max(0, num(l.intensity, 1)), name: typeof l.name === "string" ? l.name : undefined };
  if (finite(l.range) && l.range > 0) out.range = l.range;
  if (kind === "spot") {
    const s = l.spot || {};
    out.outer = Math.min(90, Math.max(0, num(s.outerConeAngle, Math.PI / 4) * DEG));
    out.inner = Math.min(out.outer, Math.max(0, num(s.innerConeAngle, 0) * DEG));
  }
  return out;
}

function readInstances(r, inst, path) {
  const at = inst.attributes || {};
  const get = (k, type) => (at[k] !== undefined ? r.accessorOf(at[k], [type], k) : null);
  const t = get("TRANSLATION", "VEC3");
  const q = get("ROTATION", "VEC4");
  const s = get("SCALE", "VEC3");
  const n = (t || q || s)?.count || 0;
  if (n > r.limits.instances) throw new FormatError(`More than ${r.limits.instances} instances.`, "limit", path);
  for (const a of [t, q, s]) if (a && a.count !== n) throw new FormatError("The instance attributes have different counts.", "json", path);
  const out = [];
  for (let i = 0; i < n; i++)
    out.push({
      p: t ? Array.from(t.values.subarray(i * 3, i * 3 + 3)) : [0, 0, 0],
      q: q ? normQuat(Array.from(q.values.subarray(i * 4, i * 4 + 4))) : [0, 0, 0, 1],
      s: s ? Array.from(s.values.subarray(i * 3, i * 3 + 3)) : [1, 1, 1],
    });
  return out;
}

function readAnimations(r, ir) {
  const list = r.count("animations", r.limits.animations);
  let channels = 0;
  let keys = 0;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const path = `animations[${i}]`;
    if (!isObj(a)) throw new FormatError("An animation must be an object.", "json", path);
    const samplers = arr(a.samplers);
    const out = { name: typeof a.name === "string" ? a.name.slice(0, 256) : `Animation ${i + 1}`, channels: [] };
    for (const [k, ch] of arr(a.channels).entries()) {
      const cp = `${path}.channels[${k}]`;
      if (!isObj(ch) || !isObj(ch.target)) throw new FormatError("An animation channel needs a target.", "json", cp);
      const tpath = ch.target.path;
      if (tpath === "weights") {
        r.report.drop("Morph target animations were not imported.");
        continue;
      }
      if (!["translation", "rotation", "scale"].includes(tpath) || ch.target.node === undefined) {
        r.report.drop(`An animation channel (${String(tpath).slice(0, 40)}) was not imported.`);
        continue;
      }
      const node = idx(ch.target.node, ir.nodes.length, `${cp}.target.node`);
      const s = samplers[idx(ch.sampler, samplers.length, `${cp}.sampler`)];
      if (!isObj(s)) throw new FormatError("An animation sampler must be an object.", "json", cp);
      const interp = ["LINEAR", "STEP", "CUBICSPLINE"].includes(s.interpolation ?? "LINEAR") ? s.interpolation ?? "LINEAR" : null;
      if (!interp) throw new FormatError(`Unknown interpolation ${JSON.stringify(s.interpolation)}.`, "json", cp);
      const input = r.accessorOf(s.input, ["SCALAR"], "An animation input");
      const size = tpath === "rotation" ? 4 : 3;
      const output = r.accessorOf(s.output, [size === 4 ? "VEC4" : "VEC3"], "An animation output");
      const n = input.count;
      if (output.count !== n * (interp === "CUBICSPLINE" ? 3 : 1)) throw new FormatError("The animation output count does not match its input.", "json", cp);
      for (let t = 0; t < n; t++) if (input.values[t] < 0 || (t && input.values[t] < input.values[t - 1])) throw new FormatError("Animation times must be zero or more and increasing.", "json", cp);
      keys += n * size;
      if (++channels > r.limits.channels || keys > r.limits.keyframes) throw new FormatError(`The animations have more than ${r.limits.channels} channels or ${r.limits.keyframes} keyframes.`, "limit", path);
      out.channels.push({ node, path: tpath, interp, times: input.values, values: Float32Array.from(output.values) });
    }
    if (out.channels.length) ir.animations.push(out);
  }
}

// ================================================================================================= writing

class Bin {
  constructor() {
    this.parts = [];
    this.length = 0;
    this.views = [];
    this.accessors = [];
  }
  view(bytes, { stride, target } = {}) {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) this.parts.push(new Uint8Array(pad));
    this.length += pad;
    const v = { buffer: 0, byteOffset: this.length, byteLength: bytes.length };
    if (stride) v.byteStride = stride;
    if (target) v.target = target;
    this.parts.push(bytes);
    this.length += bytes.length;
    return this.views.push(v) - 1;
  }
  accessor(acc) {
    return this.accessors.push(acc) - 1;
  }
  bytes() {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const p of this.parts) (out.set(p, o), (o += p.length));
    return out;
  }
}

const u8 = (ta) => new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength);

function minMax(values, size) {
  const min = new Array(size).fill(Infinity);
  const max = new Array(size).fill(-Infinity);
  for (let i = 0; i < values.length; i += size)
    for (let k = 0; k < size; k++) {
      const v = values[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  return { min: min.map((x) => Math.fround(x)), max: max.map((x) => Math.fround(x)) };
}

function floatAccessor(bin, values, type, { minmax = false, target = 34962 } = {}) {
  const size = TYPES[type];
  const acc = { bufferView: bin.view(u8(values), { target }), componentType: 5126, count: values.length / size, type };
  if (minmax) Object.assign(acc, minMax(values, size));
  return bin.accessor(acc);
}

/** Normalized integer accessor (KHR_mesh_quantization): signed bytes (normals, padded to 4 per element) or unsigned shorts/bytes. */
function quantAccessor(bin, values, type, kind) {
  const size = TYPES[type];
  const count = values.length / size;
  if (kind === "i8") {
    const out = new Int8Array(count * 4);
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) out[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, values[i * size + k])) * 127);
    return bin.accessor({ bufferView: bin.view(u8(out), { stride: 4, target: 34962 }), componentType: 5120, normalized: true, count, type });
  }
  if (kind === "u8") {
    const out = new Uint8Array(count * size);
    for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.max(0, Math.min(1, values[i])) * 255);
    return bin.accessor({ bufferView: bin.view(out, { target: 34962 }), componentType: 5121, normalized: true, count, type });
  }
  const out = new Uint16Array(count * size);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.max(0, Math.min(1, values[i])) * 65535);
  return bin.accessor({ bufferView: bin.view(u8(out), { target: 34962 }), componentType: 5123, normalized: true, count, type });
}

const in01 = (v) => v.every((x) => x >= 0 && x <= 1);
const isDefault = (v, d) => (Array.isArray(v) ? v.every((x, i) => Math.abs(x - d[i]) < 1e-9) : v === d);
const r6 = (v) => (Array.isArray(v) ? v.map(round6) : round6(v));

/** Writes an interchange scene as GLB (default) or glTF + bin + images. */
export function writeGltf(ir, { binary = true, name = "scene", quantize = false, report = new Report(binary ? "GLB" : "glTF"), clock = new Clock() } = {}) {
  const bin = new Bin();
  const used = new Set();
  const required = new Set();
  const json = { asset: { version: "2.0", generator: ir.asset?.generator || "OpenFini" } };
  if (ir.asset?.copyright) json.asset.copyright = ir.asset.copyright;
  if (ir.asset?.extras !== undefined) json.asset.extras = ir.asset.extras;
  const files = [];
  const base = fileSafe(baseName(name), "scene");

  // images and textures
  const images = [];
  const imageIndex = new Map();
  const imageOf = (i) => {
    if (imageIndex.has(i)) return imageIndex.get(i);
    const im = ir.images[i];
    if (!im) return null;
    const out = { mimeType: im.mime };
    if (im.name) out.name = im.name;
    if (binary) out.bufferView = bin.view(im.bytes);
    else {
      const file = `${base}_${images.length}_${fileSafe(baseName(im.name || "image"))}.${IMAGE_EXT[im.mime] || "bin"}`;
      files.push({ name: file, bytes: im.bytes, mime: im.mime });
      out.uri = encodeURI(file);
      delete out.mimeType;
    }
    const k = images.push(out) - 1;
    imageIndex.set(i, k);
    return k;
  };
  const samplers = [];
  const samplerKey = new Map();
  const textures = [];
  const textureIndex = new Map();
  const textureOf = (ti) => {
    if (textureIndex.has(ti)) return textureIndex.get(ti);
    const t = ir.textures[ti];
    const img = t ? imageOf(t.image) : null;
    if (img === null) return null;
    const mime = ir.images[t.image].mime;
    const s = { magFilter: t.filter === "nearest" ? 9728 : 9729, minFilter: t.filter === "nearest" ? (t.mip === false ? 9728 : 9984) : t.mip === false ? 9729 : 9987, wrapS: WRAP_GL[t.wrap?.[0]] || 10497, wrapT: WRAP_GL[t.wrap?.[1]] || 10497 };
    const sk = JSON.stringify(s);
    if (!samplerKey.has(sk)) samplerKey.set(sk, samplers.push(s) - 1);
    const out = { sampler: samplerKey.get(sk) };
    if (t.name) out.name = t.name;
    const ext = { "image/webp": "EXT_texture_webp", "image/avif": "EXT_texture_avif", "image/ktx2": "KHR_texture_basisu" }[mime];
    if (ext) {
      out.extensions = { [ext]: { source: img } };
      used.add(ext);
      required.add(ext);
    } else out.source = img;
    const k = textures.push(out) - 1;
    textureIndex.set(ti, k);
    return k;
  };
  const info = (map, extra = {}) => {
    if (!map) return null;
    const t = textureOf(map.texture);
    if (t === null) return null;
    const out = { index: t, ...extra };
    if (map.uv) out.texCoord = map.uv;
    if (map.transform) {
      const tt = {};
      if (map.transform.offset && (map.transform.offset[0] || map.transform.offset[1])) tt.offset = r6(map.transform.offset);
      if (map.transform.rotation) tt.rotation = round6(map.transform.rotation);
      if (map.transform.scale && !isDefault(map.transform.scale, [1, 1])) tt.scale = r6(map.transform.scale);
      if (Object.keys(tt).length) {
        out.extensions = { KHR_texture_transform: tt };
        used.add("KHR_texture_transform");
      }
    }
    return out;
  };

  // materials
  json.materials = ir.materials.map((m) => writeMaterial(m, info, used));

  // meshes: one glTF mesh per (interchange mesh, material slots) pair, sharing the vertex accessors
  const meshCache = new Map();
  const meshes = [];
  let triangles = 0;
  const meshOf = (mi, mats) => {
    const key = `${mi}|${(mats || []).join(",")}`;
    if (meshCache.has(key)) return meshCache.get(key);
    const m = ir.meshes[mi];
    if (!m) return null;
    let geo = meshCache.get(mi);
    if (!geo) {
      geo = buildGeometry(m.data, bin, quantize, used, required, clock);
      meshCache.set(mi, geo);
      triangles += geo.triangles;
    }
    if (!geo.primitives.length) return null;
    const out = {
      primitives: geo.primitives.map((p) => {
        const prim = { attributes: geo.attributes, mode: p.mode };
        if (p.indices !== undefined) prim.indices = p.indices;
        const mat = mats?.[p.slot];
        if (Number.isInteger(mat) && json.materials[mat]) prim.material = mat;
        if (prim.mode === 4) delete prim.mode;
        return prim;
      }),
    };
    if (m.name) out.name = m.name;
    if (m.extras !== undefined) out.extras = m.extras;
    const k = meshes.push(out) - 1;
    meshCache.set(key, k);
    return k;
  };

  // cameras and lights
  const cameras = [];
  const lights = [];
  json.nodes = ir.nodes.map((n) => {
    const out = {};
    if (n.name) out.name = n.name;
    if (!isDefault(n.p, [0, 0, 0])) out.translation = r6(n.p);
    if (!isDefault(n.q, [0, 0, 0, 1])) out.rotation = normQuat(n.q).map((x) => Math.round(x * 1e9) / 1e9);
    if (!isDefault(n.s, [1, 1, 1])) out.scale = r6(n.s);
    if (n.children?.length) out.children = n.children.slice();
    if (Number.isInteger(n.mesh)) {
      const k = meshOf(n.mesh, n.mats);
      if (k !== null) out.mesh = k;
    }
    if (n.camera) out.camera = cameras.push(writeCamera(n.camera)) - 1;
    if (n.light) {
      out.extensions = { KHR_lights_punctual: { light: lights.push(writeLight(n.light)) - 1 } };
      used.add("KHR_lights_punctual");
    }
    if (n.extensions) {
      out.extensions = { ...(out.extensions || {}), ...n.extensions };
      for (const k of Object.keys(n.extensions)) used.add(k);
    }
    if (n.extras !== undefined) out.extras = n.extras;
    return out;
  });
  for (const m of ir.materials) if (m.extensions) for (const k of Object.keys(m.extensions)) used.add(k);

  json.scenes = ir.scenes.map((s) => ({ ...(s.name ? { name: s.name } : {}), nodes: s.nodes.slice(), ...(s.extras !== undefined ? { extras: s.extras } : {}) }));
  json.scene = Math.min(ir.scene || 0, Math.max(0, json.scenes.length - 1));
  if (!json.scenes.length) delete json.scene;

  // animations
  json.animations = ir.animations
    .map((a) => {
      const samplers = [];
      const channels = [];
      for (const ch of a.channels) {
        if (!json.nodes[ch.node]) continue;
        const times = Float32Array.from(ch.times);
        const input = bin.accessor({ bufferView: bin.view(u8(times)), componentType: 5126, count: times.length, type: "SCALAR", ...minMax(times, 1) });
        const output = floatAccessor(bin, Float32Array.from(ch.values), ch.path === "rotation" ? "VEC4" : "VEC3", { target: undefined });
        const s = samplers.push({ input, output, interpolation: ch.interp || "LINEAR" }) - 1;
        channels.push({ sampler: s, target: { node: ch.node, path: ch.path } });
      }
      return channels.length ? { ...(a.name ? { name: a.name } : {}), samplers, channels } : null;
    })
    .filter(Boolean);
  for (const a of json.animations) for (const s of a.samplers) if (s.interpolation === "LINEAR") delete s.interpolation;

  json.meshes = meshes;
  json.cameras = cameras;
  json.textures = textures;
  json.samplers = samplers;
  json.images = images;
  json.accessors = bin.accessors;
  json.bufferViews = bin.views;
  if (lights.length) json.extensions = { KHR_lights_punctual: { lights } };
  const data = bin.bytes();
  if (data.length) json.buffers = [{ byteLength: data.length }];
  if (!binary && data.length) {
    json.buffers[0].uri = encodeURI(`${base}.bin`);
    files.unshift({ name: `${base}.bin`, bytes: data, mime: "application/octet-stream" });
  }
  if (used.size) json.extensionsUsed = [...used].sort();
  if (required.size) json.extensionsRequired = [...required].sort();
  for (const k of Object.keys(json)) if (Array.isArray(json[k]) && !json[k].length) delete json[k];
  report.stats = { ...report.stats, nodes: json.nodes?.length || 0, meshes: meshes.length, materials: json.materials?.length || 0, textures: textures.length, images: images.length, animations: json.animations?.length || 0, triangles };
  if (!binary) {
    const text = JSON.stringify(json, null, 2);
    files.unshift({ name: `${base}.gltf`, bytes: new TextEncoder().encode(text), mime: "model/gltf+json" });
    report.stats.bytes = files.reduce((s, f) => s + f.bytes.length, 0);
    return { files, report, json };
  }
  const glb = packGlb(json, data);
  report.stats.bytes = glb.length;
  return { files: [{ name: `${base}.glb`, bytes: glb, mime: "model/gltf-binary" }], report, json };
}

/** A GLB container of glTF JSON and a binary chunk. */
export function packGlb(json, data) {
  let jb = new TextEncoder().encode(JSON.stringify(json));
  const jpad = (4 - (jb.length % 4)) % 4;
  if (jpad) {
    const t = new Uint8Array(jb.length + jpad).fill(0x20);
    t.set(jb);
    jb = t;
  }
  const bpad = (4 - (data.length % 4)) % 4;
  const total = 12 + 8 + jb.length + (data.length ? 8 + data.length + bpad : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jb.length, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.set(jb, 20);
  if (data.length) {
    const o = 20 + jb.length;
    dv.setUint32(o, data.length + bpad, true);
    dv.setUint32(o + 4, CHUNK_BIN, true);
    out.set(data, o + 8);
  }
  return out;
}

function writeMaterial(m, info, used) {
  const p = { ...PBR_DEFAULTS, ...(m.pbr || {}) };
  const maps = m.maps || {};
  const out = {};
  if (m.name) out.name = m.name;
  const pm = {};
  if (!isDefault(p.baseColor, [1, 1, 1, 1])) pm.baseColorFactor = r6(p.baseColor);
  let t;
  if ((t = info(maps.baseColor))) pm.baseColorTexture = t;
  if (!m.unlit) {
    if (p.metallic !== 1) pm.metallicFactor = round6(p.metallic);
    if (p.roughness !== 1) pm.roughnessFactor = round6(p.roughness);
    if ((t = info(maps.metallicRoughness))) pm.metallicRoughnessTexture = t;
  } else {
    pm.metallicFactor = 0;
    pm.roughnessFactor = 1;
  }
  if (Object.keys(pm).length) out.pbrMetallicRoughness = pm;
  const ext = {};
  if (m.unlit) ext.KHR_materials_unlit = {};
  else {
    if ((t = info(maps.normal, p.normalScale !== 1 ? { scale: round6(p.normalScale) } : {}))) out.normalTexture = t;
    if ((t = info(maps.occlusion, p.occlusionStrength !== 1 ? { strength: round6(p.occlusionStrength) } : {}))) out.occlusionTexture = t;
    if (!isDefault(p.emissive, [0, 0, 0])) out.emissiveFactor = r6(p.emissive.map((x) => Math.min(1, Math.max(0, x))));
    if ((t = info(maps.emissive))) out.emissiveTexture = t;
    if (p.emissiveStrength !== 1) ext.KHR_materials_emissive_strength = { emissiveStrength: round6(p.emissiveStrength) };
    if (p.ior !== 1.5) ext.KHR_materials_ior = { ior: round6(p.ior) };
    if (p.dispersion) ext.KHR_materials_dispersion = { dispersion: round6(p.dispersion) };
    const group = (name, fields) => {
      const o = {};
      for (const [k, v, d, map, extra] of fields) {
        if (map !== undefined) {
          const ti = info(map, extra || {});
          if (ti) o[k] = ti;
        } else if (v !== undefined && !isDefault(v, d) && !(v === Infinity)) o[k] = r6(v);
      }
      if (Object.keys(o).length) ext[name] = o;
    };
    if (p.transmission || maps.transmission) group("KHR_materials_transmission", [["transmissionFactor", p.transmission, 0], ["transmissionTexture", 0, 0, maps.transmission]]);
    if (p.thickness || maps.thickness || p.attenuationDistance !== Infinity || !isDefault(p.attenuationColor, [1, 1, 1]))
      group("KHR_materials_volume", [["thicknessFactor", p.thickness, 0], ["thicknessTexture", 0, 0, maps.thickness], ["attenuationDistance", p.attenuationDistance, Infinity], ["attenuationColor", p.attenuationColor, [1, 1, 1]]]);
    if (p.clearcoat || maps.clearcoat)
      group("KHR_materials_clearcoat", [["clearcoatFactor", p.clearcoat, 0], ["clearcoatTexture", 0, 0, maps.clearcoat], ["clearcoatRoughnessFactor", p.clearcoatRoughness, 0], ["clearcoatRoughnessTexture", 0, 0, maps.clearcoatRoughness], ["clearcoatNormalTexture", 0, 0, maps.clearcoatNormal, p.clearcoatNormalScale !== 1 ? { scale: round6(p.clearcoatNormalScale) } : {}]]);
    if (!isDefault(p.sheenColor, [0, 0, 0]) || maps.sheenColor)
      group("KHR_materials_sheen", [["sheenColorFactor", p.sheenColor, [0, 0, 0]], ["sheenColorTexture", 0, 0, maps.sheenColor], ["sheenRoughnessFactor", p.sheenRoughness, 0], ["sheenRoughnessTexture", 0, 0, maps.sheenRoughness]]);
    if (p.specular !== 1 || !isDefault(p.specularColor, [1, 1, 1]) || maps.specular || maps.specularColor)
      group("KHR_materials_specular", [["specularFactor", p.specular, 1], ["specularTexture", 0, 0, maps.specular], ["specularColorFactor", p.specularColor, [1, 1, 1]], ["specularColorTexture", 0, 0, maps.specularColor]]);
    if (p.iridescence || maps.iridescence)
      group("KHR_materials_iridescence", [["iridescenceFactor", p.iridescence, 0], ["iridescenceTexture", 0, 0, maps.iridescence], ["iridescenceIor", p.iridescenceIor, 1.3], ["iridescenceThicknessMinimum", p.iridescenceThicknessMin, 100], ["iridescenceThicknessMaximum", p.iridescenceThicknessMax, 400], ["iridescenceThicknessTexture", 0, 0, maps.iridescenceThickness]]);
    if (p.anisotropy || maps.anisotropy) group("KHR_materials_anisotropy", [["anisotropyStrength", p.anisotropy, 0], ["anisotropyRotation", p.anisotropyRotation, 0], ["anisotropyTexture", 0, 0, maps.anisotropy]]);
  }
  if (m.side === "double") out.doubleSided = true;
  if (m.blend === "blend" || m.blend === "add") out.alphaMode = "BLEND";
  else if (m.blend === "mask") {
    out.alphaMode = "MASK";
    if (m.alphaCutoff !== 0.5) out.alphaCutoff = round6(m.alphaCutoff);
  }
  if (m.extensions) Object.assign(ext, m.extensions);
  if (Object.keys(ext).length) {
    out.extensions = ext;
    for (const k of Object.keys(ext)) used.add(k);
  }
  if (m.extras !== undefined) out.extras = m.extras;
  return out;
}

function writeCamera(c) {
  if (c.kind === "ortho") {
    const ymag = (c.size || 2) / 2;
    return { type: "orthographic", orthographic: { xmag: round6(ymag * (c.aspect || 1)), ymag: round6(ymag), znear: c.near, zfar: c.far }, ...(c.name ? { name: c.name } : {}) };
  }
  const p = { yfov: round6((c.fov * Math.PI) / 180), znear: c.near };
  if (!c.infinite) p.zfar = c.far;
  if (c.aspect) p.aspectRatio = round6(c.aspect);
  return { type: "perspective", perspective: p, ...(c.name ? { name: c.name } : {}) };
}

function writeLight(l) {
  const out = { type: l.kind === "dir" ? "directional" : l.kind === "spot" ? "spot" : "point" };
  if (l.name) out.name = l.name;
  if (!isDefault(l.color, [1, 1, 1])) out.color = r6(l.color);
  out.intensity = round6(l.intensity);
  if (l.range && l.kind !== "dir") out.range = l.range;
  if (l.kind === "spot") out.spot = { innerConeAngle: round6(((l.inner || 0) * Math.PI) / 180), outerConeAngle: round6(((l.outer ?? 45) * Math.PI) / 180) };
  return out;
}

/** Vertex accessors and per-slot index accessors of one mesh. */
function buildGeometry(d, bin, quantize, used, required, clock) {
  if (!d.faceSizes.length) {
    if (!d.positions.length) return { attributes: {}, primitives: [], triangles: 0 };
    const attributes = { POSITION: floatAccessor(bin, d.positions, "VEC3", { minmax: true }) };
    const pcol = (d.extra || []).find((x) => x.tag === "PCOL");
    if (pcol && pcol.bytes.length === (d.positions.length / 3) * 4) attributes.COLOR_0 = bin.accessor({ bufferView: bin.view(pcol.bytes.slice(), { target: 34962 }), componentType: 5121, normalized: true, count: pcol.bytes.length / 4, type: "VEC4" });
    return { attributes, primitives: [{ mode: 0, slot: 0 }], triangles: 0 };
  }
  const normals = cornerNormalsOf(d);
  const colors = (d.colors || []).map((c) => (c.data instanceof Uint8Array ? Float32Array.from(c.data, (x) => x / 255) : c.data));
  const attrs = [{ data: normals, size: 3 }, ...(d.uvs || []).map((u) => ({ data: u.data, size: 2 })), ...colors.map((c) => ({ data: c, size: 4 }))];
  const split = splitCorners(d.corners, attrs, clock);
  const n = split.count;
  const gather = (data, size, perVertex) => {
    const out = new Float32Array(n * size);
    for (let v = 0; v < n; v++) {
      const s = perVertex ? d.corners[split.source[v]] : split.source[v];
      for (let k = 0; k < size; k++) out[v * size + k] = data[s * size + k];
    }
    return out;
  };
  const attributes = { POSITION: floatAccessor(bin, gather(d.positions, 3, true), "VEC3", { minmax: true }) };
  const nrm = gather(normals, 3, false);
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]);
    if (l > 1e-12) (nrm[i] /= l), (nrm[i + 1] /= l), (nrm[i + 2] /= l);
    else (nrm[i] = 0), (nrm[i + 1] = 1), (nrm[i + 2] = 0);
  }
  const q = (kind) => {
    used.add("KHR_mesh_quantization");
    required.add("KHR_mesh_quantization");
    return kind;
  };
  attributes.NORMAL = quantize ? quantAccessor(bin, nrm, "VEC3", q("i8")) : floatAccessor(bin, nrm, "VEC3");
  (d.uvs || []).forEach((u, k) => {
    const v = gather(u.data, 2, false);
    attributes[`TEXCOORD_${k}`] = quantize && in01(v) ? quantAccessor(bin, v, "VEC2", q("u16")) : floatAccessor(bin, v, "VEC2");
  });
  colors.forEach((c, k) => {
    const v = gather(c, 4, false);
    attributes[`COLOR_${k}`] = quantize && in01(v) ? quantAccessor(bin, v, "VEC4", q("u8")) : floatAccessor(bin, v, "VEC4");
  });
  const { tris, face } = triangulateCorners(d, clock);
  const slots = new Map();
  for (let t = 0; t < face.length; t++) {
    const s = d.faceMats ? d.faceMats[face[t]] : 0;
    if (!slots.has(s)) slots.set(s, []);
    slots.get(s).push(t);
  }
  const big = n > 65535;
  const primitives = [];
  for (const [slot, list] of [...slots].sort((a, b) => a[0] - b[0])) {
    const idxs = big ? new Uint32Array(list.length * 3) : new Uint16Array(list.length * 3);
    list.forEach((t, i) => {
      idxs[i * 3] = split.ofCorner[tris[t * 3]];
      idxs[i * 3 + 1] = split.ofCorner[tris[t * 3 + 1]];
      idxs[i * 3 + 2] = split.ofCorner[tris[t * 3 + 2]];
    });
    const indices = bin.accessor({ bufferView: bin.view(u8(idxs), { target: 34963 }), componentType: big ? 5125 : 5123, count: idxs.length, type: "SCALAR" });
    primitives.push({ mode: 4, slot, indices });
  }
  return { attributes, primitives, triangles: face.length };
}

export { SLOTS };

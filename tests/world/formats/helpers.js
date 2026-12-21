// Shared fixtures of the format tests: a small World model with every feature the exporters map, a tiny PNG, a
// seeded random source and a structural glTF checker (the subset of the Khronos validator's rules that our writer
// must satisfy; the validator itself is not a dependency).
import { deflateSync } from "node:zlib";
import { emptyDocument, materialDefaults } from "../../../app/src/engine/world/schema.js";
import { seededRandom } from "../../../app/src/engine/world/ids.js";
import { meshEntrySync, sha256Sync } from "../../../app/src/engine/world/mesh-body.js";
import { primitive } from "../../../app/src/engine/world/mesh/prims.js";
import { toMeshData } from "../../../app/src/engine/world/mesh/ofwm.js";
import { initialKey } from "../../../app/src/collab/fractional.js";

/** A w × h RGBA PNG filled with one color. */
export function png(w = 2, h = 2, rgba = [255, 0, 0, 255]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc(Buffer.concat([Buffer.from(type, "ascii"), data])), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(rgba).copy(raw, y * (1 + w * 4) + 1 + x * 4);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

/** A World model: a textured box mesh with two material slots, a parametric sphere, a camera, a spot light, a group, animation. */
export function sampleModel() {
  const random = seededRandom(7);
  const model = emptyDocument({ starter: false, title: "Sample", created: "2026-12-01T00:00:00Z", random });
  const scene = Object.keys(model.scenes)[0];
  const bytes = png(4, 4, [200, 100, 50, 255]);
  model.media.md1 = { id: "md1", mime: "image/png", name: "label.png", size: bytes.length, hash: `sha256-${sha256Sync(bytes)}`, w: 4, h: 4, bytes };
  model.textures.t1 = { id: "t1", name: "Label", media: "md1", color: "srgb", wrap: ["repeat", "clamp"], filter: "linear", mip: true };
  const red = { ...materialDefaults("pbr", { name: "Red", baseColor: "#ff0000" }), id: "mt1" };
  red.graph.nodes.g1.in = { baseColor: "#ff0000", alpha: 1, metallic: 0, roughness: 0.25, clearcoat: 0.5, emissive: "#000000" };
  const tex = { ...materialDefaults("pbr", { name: "Label" }), id: "mt2", side: "double" };
  tex.graph.nodes.g1.in = { baseColor: "#ffffff", alpha: 1, metallic: 1, roughness: 1 };
  tex.graph.nodes.g2 = { id: "g2", type: "texture.image", at: [200, 100], in: { image: { tex: "t1" }, offset: [0.25, 0], scale: [2, 2] } };
  tex.graph.links = [["g2", "color", "g1", "baseColor"], ["g2", "alpha", "g1", "alpha"]];
  model.materials.mt1 = red;
  model.materials.mt2 = tex;
  const box = toMeshData(primitive({ kind: "box", size: [1, 2, 1] }));
  box.faceMats = Uint16Array.from({ length: box.faceSizes.length }, (_, i) => (i < 2 ? 1 : 0));
  model.meshes.m1 = meshEntrySync(box, { id: "m1", name: "Box" });
  const k = (i, n) => initialKey(i, n);
  model.nodes = {
    n1: { id: "n1", type: "group", name: "Rig", scene, parent: null, ord: k(0, 3), xf: { p: [1, 0, 0], r: [0, 90, 0], s: [1, 1, 1], ro: "XYZ" } },
    n2: { id: "n2", type: "mesh", name: "Box", scene, parent: "n1", ord: k(0, 2), xf: { p: [0, 1, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, mesh: "m1", mods: [], mats: ["mt1", "mt2"], anim: { "xf.p.1": { kf: [{ t: 0, v: 1 }, { t: 2, v: 3 }] }, "xf.r.1": { kf: [{ t: 0, v: 0 }, { t: 2, v: 180 }] } } },
    n3: { id: "n3", type: "mesh", name: "Ball", scene, parent: "n1", ord: k(1, 2), xf: { p: [0, 0, 2], r: [0, 0, 0], s: [0.5, 0.5, 0.5], ro: "XYZ" }, prim: { kind: "sphere", radius: 0.5, segments: 12, rings: 6 }, mods: [], mats: ["mt1"] },
    n4: { id: "n4", type: "camera", name: "Cam", scene, parent: null, ord: k(1, 3), xf: { p: [0, 1.5, 6], r: [-10, 0, 0], s: [1, 1, 1], ro: "XYZ" }, cam: { kind: "persp", fov: 40, near: 0.1, far: 500, sensor: 36, dof: { on: false, focus: 5, fstop: 2.8, target: null } } },
    n5: { id: "n5", type: "light", name: "Spot", scene, parent: null, ord: k(2, 3), xf: { p: [2, 4, 2], r: [-45, 0, 0], s: [1, 1, 1], ro: "XYZ" }, light: { kind: "spot", color: "#ffeedd", power: 800, unit: "lm", range: 0, cone: 30, penumbra: 0.25, shadow: { on: true, res: 2048, bias: -0.0001, normalBias: 0.02, soft: 1 } } },
  };
  model.scenes[scene].camera = "n4";
  model.timeline = { ...model.timeline, end: 2 };
  return model;
}

/** Splits GLB bytes into { json, bin }. */
export function unpackGlb(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jl = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jl)));
  let bin = null;
  if (20 + jl < bytes.length) {
    const bl = dv.getUint32(20 + jl, true);
    bin = bytes.subarray(28 + jl, 28 + jl + bl);
  }
  return { json, bin };
}

const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

/**
 * Structural checks of a written glTF (the rules of the Khronos validator our writer can break): references in range,
 * buffer views inside the buffer and 4-byte aligned, accessors inside their views with aligned strides, POSITION
 * min/max present and correct, indices in range, extensionsRequired ⊆ extensionsUsed, GLB chunk alignment.
 * Returns a list of problems (empty when fine).
 */
export function checkGltf(json, bin, glbBytes = null) {
  const out = [];
  const p = (m) => out.push(m);
  if (json.asset?.version !== "2.0") p("asset.version");
  const len = (k) => (json[k] || []).length;
  for (const r of json.extensionsRequired || []) if (!(json.extensionsUsed || []).includes(r)) p(`required ${r} not used`);
  const views = json.bufferViews || [];
  const blen = json.buffers?.[0]?.byteLength || 0;
  if (bin && bin.length < blen) p("bin shorter than buffer");
  views.forEach((v, i) => {
    if (v.byteOffset % 4) p(`view ${i} unaligned`);
    if (v.byteOffset + v.byteLength > blen) p(`view ${i} outside buffer`);
    if (v.byteStride && (v.byteStride % 4 || v.byteStride < 4)) p(`view ${i} stride`);
  });
  const dv = bin ? new DataView(bin.buffer, bin.byteOffset, bin.byteLength) : null;
  const read = (a) => {
    const v = views[a.bufferView];
    const size = SIZES[a.type];
    const cb = BYTES[a.componentType];
    const stride = v.byteStride || size * cb;
    const vals = [];
    const get = { 5120: "getInt8", 5121: "getUint8", 5122: "getInt16", 5123: "getUint16", 5125: "getUint32", 5126: "getFloat32" }[a.componentType];
    for (let e = 0; e < a.count; e++) for (let k = 0; k < size; k++) vals.push(dv[get](v.byteOffset + (a.byteOffset || 0) + e * stride + k * cb, true));
    return vals;
  };
  (json.accessors || []).forEach((a, i) => {
    if (a.bufferView === undefined || a.bufferView >= views.length) return p(`accessor ${i} view`);
    const v = views[a.bufferView];
    const elem = SIZES[a.type] * BYTES[a.componentType];
    const stride = v.byteStride || elem;
    if (((a.byteOffset || 0) + v.byteOffset) % BYTES[a.componentType]) p(`accessor ${i} misaligned`);
    if ((a.byteOffset || 0) + stride * (a.count - 1) + elem > v.byteLength) p(`accessor ${i} outside view`);
    if (elem < 4 && !v.byteStride && json.meshes?.some((m) => m.primitives.some((pr) => Object.values(pr.attributes).includes(i))) && elem % 4) p(`vertex accessor ${i} element not 4-byte aligned`);
  });
  for (const [mi, m] of (json.meshes || []).entries())
    for (const pr of m.primitives) {
      const pos = json.accessors[pr.attributes.POSITION];
      if (!pos || !pos.min || !pos.max) p(`mesh ${mi} POSITION min/max`);
      else if (dv) {
        const vals = read(pos);
        for (let k = 0; k < 3; k++) {
          const comp = vals.filter((_, j) => j % 3 === k);
          if (Math.fround(Math.min(...comp)) !== pos.min[k] || Math.fround(Math.max(...comp)) !== pos.max[k]) p(`mesh ${mi} POSITION bounds`);
        }
      }
      const counts = new Set(Object.values(pr.attributes).map((a) => json.accessors[a].count));
      if (counts.size !== 1) p(`mesh ${mi} attribute counts differ`);
      if (pr.indices !== undefined && dv) {
        const ia = json.accessors[pr.indices];
        if (![5121, 5123, 5125].includes(ia.componentType)) p(`mesh ${mi} index type`);
        if (read(ia).some((x) => x >= pos.count)) p(`mesh ${mi} index range`);
        if ((pr.mode ?? 4) === 4 && ia.count % 3) p(`mesh ${mi} index count`);
      }
      if (pr.material !== undefined && pr.material >= len("materials")) p(`mesh ${mi} material`);
    }
  (json.nodes || []).forEach((n, i) => {
    if (n.mesh !== undefined && n.mesh >= len("meshes")) p(`node ${i} mesh`);
    if (n.camera !== undefined && n.camera >= len("cameras")) p(`node ${i} camera`);
    for (const c of n.children || []) if (c >= len("nodes") || c === i) p(`node ${i} child`);
    if (n.rotation && Math.abs(Math.hypot(...n.rotation) - 1) > 1e-5) p(`node ${i} rotation not unit`);
  });
  (json.textures || []).forEach((t, i) => {
    const s = t.source ?? Object.values(t.extensions || {})[0]?.source;
    if (s === undefined || s >= len("images")) p(`texture ${i} source`);
  });
  for (const a of json.animations || [])
    for (const s of a.samplers) {
      const inp = json.accessors[s.input];
      if (!inp.min || !inp.max) p("animation input min/max");
      if (dv) {
        const t = read(inp);
        if (t.some((x, i) => i && x <= t[i - 1])) p("animation times not increasing");
      }
    }
  if (glbBytes) {
    const d = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
    if (d.getUint32(8, true) !== glbBytes.length) p("GLB length");
    if (d.getUint32(12, true) % 4) p("GLB JSON chunk padding");
  }
  return out;
}

/** A deterministic byte mutator for fuzzing. */
export function mutator(seed) {
  let s = seed >>> 0 || 1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  return (bytes) => {
    const b = Uint8Array.from(bytes);
    const kind = rnd();
    if (kind < 0.2) return b.subarray(0, Math.floor(rnd() * b.length));
    const n = 1 + Math.floor(rnd() * 8);
    for (let i = 0; i < n; i++) {
      const at = Math.floor(rnd() * b.length);
      b[at] = rnd() < 0.3 ? 0xff : Math.floor(rnd() * 256);
    }
    return b;
  };
}

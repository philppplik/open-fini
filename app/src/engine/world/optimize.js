// Optimization of a World model for export and `ofini world optimize` (docs/concepts/world-studio.md §9). Pure.
//
//   optimize(model, opts) → Promise<{ model, report }>
//     opts (each step on unless set to false; numbers as noted):
//       dedupe     meshes with the same body, materials and textures with the same settings, media with the same bytes
//       weld       merge vertices closer than `weld` meters (true = exact duplicates only); faces that collapse go
//       prune      remove meshes, materials, textures and media nothing refers to
//       simplify   a ratio (0–1) or { ratio?, maxTris? }        ┐ need the meshoptimizer module (T3), passed as
//       reorder    vertex cache and overdraw order              ┘ `codecs.meshopt` ({ simplify, reorder }); skipped
//                                                                 with a note without it
//       textureMax resize images to at most this many pixels    ┐ need an image codec (`images.resize(bytes, mime,
//       webp / avif convert images where the target allows      ┘ { max, to })` → { bytes, mime, w, h }), which the
//                                                                 app provides from a worker; skipped without it
//     Quantization and meshopt compression happen when writing glTF (export.js ▸ quantize; meshopt with T3).
//   The report: { steps: [{ step, detail }], skipped, before, after } with counts and bytes (mesh bodies + media).
import { readBody, meshEntry } from "./mesh-body.js";
import { canonical } from "./serialize.js";
import { hardReferences, validate } from "./validate.js";
import { weldPositions } from "./formats/common.js";
import { polygonsToMesh } from "./formats/interchange.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v);

/** Counts and bytes of a model (what the optimization report compares). */
export function modelStats(model) {
  const meshes = Object.values(model.meshes || {});
  const media = Object.values(model.media || {});
  return {
    meshes: meshes.length,
    materials: Object.keys(model.materials || {}).length,
    textures: Object.keys(model.textures || {}).length,
    media: media.length,
    vertices: meshes.reduce((s, m) => s + (m.counts?.v || 0), 0),
    faces: meshes.reduce((s, m) => s + (m.counts?.f || 0), 0),
    bytes: meshes.reduce((s, m) => s + (m.size || 0), 0) + media.reduce((s, m) => s + (m.size || m.bytes?.length || 0), 0),
  };
}

/** Replaces references to ids in `map` (old → new) throughout the model (nodes, textures, material graphs). */
function remap(model, map) {
  if (!map.size) return model;
  const r = (v) => (typeof v === "string" && map.has(v) ? map.get(v) : v);
  const nodes = {};
  for (const [id, n] of Object.entries(model.nodes)) {
    let c = n;
    if (n.mesh && map.has(n.mesh)) c = { ...c, mesh: r(n.mesh) };
    if (Array.isArray(n.mats) && n.mats.some((m) => map.has(m))) c = { ...c, mats: n.mats.map(r) };
    nodes[id] = c;
  }
  const textures = {};
  for (const [id, t] of Object.entries(model.textures || {})) textures[id] = t.media && map.has(t.media) ? { ...t, media: r(t.media) } : t;
  const envs = {};
  for (const [id, e] of Object.entries(model.envs || {})) envs[id] = e.media && map.has(e.media) ? { ...e, media: r(e.media) } : e;
  const materials = {};
  for (const [id, m] of Object.entries(model.materials || {})) {
    let changed = false;
    const gnodes = {};
    for (const [gid, g] of Object.entries(m.graph?.nodes || {})) {
      let inp = g.in;
      for (const [k, v] of Object.entries(g.in || {}))
        if (isObj(v) && typeof v.tex === "string" && map.has(v.tex)) {
          inp = inp === g.in ? { ...g.in } : inp;
          inp[k] = { tex: r(v.tex) };
          changed = true;
        }
      gnodes[gid] = inp === g.in ? g : { ...g, in: inp };
    }
    materials[id] = changed ? { ...m, graph: { ...m.graph, nodes: gnodes } } : m;
  }
  const scenes = {};
  for (const [id, s] of Object.entries(model.scenes)) scenes[id] = s.env && map.has(s.env) ? { ...s, env: r(s.env) } : s;
  return { ...model, nodes, textures, envs, materials, scenes };
}

/** Merges entries of `mapName` with the same `key(entry)`, keeping the first (by id order). */
function dedupe(model, mapName, key) {
  const seen = new Map();
  const map = new Map();
  for (const id of Object.keys(model[mapName] || {}).sort()) {
    const k = key(model[mapName][id]);
    if (k === null) continue;
    if (seen.has(k)) map.set(id, seen.get(k));
    else seen.set(k, id);
  }
  if (!map.size) return { model, removed: 0 };
  const entries = { ...model[mapName] };
  for (const id of map.keys()) delete entries[id];
  return { model: remap({ ...model, [mapName]: entries }, map), removed: map.size };
}

const without = (o, keys) => {
  const out = {};
  for (const [k, v] of Object.entries(o)) if (!keys.includes(k)) out[k] = v;
  return out;
};

/** Ids of entries something refers to (validate.js ▸ hardReferences plus soft ones). */
function referenced(model) {
  const used = new Set();
  for (const r of hardReferences(model)) used.add(r.id);
  for (const s of Object.values(model.scenes)) for (const k of ["env", "render", "camera"]) if (s[k]) used.add(s[k]);
  return used;
}

/** Runs the optimization (see the header). */
export async function optimize(input, opts = {}) {
  let model = input;
  const steps = [];
  const skipped = [];
  const before = modelStats(model);
  const on = (k) => opts[k] !== false;

  if (on("dedupe")) {
    let r = dedupe(model, "media", (m) => (m.hash ? `${m.hash}:${m.mime}` : null));
    model = r.model;
    const media = r.removed;
    r = dedupe(model, "textures", (t) => JSON.stringify(canonical({ ...without(t, ["id", "name"]) })));
    model = r.model;
    const textures = r.removed;
    r = dedupe(model, "meshes", (m) => m.hash || null);
    model = r.model;
    const meshes = r.removed;
    r = dedupe(model, "materials", (m) => JSON.stringify(without(m, ["id", "name"])));
    model = r.model;
    const materials = r.removed;
    steps.push({ step: "dedupe", detail: { meshes, materials, textures, media } });
  }

  if (on("weld")) {
    const eps = typeof opts.weld === "number" && opts.weld > 0 ? opts.weld : 0;
    const meshes = { ...model.meshes };
    let merged = 0;
    let dropped = 0;
    for (const [id, e] of Object.entries(model.meshes)) {
      if (!(e.body instanceof Uint8Array)) continue;
      const d = readBody(e.body);
      if (!d.faceSizes.length) continue;
      const w = weldPositions(d.positions, { epsilon: eps });
      if (w.count === d.positions.length / 3) continue;
      const corners = Uint32Array.from(d.corners, (c) => w.remap[c]);
      const colors = d.colors.map((c) => ({ name: c.name, data: c.data instanceof Uint8Array ? Float32Array.from(c.data, (x) => x / 255) : c.data, perCorner: true }));
      const res = polygonsToMesh({ positions: w.positions, faceSizes: d.faceSizes, corners, faceMats: d.faceMats, smooth: d.faceSmooth || undefined, normals: d.normals, normalsPerCorner: true, uvs: d.uvs.map((u) => ({ ...u, perCorner: true })), colors, extra: d.extra }, { weld: false });
      merged += d.positions.length / 3 - res.data.positions.length / 3;
      dropped += res.dropped;
      const next = await meshEntry(res.data, { id, name: e.name });
      if (e.extras !== undefined) next.extras = e.extras;
      meshes[id] = next;
    }
    model = { ...model, meshes };
    steps.push({ step: "weld", detail: { vertices: merged, faces: dropped } });
  }

  if (opts.simplify !== undefined && opts.simplify !== false) {
    if (typeof opts.codecs?.meshopt?.simplify !== "function") skipped.push("simplify (needs the meshoptimizer module)");
    else {
      const meshes = { ...model.meshes };
      for (const [id, e] of Object.entries(model.meshes)) {
        if (!(e.body instanceof Uint8Array)) continue;
        const target = typeof opts.simplify === "number" ? { ratio: opts.simplify } : opts.simplify;
        const out = await opts.codecs.meshopt.simplify(readBody(e.body), target);
        if (out) meshes[id] = await meshEntry(out, { id, name: e.name });
      }
      model = { ...model, meshes };
      steps.push({ step: "simplify", detail: typeof opts.simplify === "number" ? { ratio: opts.simplify } : opts.simplify });
    }
  }
  if (opts.reorder) {
    if (typeof opts.codecs?.meshopt?.reorder !== "function") skipped.push("reorder (needs the meshoptimizer module)");
    else {
      const meshes = { ...model.meshes };
      for (const [id, e] of Object.entries(model.meshes)) if (e.body instanceof Uint8Array) meshes[id] = await meshEntry(await opts.codecs.meshopt.reorder(readBody(e.body)), { id, name: e.name });
      model = { ...model, meshes };
      steps.push({ step: "reorder", detail: {} });
    }
  }
  if (opts.textureMax || opts.webp || opts.avif) {
    if (typeof opts.images?.resize !== "function") skipped.push("texture resizing and conversion (needs an image codec)");
    else {
      const media = { ...model.media };
      let changed = 0;
      for (const [id, m] of Object.entries(model.media)) {
        if (!(m.bytes instanceof Uint8Array) || !/^image\/(png|jpeg|webp|avif)$/.test(m.mime)) continue;
        const big = opts.textureMax && ((m.w || 0) > opts.textureMax || (m.h || 0) > opts.textureMax);
        const to = opts.avif ? "image/avif" : opts.webp ? "image/webp" : m.mime;
        if (!big && to === m.mime) continue;
        const out = await opts.images.resize(m.bytes, m.mime, { max: opts.textureMax || 0, to });
        if (!out?.bytes || out.bytes.length >= m.bytes.length * (big ? 4 : 1)) continue;
        const { sha256 } = await import("./mesh-body.js");
        media[id] = { ...m, mime: out.mime || to, bytes: out.bytes, size: out.bytes.length, hash: `sha256-${await sha256(out.bytes)}`, ...(out.w ? { w: out.w } : {}), ...(out.h ? { h: out.h } : {}) };
        changed++;
      }
      model = { ...model, media };
      steps.push({ step: "textures", detail: { images: changed } });
    }
  }

  if (on("prune")) {
    const removed = { meshes: 0, materials: 0, textures: 0, media: 0 };
    // materials before textures before media: removing one can free the next
    for (const mapName of ["meshes", "materials", "textures", "media"]) {
      const used = referenced(model);
      const entries = {};
      for (const [id, e] of Object.entries(model[mapName] || {})) {
        if (used.has(id)) entries[id] = e;
        else removed[mapName]++;
      }
      model = { ...model, [mapName]: entries };
    }
    steps.push({ step: "prune", detail: removed });
  }

  const res = validate(model);
  if (!res.ok) throw new Error(`Optimization produced an invalid model (${res.errors[0].path}: ${res.errors[0].message}).`);
  const after = modelStats(model);
  return { model, report: { steps, skipped, before, after } };
}

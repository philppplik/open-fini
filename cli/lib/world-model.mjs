// World scenes in the command line tool (`ofini world`, docs/cli.md ▸ World): reading a scene from an `.ofini` file or
// from any 3D format of docs/concepts/world-studio.md §9 (read as a temporary World model), writing it back, the
// starter templates of `ofini new world`, and the geometry helpers the commands share (base meshes, the modifier
// stack, bounds). The scene logic itself is the engine's (app/src/engine/world/), so the CLI, the studio and the
// assistant agree.
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, dirname, basename, extname, sep } from "node:path";
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { auroraIsle } from "../../app/src/world/templates/aurora-isle.js";
import { loadModel, storeModel, bodyProblems, KIND } from "../../app/src/engine/world/format.js";
import { validate } from "../../app/src/engine/world/validate.js";
import { emptyDocument, entryDefaults, materialDefaults, lightDefaults } from "../../app/src/engine/world/schema.js";
import { apply } from "../../app/src/engine/world/ops.js";
import { detectFormat, FORMATS, importFile } from "../../app/src/engine/world/formats/index.js";
import { readBody, meshEntry, meshBounds } from "../../app/src/engine/world/mesh-body.js";
import { primitive } from "../../app/src/engine/world/mesh/prims.js";
import { shapeMesh } from "../../app/src/engine/world/mesh/shapes.js";
import { toMeshData, fromMeshData } from "../../app/src/engine/world/mesh/ofwm.js";
import { evaluate, isActive, modRefs } from "../../app/src/engine/world/mods/index.js";
import { materialTexture } from "../../app/src/engine/world/material/height.js";
import { newId, seededRandom, ID_PREFIX } from "../../app/src/engine/world/ids.js";
import { sceneList, walk, worldMatrix, multiply } from "../../app/src/engine/world/tree.js";
import { looksLikeZip } from "../../app/src/core/doctor/zip.js";
import { CliError, EXIT, readOfini, writeOfini } from "./project.mjs";
import { UsageError } from "./args.mjs";

export { KIND };
export const WORLD_TEMPLATES = [
  { id: "blank", label: "Camera and key light" },
  { id: "empty", label: "Camera and key light" },
  { id: "studio", label: "Studio: floor, props and three lights" },
  { id: "product", label: "Product on a pedestal with a light rig" },
  { id: "turntable", label: "Product turning on its pedestal (4 s loop)" },
  { id: "aurora-isle", label: "Aurora Isle: an animated island at dusk (24 s loop)" },
];

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------------------------------------ templates

function run(model, ops) {
  return apply(model, { op: "batch", ops }).model;
}

/** A new World model for `ofini new world` (templates: WORLD_TEMPLATES). */
export function worldStarter({ title = "Untitled world", template = "empty", random = Math.random } = {}) {
  if (template === "aurora-isle") return auroraIsle({ title, random });
  let model = emptyDocument({ title, random });
  if (template === "empty" || template === "blank") return storeModel(model);
  const cam = Object.values(model.nodes).find((n) => n.type === "camera");
  const key = Object.values(model.nodes).find((n) => n.type === "light");
  const mat = (id, name, baseColor) => ({ op: "material.create", id, fields: { ...materialDefaults("pbr", { name, baseColor }) } });
  const ops = [];
  const light = (name, kind, p, power) => ({ op: "node.create", type: "light", fields: { name, xf: { p, r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, light: { ...lightDefaults(kind), power } } });
  if (template === "studio") {
    ops.push(mat("mt1", "Floor", "#d9d9de"), mat("mt2", "Red", "#c0392b"), mat("mt3", "Steel", "#b8bcc4"));
    ops.push({ op: "node.create", type: "mesh", fields: { name: "Floor", prim: { kind: "plane", size: 12 }, mats: ["mt1"] } });
    ops.push({ op: "node.create", type: "mesh", id: "nbox", fields: { name: "Box", xf: { p: [-0.8, 0.5, 0], r: [0, 25, 0], s: [1, 1, 1], ro: "XYZ" }, prim: { kind: "box", size: [1, 1, 1] }, mats: ["mt2"] } });
    ops.push({ op: "node.create", type: "mesh", fields: { name: "Ball", xf: { p: [0.8, 0.5, 0.3], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, prim: { kind: "sphere", radius: 0.5, segments: 32, rings: 16 }, mats: ["mt3"] } });
    ops.push(light("Fill light", "point", [-3, 2, 3], 300), light("Rim light", "point", [0, 3, -3], 500));
    ops.push({ op: "node.update", id: cam.id, set: { xf: { p: [3.2, 2.2, 5], r: [-17, 33, 0], s: [1, 1, 1], ro: "YXZ" } } });
  } else {
    ops.push(mat("mt1", "Pedestal", "#e8e8ec"), mat("mt2", "Product", "#2f6fdb"));
    ops.push({ op: "node.create", type: "mesh", fields: { name: "Floor", prim: { kind: "plane", size: 12 }, mats: ["mt1"] } });
    ops.push({ op: "node.create", type: "mesh", fields: { name: "Pedestal", xf: { p: [0, 0.05, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, prim: { kind: "cylinder", radius: 0.8, depth: 0.1, vertices: 48 }, mats: ["mt1"] } });
    const subject = { name: "Product", xf: { p: [0, 0.6, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" }, prim: { kind: "rounded-box", size: [0.8, 0.9, 0.5], radius: 0.08, segments: 4 }, mats: ["mt2"] };
    if (template === "turntable") subject.anim = { "xf.r.1": { kf: [{ t: 0, v: 0 }, { t: 4, v: 360, e: "linear" }] } };
    ops.push({ op: "node.create", type: "mesh", id: "nsubj", fields: subject });
    ops.push(light("Fill light", "point", [-3, 1.5, 3], 250), light("Rim light", "point", [2, 2.5, -3], 400));
    ops.push({ op: "node.update", id: cam.id, set: { xf: { p: [2.4, 1.7, 3.6], r: [-15, 33, 0], s: [1, 1, 1], ro: "YXZ" } } });
  }
  ops.push({ op: "node.update", id: key.id, set: { name: "Key light", xf: { p: [3, 5, 3], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } } });
  model = run(model, ops);
  return storeModel(model);
}

/** A new `.ofini` document for a World model. */
export function newWorldDoc(model, name = "Untitled world") {
  const doc = new Doc({ name, studio: "world", width: 1920, height: 1080, pages: 1 });
  doc.office = new OfficeProject(storeModel(model), KIND);
  return doc;
}

// ------------------------------------------------------------------------------------------------ reading and writing

const sidecarResolver = (input) => {
  if (!input.abs) return () => null;
  const base = dirname(input.abs);
  return (path) => {
    try {
      const p = resolve(base, String(path).split("?")[0]);
      if (p !== base && !p.startsWith(base + sep)) return null;
      return existsSync(p) && statSync(p).isFile() ? new Uint8Array(readFileSync(p)) : null;
    } catch {
      return null;
    }
  };
};

/**
 * Reads a scene from file bytes: an `.ofini` file whose project is a World scene, or any 3D format World imports.
 * @returns {Promise<{ model, load, source: "ofini"|"import", format: string, doc?, entries?, report?, name }>}
 *   load: { errors, warnings, notes, readOnly, newer }
 */
export async function readWorld(input, flags = {}) {
  const { bytes, name } = input;
  if (looksLikeZip(bytes) && detectFormat(name, null) === null) {
    const { doc, entries } = readOfini(bytes, name);
    if (doc.office?.kind !== KIND) throw new CliError(`${name} is not a World scene (it is a ${doc.office?.kind || (doc.web ? "website" : doc.studio || "design")} project).`, EXIT.PROBLEMS);
    let load;
    try {
      load = loadModel(doc.office.model);
    } catch (e) {
      throw new CliError(`${name}: ${e.message}`, EXIT.PROBLEMS);
    }
    return { model: load.model, load, source: "ofini", format: "ofini", doc, entries, name };
  }
  const format = detectFormat(name, bytes);
  if (!format) throw new CliError(`${name}: not a World scene (.ofini) or a supported 3D file (${Object.values(FORMATS).map((f) => `.${f.ext[0]}`).join(", ")}).`, EXIT.UNSUPPORTED);
  let res;
  try {
    res = await importFile(name, bytes, { format, random: seededRandom(1), resolve: sidecarResolver(input), up: flags["in-up"], units: flags["in-units"] });
  } catch (e) {
    throw new CliError(`${name}: ${e.detail || e.message}`, EXIT.PROBLEMS);
  }
  const v = validate(res.model);
  const load = { errors: v.errors, warnings: v.warnings, notes: [], readOnly: false, newer: false };
  return { model: res.model, load, source: "import", format, report: res.report.toJSON ? res.report.toJSON() : res.report, name };
}

/** Everything wrong with a scene: schema problems and mesh bodies against their hashes. */
export function problemsOf(state, { hash = true } = {}) {
  const errors = state.load.errors.map((p) => ({ severity: "error", code: p.code, path: p.path, message: p.message }));
  const warnings = state.load.warnings.map((p) => ({ severity: "warning", code: p.code, path: p.path, message: p.message }));
  if (state.source === "ofini" && !state.load.newer) for (const p of bodyProblems(state.model, { hash })) errors.push({ severity: "error", code: p.code, path: p.path, message: p.message });
  return { errors, warnings };
}

/** Refuses to change a scene this version cannot write safely. */
export function assertWritable(state) {
  if (state.load.newer) throw new CliError(`${state.name} was made by a newer OpenFini (World schema ${state.model.schema}); it is read-only here.`, EXIT.PROBLEMS);
  if (state.load.errors.length) throw new CliError(`${state.name} has ${state.load.errors.length} validation error(s); repair it first (ofini world validate ${state.name}).`, EXIT.PROBLEMS);
}

/** `.ofini` bytes of a scene after a change: the container it came from (other parts kept), or a new document. */
export function worldBytes(state, model, name) {
  if (state?.source === "ofini") {
    state.doc.office.model = storeModel(model);
    return writeOfini(state.doc, state.entries);
  }
  return writeOfini(newWorldDoc(model, name || model.meta?.title || "Untitled world"));
}

// ------------------------------------------------------------------------------------------------ geometry

function invert4(m) {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det, (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det, (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det, (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det, (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det,
  ];
}

/** The base kernel mesh of a node (body, primitive or shape), or null (cameras, lights, text, groups). */
export function baseMesh(model, node) {
  try {
    if (typeof node.mesh === "string") {
      const body = model.meshes?.[node.mesh]?.body;
      return body instanceof Uint8Array ? fromMeshData(readBody(body)) : null;
    }
    if (node.type === "mesh" && node.prim) return primitive(node.prim);
    if (node.type === "shape3d") return shapeMesh(node.path, node.op);
  } catch {
    return null;
  }
  return null;
}

const activeMods = (node) => (Array.isArray(node.mods) ? node.mods : []).filter((m) => isActive(m, { mode: "render" }));

/** The mesh of a node after its modifier stack (render quality): { mesh, warnings } or null without geometry. */
export async function evaluatedMesh(model, node) {
  const base = baseMesh(model, node);
  if (!base) return null;
  const mods = activeMods(node);
  if (!mods.length) return { mesh: base, warnings: [], mods: 0 };
  const matrix = worldMatrix(model, node.id);
  const inv = invert4(matrix);
  const refs = {};
  for (const mod of mods)
    for (const id of modRefs(mod)) {
      const rn = model.nodes[id];
      const m = rn ? baseMesh(model, rn) : null;
      if (m && inv) refs[id] = { mesh: m, matrix: multiply(inv, worldMatrix(model, id)) };
    }
  const r = await evaluate(base, mods, { mode: "render", node: node.id, matrix, refs, texture: materialTexture(model.materials || {}) });
  return { mesh: r.mesh, warnings: r.warnings || [], mods: mods.length };
}

/**
 * A copy of the model in which every node with active modifiers carries the evaluated mesh as its own mesh entry (and
 * no modifiers), so renderers and exporters that ignore modifiers show the result.
 * @returns {Promise<{ model, baked: number, warnings: { node: string, message: string }[] }>}
 */
export async function bakeModifiers(model) {
  const nodes = { ...model.nodes };
  const meshes = { ...model.meshes };
  const warnings = [];
  const taken = new Set([...Object.keys(model.nodes), ...Object.keys(model.meshes || {})]);
  let baked = 0;
  for (const n of Object.values(model.nodes)) {
    if ((n.type !== "mesh" && n.type !== "shape3d") || !activeMods(n).length) continue;
    const r = await evaluatedMesh(model, n);
    for (const w of r?.warnings || []) warnings.push({ node: n.id, message: w.message || String(w.code) });
    if (!r) continue;
    const id = newId(ID_PREFIX.mesh, taken);
    taken.add(id);
    meshes[id] = await meshEntry(toMeshData(r.mesh), { id, name: n.name || id });
    const { prim: _p, path: _path, op: _op, mods: _mods, ...rest } = n;
    nodes[n.id] = { ...rest, type: "mesh", mesh: id };
    baked++;
  }
  return { model: baked ? { ...model, nodes, meshes } : model, baked, warnings };
}

/** Bounds of a scene in world space: { min, max } or null when it has no geometry. Modifiers are not applied. */
export function sceneBounds(model, sceneId) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const cache = new Map();
  walk(model, sceneId, (n) => {
    if (n.visible === false) return false;
    const src = n.type === "instance" ? model.nodes[n.of] : n;
    if (!src) return true;
    const key = src.mesh || `${src.id}`;
    let b = cache.get(key);
    if (b === undefined) {
      const m = baseMesh(model, src);
      b = m && m.positions.length ? meshBounds(m) : null;
      cache.set(key, b);
    }
    if (!b) return true;
    const w = worldMatrix(model, n.id);
    for (let k = 0; k < 8; k++) {
      const x = k & 1 ? b[1][0] : b[0][0];
      const y = k & 2 ? b[1][1] : b[0][1];
      const z = k & 4 ? b[1][2] : b[0][2];
      const p = [w[0] * x + w[4] * y + w[8] * z + w[12], w[1] * x + w[5] * y + w[9] * z + w[13], w[2] * x + w[6] * y + w[10] * z + w[14]];
      for (let i = 0; i < 3; i++) {
        if (p[i] < lo[i]) lo[i] = p[i];
        if (p[i] > hi[i]) hi[i] = p[i];
      }
    }
    return true;
  });
  return Number.isFinite(lo[0]) ? { min: lo, max: hi } : null;
}

/** Triangles, vertices and faces of a kernel mesh. */
export function meshStats(m) {
  const faces = m.faceStart.length - 1;
  return { vertices: m.positions.length / 3, faces, triangles: m.corners.length - 2 * faces };
}

/** A scene by id, name or number (the first one without a spec). */
export function findScene(model, spec) {
  const scenes = sceneList(model);
  if (!scenes.length) throw new CliError("The document has no scenes.", EXIT.PROBLEMS);
  if (spec === undefined || spec === null || spec === true) return scenes[0];
  const s = String(spec);
  const hit = scenes.find((x) => x.id === s) || scenes.find((x) => (x.name || "").toLowerCase() === s.toLowerCase()) || (/^\d+$/.test(s) ? scenes[Number(s) - 1] : null);
  if (!hit) throw new UsageError(`No scene “${s}”. Scenes: ${scenes.map((x) => `${x.name || x.id} (${x.id})`).join(", ")}.`);
  return hit;
}

/** Nodes by id or name (comma-separated list); every name match counts. */
export function findNodes(model, spec) {
  const out = [];
  for (const part of String(spec).split(",").map((s) => s.trim()).filter(Boolean)) {
    if (model.nodes[part]) {
      out.push(model.nodes[part]);
      continue;
    }
    const hits = Object.values(model.nodes).filter((n) => (n.name || "").toLowerCase() === part.toLowerCase());
    if (!hits.length) throw new UsageError(`No node “${part}”.`);
    out.push(...hits);
  }
  return out;
}

export const fmt = (n, d = 3) => String(Math.round(n * 10 ** d) / 10 ** d);
export const vec = (a) => a.map((x) => fmt(x)).join(",");
export { isObj, basename, extname };

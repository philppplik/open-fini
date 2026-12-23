// Validation of a World model, schema 1 (docs/concepts/world-studio.md §3). Pure.
//
// Runs on open and import, in every operation (ops.js checks what it touched), and later for every MCP write and every
// remote collaboration record. It checks types and enumerations, references (scenes, parents, meshes, materials,
// shaders, textures, environments, render settings, media, instance targets), cycles (parents, linked duplicates that
// contain themselves, material graphs) and the limits of §3.4 and §3.6.
//
// Problems are { severity: "error"|"warning", code, path, message } with English messages; `path` points at the value
// ("nodes.n2.xf.p[1]"). Errors make a model invalid (the studio opens it read-only with the list); warnings are things
// a model may contain while it is edited (a modifier pivot, a depth-of-field target or a scene camera that points at a
// removed node). Fields the schema does not know are kept and not reported (forward compatibility within a schema),
// except the parameters of a primitive: a name its generator does not read is an error, since the shape would silently
// differ from what the file says.
//
// Public API
//   validate(model, { limits?, maxProblems? }) → { ok, errors, warnings, truncated }
//   nodeProblems(model, node, { limits? }) → Problem[]             one node against the model (ops.js)
//   entryProblems(model, kind, entry, { limits? }) → Problem[]     one scene, mesh, material … (ops.js)
//   structureProblems(model, { limits? }) → Problem[]              parent cycles, depth and instance cycles
//   topProblems(model, "meta"|"timeline") → Problem[]
//   hardReferences(model) → [{ path, map, id }]                    references that must resolve (ops.js ▸ in-use)
//   isColor(v) / isHash(v)
import { convertible, linkable } from "./material/graph.js";
import { nodeType } from "./material/nodes/index.js";
import { normalizeMesh } from "../paint/mesh-gradient.js";
import { isKey } from "../../collab/fractional.js";
import { isId } from "./ids.js";
import { indexOf } from "./tree.js";
import * as S from "./schema.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const own = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const HEX_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const HASH_RE = /^sha256-[0-9a-f]{64}$/;
const ANIM_PATH_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}(?:\.[A-Za-z0-9_-]{1,64}){0,7}$/;
const GRAPH_TYPE_RE = /^[a-z][a-z0-9]*(?:\.[A-Za-z0-9_-]+){1,3}$/;
const SOCKET_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** A literal hex color (#rrggbb or #rrggbbaa). */
export const isColor = (v) => typeof v === "string" && HEX_RE.test(v);
/** A content hash "sha256-<64 hex>". */
export const isHash = (v) => typeof v === "string" && HASH_RE.test(v);

class Report {
  constructor(max) {
    this.errors = [];
    this.warnings = [];
    this.max = max;
    this.truncated = false;
  }
  add(severity, path, code, message) {
    if (this.errors.length + this.warnings.length >= this.max) {
      this.truncated = true;
      return;
    }
    (severity === "error" ? this.errors : this.warnings).push({ severity, code, path, message });
  }
  err(path, code, message) {
    this.add("error", path, code, message);
  }
  warn(path, code, message) {
    this.add("warning", path, code, message);
  }
}

// ------------------------------------------------------------------------------------------------- values

function num(C, path, v, { min = -Infinity, max = Infinity, int = false, optional = false, gt = null } = {}) {
  if (optional && v === undefined) return;
  if (!finite(v)) return C.r.err(path, "number", "Expected a finite number.");
  if (v < min || v > max) return C.r.err(path, "range", `Expected a number from ${min} to ${max}.`);
  if (gt !== null && !(v > gt)) return C.r.err(path, "range", `Expected a number greater than ${gt}.`);
  if (int && !Number.isInteger(v)) C.r.err(path, "integer", "Expected a whole number.");
}

function oneOf(C, path, v, list, { optional = false } = {}) {
  if (optional && v === undefined) return;
  if (!list.includes(v)) C.r.err(path, "enum", `Expected one of: ${list.join(", ")}.`);
}

function bool(C, path, v, { optional = false } = {}) {
  if (optional && v === undefined) return;
  if (typeof v !== "boolean") C.r.err(path, "bool", "Expected true or false.");
}

function str(C, path, v, { max = 100000, nullable = false, optional = false } = {}) {
  if ((optional && v === undefined) || (nullable && v === null)) return;
  if (typeof v !== "string") return C.r.err(path, "string", "Expected text.");
  if (v.length > max) C.r.err(path, "length", `Text longer than ${max} characters.`);
}

function color(C, path, v, { optional = false } = {}) {
  if (optional && v === undefined) return;
  if (!isColor(v)) C.r.err(path, "color", "Expected a hex color (#rrggbb or #rrggbbaa).");
}

function list(C, path, v, max = C.limits.listItems) {
  if (!Array.isArray(v)) {
    C.r.err(path, "array", "Expected a list.");
    return false;
  }
  if (v.length > max) {
    C.r.err(path, "limit", `More than ${max} entries.`);
    return false;
  }
  return true;
}

function obj(C, path, v) {
  if (!isObj(v)) {
    C.r.err(path, "object", "Expected an object.");
    return false;
  }
  return true;
}

function vecN(C, path, v, n, opts = {}) {
  if (!Array.isArray(v) || v.length !== n) return C.r.err(path, "vector", `Expected a list of ${n} numbers.`);
  v.forEach((x, i) => num(C, `${path}[${i}]`, x, opts));
}

const REF_CODE = { nodes: "missing-node", scenes: "missing-scene", meshes: "missing-mesh", materials: "missing-material", shaders: "missing-shader", textures: "missing-texture", envs: "missing-env", renders: "missing-render", media: "missing-media" };

/** A reference to an entry of `map` (an error when it does not resolve). */
function ref(C, path, id, map, what, { nullable = false } = {}) {
  if (nullable && id === null) return;
  if (typeof id !== "string") return C.r.err(path, "reference", `Expected the id of ${what}.`);
  if (!own(C.model[map], id)) C.r.err(path, REF_CODE[map], `The ${what} “${id}” does not exist.`);
}

/** A soft reference to a node (a warning when it does not resolve: the node may have been removed while editing). */
function softNode(C, path, id) {
  if (id === null || id === undefined) return;
  if (typeof id !== "string") return C.r.err(path, "reference", "Expected a node id or null.");
  if (!own(C.model.nodes, id)) C.r.warn(path, "missing-node", `The node “${id}” does not exist.`);
}

function idKey(C, path, e, key, what) {
  if (!isId(key)) C.r.err(path, "id", `Expected ${what} id.`);
  if (e.id !== key) C.r.err(`${path}.id`, "id-key", `The id must be “${key}”.`);
}

// ------------------------------------------------------------------------------------------------- animation

function track(C, path, t) {
  if (!obj(C, path, t)) return 0;
  if (!list(C, `${path}.kf`, t.kf, C.limits.keyframes)) return 0;
  let last = -Infinity;
  t.kf.forEach((k, i) => {
    const p = `${path}.kf[${i}]`;
    if (!obj(C, p, k)) return;
    num(C, `${p}.t`, k.t);
    if (!(finite(k.v) || typeof k.v === "boolean")) C.r.err(`${p}.v`, "number", "Expected a number (or true/false for a held value).");
    // an easing name or a cubic-bezier; tangents are [speed, influence] (scene/keyframes.js)
    if (Array.isArray(k.e)) vecN(C, `${p}.e`, k.e, 4);
    else if (k.e !== undefined) str(C, `${p}.e`, k.e, { max: 64 });
    if (k.i !== undefined) vecN(C, `${p}.i`, k.i, 2);
    if (k.o !== undefined) vecN(C, `${p}.o`, k.o, 2);
    if (k.b !== undefined) bool(C, `${p}.b`, k.b);
    if (finite(k.t)) {
      if (k.t <= last) C.r.err(`${p}.t`, "kf-order", "Keyframes must be in increasing time order.");
      last = k.t;
    }
  });
  return t.kf.length;
}

function anim(C, path, a) {
  if (a === undefined) return;
  if (!obj(C, path, a)) return;
  for (const [k, t] of Object.entries(a)) {
    const p = `${path}.${k}`;
    if (!ANIM_PATH_RE.test(k)) C.r.err(p, "anim-path", "Expected a property path such as “xf.r.1”.");
    C.channels++;
    C.keyframes += track(C, p, t);
  }
}

// ------------------------------------------------------------------------------------------------- nodes

function xf(C, path, v) {
  if (v === undefined) return;
  if (!obj(C, path, v)) return;
  vecN(C, `${path}.p`, v.p, 3);
  vecN(C, `${path}.r`, v.r, 3);
  vecN(C, `${path}.s`, v.s, 3);
  oneOf(C, `${path}.ro`, v.ro, S.ROTATION_ORDERS);
  if (v.q !== undefined) {
    vecN(C, `${path}.q`, v.q, 4);
    if (Array.isArray(v.q) && v.q.every(finite) && Math.hypot(...v.q) < 1e-9) C.r.err(`${path}.q`, "quaternion", "A rotation quaternion cannot be zero.");
  }
}

function modParam(C, path, v, kind) {
  if (v === undefined) return;
  if (Array.isArray(kind)) return oneOf(C, path, v, kind);
  switch (kind) {
    case "bool":
      return bool(C, path, v);
    case "num":
      return num(C, path, v);
    case "num+":
      return num(C, path, v, { min: 0 });
    case "num?":
      return v === null ? undefined : num(C, path, v);
    case "unit":
      return num(C, path, v, { min: 0, max: 1 });
    case "int":
      return num(C, path, v, { int: true });
    case "count":
      return num(C, path, v, { min: 0, max: 1000000, int: true });
    case "level6":
      return num(C, path, v, { min: 0, max: 6, int: true });
    case "node?":
      return softNode(C, path, v);
    case "str":
      return str(C, path, v, { max: 256 });
    case "str?":
      return str(C, path, v, { max: 256, nullable: true });
    case "strs":
      if (list(C, path, v, 16)) v.forEach((x, i) => str(C, `${path}[${i}]`, x, { max: 64 }));
      return;
    case "obj":
      return obj(C, path, v);
    case "bool3":
      if (!Array.isArray(v) || v.length !== 3 || !v.every((x) => typeof x === "boolean")) C.r.err(path, "vector", "Expected three true/false values (x, y, z).");
      return;
    case "num2":
      return vecN(C, path, v, 2);
  }
}

function modifier(C, path, m, seen) {
  if (!obj(C, path, m)) return;
  if (!isId(m.id)) C.r.err(`${path}.id`, "id", "Expected a modifier id.");
  else if (seen.has(m.id)) C.r.err(`${path}.id`, "duplicate", `The modifier id “${m.id}” is used twice.`);
  else seen.add(m.id);
  if (!S.MOD_TYPES.includes(m.type)) return C.r.err(`${path}.type`, "enum", `Expected one of: ${S.MOD_TYPES.join(", ")}.`);
  bool(C, `${path}.on`, m.on);
  if (m.type === "subsurf") num(C, `${path}.view`, m.view, { min: 0, max: 4, int: true });
  else bool(C, `${path}.view`, m.view, { optional: true });
  for (const [k, kind] of Object.entries(S.MOD_PARAMS[m.type])) modParam(C, `${path}.${k}`, m[k], kind);
  if (m.type === "array" && isObj(m.offset)) {
    for (const k of ["rel", "abs"]) if (m.offset[k] !== undefined) vecN(C, `${path}.offset.${k}`, m.offset[k], 3);
    softNode(C, `${path}.offset.node`, m.offset.node);
  }
}

function materialSlots(C, path, v) {
  if (v === undefined) return;
  if (!list(C, path, v, 256)) return;
  v.forEach((id, i) => ref(C, `${path}[${i}]`, id, "materials", "material", { nullable: true }));
}

function typeFields(C, p, n) {
  const { limits } = C;
  switch (n.type) {
    case "mesh": {
      const hasMesh = n.mesh !== undefined && n.mesh !== null;
      const hasPrim = n.prim !== undefined && n.prim !== null;
      if (hasMesh === hasPrim) C.r.err(p, "mesh-source", "A mesh node needs exactly one of `mesh` (a mesh id) or `prim` (a primitive).");
      if (hasMesh) ref(C, `${p}.mesh`, n.mesh, "meshes", "mesh");
      if (hasPrim && obj(C, `${p}.prim`, n.prim)) {
        oneOf(C, `${p}.prim.kind`, n.prim.kind, S.PRIM_KINDS);
        const known = S.PRIM_KINDS.includes(n.prim.kind);
        for (const [k, v] of Object.entries(n.prim)) {
          if (k === "kind") continue;
          const bad = known ? S.primProblem(n.prim.kind, k, v) : null;
          if (bad) C.r.add(bad.severity, `${p}.prim.${k}`, bad.code, bad.message);
        }
      }
      if (n.mods !== undefined && list(C, `${p}.mods`, n.mods, limits.mods)) {
        const seen = new Set();
        n.mods.forEach((m, i) => modifier(C, `${p}.mods[${i}]`, m, seen));
      }
      materialSlots(C, `${p}.mats`, n.mats);
      if (n.shadow !== undefined && obj(C, `${p}.shadow`, n.shadow)) {
        bool(C, `${p}.shadow.cast`, n.shadow.cast);
        bool(C, `${p}.shadow.receive`, n.shadow.receive);
      }
      return;
    }
    case "instance":
      if (typeof n.of !== "string") return C.r.err(`${p}.of`, "reference", "Expected the id of the node this instance shows.");
      if (n.of === n.id) return C.r.err(`${p}.of`, "instance-cycle", "An instance cannot show itself.");
      if (!own(C.model.nodes, n.of)) C.r.err(`${p}.of`, "missing-node", `The node “${n.of}” does not exist.`);
      materialSlots(C, `${p}.mats`, n.mats);
      return;
    case "camera": {
      const c = n.cam;
      if (!obj(C, `${p}.cam`, c)) return;
      oneOf(C, `${p}.cam.kind`, c.kind, S.CAMERA_KINDS);
      num(C, `${p}.cam.fov`, c.fov, { min: 0.01, max: 179 });
      num(C, `${p}.cam.size`, c.size, { optional: true, gt: 0 });
      num(C, `${p}.cam.near`, c.near, { gt: 0 });
      num(C, `${p}.cam.far`, c.far, { gt: 0 });
      if (finite(c.near) && finite(c.far) && c.far <= c.near) C.r.err(`${p}.cam.far`, "range", "The far plane must be beyond the near plane.");
      num(C, `${p}.cam.sensor`, c.sensor, { optional: true, gt: 0 });
      if (c.dof !== undefined && obj(C, `${p}.cam.dof`, c.dof)) {
        bool(C, `${p}.cam.dof.on`, c.dof.on);
        num(C, `${p}.cam.dof.focus`, c.dof.focus, { min: 0, optional: true });
        num(C, `${p}.cam.dof.fstop`, c.dof.fstop, { gt: 0, optional: true });
        softNode(C, `${p}.cam.dof.target`, c.dof.target);
      }
      return;
    }
    case "light": {
      const l = n.light;
      if (!obj(C, `${p}.light`, l)) return;
      oneOf(C, `${p}.light.kind`, l.kind, S.LIGHT_KINDS);
      color(C, `${p}.light.color`, l.color);
      num(C, `${p}.light.power`, l.power, { min: 0 });
      oneOf(C, `${p}.light.unit`, l.unit, S.LIGHT_UNITS);
      num(C, `${p}.light.range`, l.range, { min: 0, optional: true });
      num(C, `${p}.light.cone`, l.cone, { min: 0, max: 180, optional: true });
      num(C, `${p}.light.penumbra`, l.penumbra, { min: 0, max: 1, optional: true });
      if (l.size !== undefined) vecN(C, `${p}.light.size`, l.size, 2, { min: 0 });
      color(C, `${p}.light.ground`, l.ground, { optional: true });
      if (l.shadow !== undefined && obj(C, `${p}.light.shadow`, l.shadow)) {
        bool(C, `${p}.light.shadow.on`, l.shadow.on);
        num(C, `${p}.light.shadow.res`, l.shadow.res, { min: 16, max: 8192, int: true, optional: true });
        num(C, `${p}.light.shadow.bias`, l.shadow.bias, { optional: true });
        num(C, `${p}.light.shadow.normalBias`, l.shadow.normalBias, { optional: true });
        num(C, `${p}.light.shadow.soft`, l.shadow.soft, { min: 0, optional: true });
      }
      return;
    }
    case "text3d": {
      const t = n.text;
      if (!obj(C, `${p}.text`, t)) return;
      if (list(C, `${p}.text.runs`, t.runs, 1000)) t.runs.forEach((r, i) => obj(C, `${p}.text.runs[${i}]`, r) && str(C, `${p}.text.runs[${i}].t`, r.t));
      str(C, `${p}.text.font`, t.font, { max: 256 });
      num(C, `${p}.text.size`, t.size, { gt: 0 });
      num(C, `${p}.text.depth`, t.depth, { min: 0 });
      if (t.bevel !== undefined && obj(C, `${p}.text.bevel`, t.bevel)) {
        num(C, `${p}.text.bevel.size`, t.bevel.size, { min: 0 });
        num(C, `${p}.text.bevel.segs`, t.bevel.segs, { min: 0, max: 64, int: true });
      }
      oneOf(C, `${p}.text.align`, t.align, S.TEXT_ALIGN, { optional: true });
      materialSlots(C, `${p}.mats`, n.mats);
      return;
    }
    case "shape3d":
      if (obj(C, `${p}.path`, n.path)) {
        str(C, `${p}.path.svg`, n.path.svg, { max: 1048576 });
        bool(C, `${p}.path.closed`, n.path.closed);
      }
      if (obj(C, `${p}.op`, n.op)) {
        oneOf(C, `${p}.op.kind`, n.op.kind, S.SHAPE_OPS);
        num(C, `${p}.op.depth`, n.op.depth, { min: 0, optional: true });
        num(C, `${p}.op.bevel`, n.op.bevel, { min: 0, optional: true });
        num(C, `${p}.op.segs`, n.op.segs, { min: 1, max: 1024, int: true, optional: true });
        oneOf(C, `${p}.op.axis`, n.op.axis, S.AXES, { optional: true });
      }
      materialSlots(C, `${p}.mats`, n.mats);
      return;
    case "particles": {
      const e = n.emit;
      if (!obj(C, `${p}.emit`, e)) return;
      if (!S.EMIT_FROM.includes(e.from)) softNode(C, `${p}.emit.from`, e.from);
      num(C, `${p}.emit.rate`, e.rate, { min: 0 });
      num(C, `${p}.emit.count`, e.count, { min: 0, int: true });
      if (finite(e.count) && e.count > limits.particles) C.r.err(`${p}.emit.count`, "limit", `An emitter can have at most ${limits.particles} particles.`);
      num(C, `${p}.emit.life`, e.life, { gt: 0 });
      num(C, `${p}.emit.speed`, e.speed, { optional: true });
      num(C, `${p}.emit.spread`, e.spread, { min: 0, max: 180, optional: true });
      if (e.gravity !== undefined) vecN(C, `${p}.emit.gravity`, e.gravity, 3);
      num(C, `${p}.emit.drag`, e.drag, { min: 0, optional: true });
      num(C, `${p}.emit.size`, e.size, { min: 0, optional: true });
      color(C, `${p}.emit.color`, e.color, { optional: true });
      num(C, `${p}.emit.seed`, e.seed, { int: true });
      softNode(C, `${p}.emit.sprite`, e.sprite);
      return;
    }
    case "ref":
      str(C, `${p}.doc`, n.doc, { max: 4096 });
      str(C, `${p}.sceneRef`, n.sceneRef, { max: 64, nullable: true, optional: true });
      return;
    case "light-probe":
      if (!obj(C, `${p}.probe`, n.probe)) return;
      oneOf(C, `${p}.probe.kind`, n.probe.kind, S.PROBE_KINDS);
      num(C, `${p}.probe.size`, n.probe.size, { min: 8, max: 4096, int: true, optional: true });
      if (n.probe.box !== undefined) vecN(C, `${p}.probe.box`, n.probe.box, 3, { min: 0 });
      return;
  }
}

function nodeChecks(C, n, key = n?.id) {
  const p = `nodes.${key}`;
  if (!obj(C, p, n)) return;
  idKey(C, p, n, key, "a node");
  if (!S.NODE_TYPES.includes(n.type)) return C.r.err(`${p}.type`, "enum", `Expected one of: ${S.NODE_TYPES.join(", ")}.`);
  str(C, `${p}.name`, n.name, { max: C.limits.nameLength, optional: true });
  if (typeof n.scene !== "string" || !own(C.model.scenes, n.scene)) C.r.err(`${p}.scene`, "missing-scene", `The scene “${n.scene}” does not exist.`);
  if (n.parent !== null) {
    if (typeof n.parent !== "string") C.r.err(`${p}.parent`, "reference", "Expected a node id or null.");
    else if (n.parent === n.id) C.r.err(`${p}.parent`, "cycle", "A node cannot be its own parent.");
    else if (!own(C.model.nodes, n.parent)) C.r.err(`${p}.parent`, "missing-parent", `The parent “${n.parent}” does not exist.`);
    else if (C.model.nodes[n.parent]?.scene !== n.scene) C.r.err(`${p}.scene`, "scene-mismatch", "A node must be in the scene of its parent.");
  }
  if (!isKey(n.ord)) C.r.err(`${p}.ord`, "ord", "Expected a fractional order key.");
  for (const k of ["visible", "locked", "render"]) bool(C, `${p}.${k}`, n[k], { optional: true });
  xf(C, `${p}.xf`, n.xf);
  if (n.track !== undefined && n.track !== null && obj(C, `${p}.track`, n.track)) {
    softNode(C, `${p}.track.target`, n.track.target);
    if (n.track.up !== undefined) vecN(C, `${p}.track.up`, n.track.up, 3);
    softNode(C, `${p}.track.path`, n.track.path);
    num(C, `${p}.track.along`, n.track.along, { optional: true });
    bool(C, `${p}.track.align`, n.track.align, { optional: true });
  }
  if (n.tags !== undefined && list(C, `${p}.tags`, n.tags, 64)) n.tags.forEach((t, i) => str(C, `${p}.tags[${i}]`, t, { max: 64 }));
  str(C, `${p}.note`, n.note, { max: C.limits.noteLength, optional: true });
  anim(C, `${p}.anim`, n.anim);
  typeFields(C, p, n);
}

// ------------------------------------------------------------------------------------------------- entries

function sceneChecks(C, s, key) {
  const p = `scenes.${key}`;
  if (!obj(C, p, s)) return;
  idKey(C, p, s, key, "a scene");
  str(C, `${p}.name`, s.name, { max: C.limits.nameLength });
  if (!isKey(s.ord)) C.r.err(`${p}.ord`, "ord", "Expected a fractional order key.");
  ref(C, `${p}.env`, s.env ?? null, "envs", "environment", { nullable: true });
  ref(C, `${p}.render`, s.render ?? null, "renders", "render setting", { nullable: true });
  const cam = s.camera ?? null;
  if (cam !== null) {
    if (typeof cam !== "string") C.r.err(`${p}.camera`, "reference", "Expected a camera node id or null.");
    else if (!own(C.model.nodes, cam)) C.r.warn(`${p}.camera`, "missing-node", `The camera “${cam}” does not exist.`);
    else if (C.model.nodes[cam].type !== "camera") C.r.err(`${p}.camera`, "camera", `The node “${cam}” is not a camera.`);
    else if (C.model.nodes[cam].scene !== key) C.r.err(`${p}.camera`, "scene-mismatch", `The camera “${cam}” is in another scene.`);
  }
}

function meshChecks(C, m, key) {
  const p = `meshes.${key}`;
  if (!obj(C, p, m)) return;
  idKey(C, p, m, key, "a mesh");
  str(C, `${p}.name`, m.name, { max: C.limits.nameLength, optional: true });
  if (!isHash(m.hash)) C.r.err(`${p}.hash`, "hash", "Expected “sha256-” and 64 hex digits.");
  num(C, `${p}.size`, m.size, { min: 0, max: 2 ** 32, int: true });
  if (obj(C, `${p}.counts`, m.counts)) {
    const c = m.counts;
    num(C, `${p}.counts.v`, c.v, { min: 0, max: C.limits.verticesPerMesh, int: true });
    num(C, `${p}.counts.f`, c.f, { min: 0, int: true });
    num(C, `${p}.counts.c`, c.c, { min: 0, max: C.limits.cornersPerMesh, int: true });
    num(C, `${p}.counts.e`, c.e, { min: 0, int: true, optional: true });
    if (finite(c.f) && c.f > C.limits.facesPerMesh) C.r.err(`${p}.counts.f`, "limit", `A mesh can have at most ${C.limits.facesPerMesh} faces.`);
    if (finite(c.f) && finite(c.c) && c.c < 3 * c.f) C.r.err(`${p}.counts.c`, "counts", "Every face needs at least three corners.");
    if (finite(c.f)) C.faces += c.f;
  }
  if (m.bounds !== undefined) {
    if (!Array.isArray(m.bounds) || m.bounds.length !== 2) C.r.err(`${p}.bounds`, "bounds", "Expected [[minX, minY, minZ], [maxX, maxY, maxZ]].");
    else {
      vecN(C, `${p}.bounds[0]`, m.bounds[0], 3);
      vecN(C, `${p}.bounds[1]`, m.bounds[1], 3);
      if (m.bounds.every((b) => Array.isArray(b) && b.every(finite)) && m.bounds[0].some((v, i) => v > m.bounds[1][i])) C.r.err(`${p}.bounds`, "bounds", "The minimum corner is beyond the maximum corner.");
    }
  }
  if (m.attrs !== undefined && obj(C, `${p}.attrs`, m.attrs)) {
    const a = m.attrs;
    const names = (k, max) => {
      if (a[k] === undefined) return;
      if (!Array.isArray(a[k])) return C.r.err(`${p}.attrs.${k}`, "array", "Expected a list.");
      if (a[k].length > max) return C.r.err(`${p}.attrs.${k}`, "limit", `A mesh can have at most ${max} sets.`);
      a[k].forEach((x, i) => str(C, `${p}.attrs.${k}[${i}]`, x, { max: 64 }));
    };
    names("uv", C.limits.uvSets);
    names("color", C.limits.colorSets);
    names("weight", 256);
    for (const k of ["crease", "seam", "sharp", "normals"]) bool(C, `${p}.attrs.${k}`, a[k], { optional: true });
  }
  if (list(C, `${p}.chunks`, m.chunks, Infinity)) {
    m.chunks.forEach((h, i) => isHash(h) || C.r.err(`${p}.chunks[${i}]`, "hash", "Expected “sha256-” and 64 hex digits."));
    if (finite(m.size) && m.chunks.length !== Math.ceil(m.size / 65536)) C.r.err(`${p}.chunks`, "chunks", "Expected one hash per 64 KiB of the mesh body.");
  }
  if (m.body !== undefined && m.body !== null && !(m.body instanceof Uint8Array && m.body.length === m.size)) C.r.err(`${p}.body`, "body-size", "The mesh body does not match its size.");
}

function gradientValue(C, path, g) {
  if (!list(C, `${path}.stops`, g.stops, 64)) return;
  if (!g.stops.length) C.r.err(`${path}.stops`, "gradient", "A gradient needs at least one stop.");
  g.stops.forEach((s, i) => {
    if (!obj(C, `${path}.stops[${i}]`, s)) return;
    num(C, `${path}.stops[${i}].o`, s.o, { min: 0, max: 1 });
    color(C, `${path}.stops[${i}].color`, s.color);
    num(C, `${path}.stops[${i}].alpha`, s.alpha, { min: 0, max: 1, optional: true });
  });
}

function graphValue(C, path, v, depth = 0) {
  if (finite(v) || typeof v === "boolean" || v === null) return;
  if (typeof v === "string") return str(C, path, v, { max: 4096 });
  if (Array.isArray(v)) {
    if (v.length > 16 || depth > 2) return C.r.err(path, "value", "Expected a short list.");
    return v.forEach((x, i) => graphValue(C, `${path}[${i}]`, x, depth + 1));
  }
  if (isObj(v) && Object.keys(v).length === 1 && typeof v.tex === "string") return ref(C, `${path}.tex`, v.tex, "textures", "texture");
  if (isObj(v) && Object.keys(v).length === 1 && isObj(v.gradient)) return gradientValue(C, `${path}.gradient`, v.gradient);
  if (isObj(v) && Object.keys(v).length === 1 && isObj(v.mesh)) {
    const n = Array.isArray(v.mesh.points) ? v.mesh.points.length : 0;
    if (!normalizeMesh(v.mesh)) return C.r.err(`${path}.mesh`, "gradient", "Expected a mesh gradient with rows, cols and one point per crossing.");
    if (n > 256) C.r.err(`${path}.mesh`, "limit", "A mesh gradient in a material can have at most 256 points.");
    return;
  }
  if (isObj(v) && Object.keys(v).length === 1 && typeof v.bind === "string") return str(C, `${path}.bind`, v.bind, { max: 64 });
  C.r.err(path, "value", "Expected a number, color, text, list, { tex }, { gradient }, { mesh } or { bind }.");
}

function materialChecks(C, m, key) {
  const p = `materials.${key}`;
  if (!obj(C, p, m)) return;
  idKey(C, p, m, key, "a material");
  str(C, `${p}.name`, m.name, { max: C.limits.nameLength });
  oneOf(C, `${p}.model`, m.model, S.MATERIAL_MODELS);
  oneOf(C, `${p}.side`, m.side, S.MATERIAL_SIDES, { optional: true });
  oneOf(C, `${p}.blend`, m.blend, S.MATERIAL_BLENDS, { optional: true });
  oneOf(C, `${p}.shadow`, m.shadow, S.MATERIAL_SHADOWS, { optional: true });
  num(C, `${p}.alphaCutoff`, m.alphaCutoff, { min: 0, max: 1, optional: true });
  anim(C, `${p}.anim`, m.anim);
  const g = m.graph;
  if (!obj(C, `${p}.graph`, g)) return;
  if (!obj(C, `${p}.graph.nodes`, g.nodes)) return;
  const ids = Object.keys(g.nodes);
  if (ids.length > C.limits.graphNodes) return C.r.err(`${p}.graph.nodes`, "limit", `A material graph can have at most ${C.limits.graphNodes} nodes.`);
  let outputs = 0;
  for (const id of ids) {
    const gp = `${p}.graph.nodes.${id}`;
    const gn = g.nodes[id];
    if (!obj(C, gp, gn)) continue;
    idKey(C, gp, gn, id, "a graph node");
    if (typeof gn.type !== "string" || !GRAPH_TYPE_RE.test(gn.type)) C.r.err(`${gp}.type`, "graph-type", "Expected a node type such as “output.pbr” or “noise.fbm”.");
    else if (gn.type.startsWith("output.")) outputs++;
    else if (gn.type.startsWith("custom.")) ref(C, `${gp}.type`, gn.type.slice(7), "shaders", "shader");
    if (gn.name !== undefined) str(C, `${gp}.name`, gn.name, { max: C.limits.nameLength });
    for (const k of ["off", "min"]) bool(C, `${gp}.${k}`, gn[k], { optional: true });
    if (gn.show !== undefined && list(C, `${gp}.show`, gn.show, 32)) gn.show.forEach((x, i) => (typeof x === "string" && SOCKET_RE.test(x)) || C.r.err(`${gp}.show[${i}]`, "socket", "Expected an input name."));
    if (gn.at !== undefined) vecN(C, `${gp}.at`, gn.at, 2);
    if (gn.in !== undefined && obj(C, `${gp}.in`, gn.in)) for (const [k, v] of Object.entries(gn.in)) graphValue(C, `${gp}.in.${k}`, v);
  }
  if (outputs !== 1) C.r.err(`${p}.graph.nodes`, "output", "A material graph needs exactly one output node.");
  if (g.links === undefined || !list(C, `${p}.graph.links`, g.links, C.limits.graphLinks)) return;
  const inputs = new Set();
  const edges = new Map();
  g.links.forEach((l, i) => {
    const lp = `${p}.graph.links[${i}]`;
    if (!Array.isArray(l) || l.length !== 4 || !l.every((x) => typeof x === "string")) return C.r.err(lp, "link", "Expected [fromNode, socket, toNode, socket].");
    const [from, fs, to, ts] = l;
    if (!own(g.nodes, from)) C.r.err(`${lp}[0]`, "missing-graph-node", `The graph node “${from}” does not exist.`);
    if (!own(g.nodes, to)) C.r.err(`${lp}[2]`, "missing-graph-node", `The graph node “${to}” does not exist.`);
    if (!SOCKET_RE.test(fs)) C.r.err(`${lp}[1]`, "socket", "Expected a socket name.");
    if (!SOCKET_RE.test(ts)) C.r.err(`${lp}[3]`, "socket", "Expected a socket name.");
    if (inputs.has(`${to}.${ts}`)) C.r.err(lp, "duplicate", `The input “${to}.${ts}” has two links.`);
    inputs.add(`${to}.${ts}`);
    if (!edges.has(from)) edges.set(from, []);
    edges.get(from).push(to);
  });
  // what the graph asks for and this version cannot do; the material still shows, so these are warnings
  const custom = (id) => String(g.nodes[id]?.type).startsWith("custom.");
  for (const id of ids) {
    const type = g.nodes[id]?.type;
    if (typeof type === "string" && GRAPH_TYPE_RE.test(type) && !custom(id) && !nodeType(type)) C.r.warn(`${p}.graph.nodes.${id}.type`, "graph-node", `This version does not know the node type “${type}”; its links are ignored.`);
  }
  g.links.forEach((l, i) => {
    if (!Array.isArray(l) || !own(g.nodes, l[0]) || !own(g.nodes, l[2])) return;
    const [a, b] = [nodeType(g.nodes[l[0]]?.type), nodeType(g.nodes[l[2]]?.type)];
    const input = b && own(b.inputs, l[3]) ? b.inputs[l[3]] : null;
    if (a && !own(a.outputs, l[1])) C.r.warn(`${p}.graph.links[${i}]`, "graph-socket", `A “${g.nodes[l[0]].type}” node has no output “${l[1]}”; the link is ignored.`);
    else if (b && (!input || !linkable(input))) C.r.warn(`${p}.graph.links[${i}]`, "graph-socket", `A “${g.nodes[l[2]].type}” node has no input “${l[3]}” to link; the link is ignored.`);
    else if (a && b && a.outputs[l[1]] !== "any" && !convertible(a.outputs[l[1]], input.type)) C.r.warn(`${p}.graph.links[${i}]`, "graph-link", `“${l[1]}” (${a.outputs[l[1]]}) does not fit “${l[3]}” (${input.type}); the link is ignored.`);
  });
  // cycles
  const state = new Map();
  for (const start of edges.keys()) {
    if (state.has(start)) continue;
    const stack = [[start, 0]];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = (edges.get(top[0]) || [])[top[1]++];
      if (next === undefined) {
        state.set(top[0], 2);
        stack.pop();
      } else if (state.get(next) === 1) {
        C.r.err(`${p}.graph.links`, "graph-cycle", `The material graph has a cycle through “${next}”.`);
        return;
      } else if (!state.has(next)) {
        state.set(next, 1);
        stack.push([next, 0]);
      }
    }
  }
}

function shaderChecks(C, s, key) {
  const p = `shaders.${key}`;
  if (!obj(C, p, s)) return;
  idKey(C, p, s, key, "a shader");
  str(C, `${p}.name`, s.name, { max: C.limits.nameLength });
  oneOf(C, `${p}.kind`, s.kind, S.SHADER_KINDS);
  for (const k of ["inputs", "outputs"]) {
    if (!list(C, `${p}.${k}`, s[k], C.limits.shaderSockets)) continue;
    const names = new Set();
    s[k].forEach((x, i) => {
      const sp = `${p}.${k}[${i}]`;
      if (!obj(C, sp, x)) return;
      if (typeof x.name !== "string" || !SOCKET_RE.test(x.name)) C.r.err(`${sp}.name`, "socket", "Expected a socket name.");
      else if (names.has(x.name)) C.r.err(`${sp}.name`, "duplicate", `The socket “${x.name}” is declared twice.`);
      else names.add(x.name);
      oneOf(C, `${sp}.type`, x.type, S.SOCKET_TYPES);
      if (x.default !== undefined) graphValue(C, `${sp}.default`, x.default);
    });
  }
  for (const k of ["wgsl", "glsl"]) {
    if (s[k] === undefined) continue;
    if (typeof s[k] !== "string") C.r.err(`${p}.${k}`, "string", "Expected shader source text.");
    else if (new TextEncoder().encode(s[k]).length > C.limits.shaderSource) C.r.err(`${p}.${k}`, "limit", `Shader source is limited to ${C.limits.shaderSource / 1024} KiB.`);
  }
  if (typeof s.wgsl !== "string" && typeof s.glsl !== "string") C.r.err(p, "shader-source", "A custom shader needs WGSL or GLSL source.");
  if (s.fallback !== undefined) graphValue(C, `${p}.fallback`, s.fallback);
}

function textureChecks(C, t, key) {
  const p = `textures.${key}`;
  if (!obj(C, p, t)) return;
  idKey(C, p, t, key, "a texture");
  str(C, `${p}.name`, t.name, { max: C.limits.nameLength, optional: true });
  ref(C, `${p}.media`, t.media ?? null, "media", "media item", { nullable: true });
  const md = typeof t.media === "string" ? C.model.media?.[t.media] : null;
  if (isObj(md) && ((finite(md.w) && md.w > C.limits.textureSize) || (finite(md.h) && md.h > C.limits.textureSize))) C.r.err(`${p}.media`, "limit", `Textures are limited to ${C.limits.textureSize} × ${C.limits.textureSize} pixels.`);
  oneOf(C, `${p}.color`, t.color, S.TEXTURE_COLOR);
  if (t.wrap !== undefined) {
    if (!Array.isArray(t.wrap) || t.wrap.length !== 2) C.r.err(`${p}.wrap`, "vector", "Expected [u, v] wrap modes.");
    else t.wrap.forEach((w, i) => oneOf(C, `${p}.wrap[${i}]`, w, S.TEXTURE_WRAP));
  }
  oneOf(C, `${p}.filter`, t.filter, S.TEXTURE_FILTER, { optional: true });
  bool(C, `${p}.mip`, t.mip, { optional: true });
}

function envChecks(C, e, key) {
  const p = `envs.${key}`;
  if (!obj(C, p, e)) return;
  idKey(C, p, e, key, "an environment");
  str(C, `${p}.name`, e.name, { max: C.limits.nameLength, optional: true });
  oneOf(C, `${p}.type`, e.type, S.ENV_TYPES);
  if (e.type === "hdri") {
    ref(C, `${p}.media`, e.media, "media", "media item");
    const md = typeof e.media === "string" ? C.model.media?.[e.media] : null;
    if (isObj(md) && ((finite(md.w) && md.w > C.limits.hdriWidth) || (finite(md.h) && md.h > C.limits.hdriHeight))) C.r.err(`${p}.media`, "limit", `Environment images are limited to ${C.limits.hdriWidth} × ${C.limits.hdriHeight} pixels.`);
  } else if (e.media !== undefined && e.media !== null) ref(C, `${p}.media`, e.media, "media", "media item");
  num(C, `${p}.intensity`, e.intensity, { min: 0 });
  num(C, `${p}.rot`, e.rot, { optional: true });
  oneOf(C, `${p}.bg`, e.bg, S.ENV_BG, { optional: true });
  num(C, `${p}.blur`, e.blur, { min: 0, max: 1, optional: true });
  color(C, `${p}.color`, e.color, { optional: true });
  anim(C, `${p}.anim`, e.anim);
  if (e.sky !== undefined) obj(C, `${p}.sky`, e.sky);
  if (e.stops !== undefined && list(C, `${p}.stops`, e.stops, 16))
    e.stops.forEach((s, i) => {
      if (!obj(C, `${p}.stops[${i}]`, s)) return;
      num(C, `${p}.stops[${i}].at`, s.at, { min: 0, max: 1 });
      color(C, `${p}.stops[${i}].color`, s.color);
    });
}

function renderChecks(C, r, key) {
  const p = `renders.${key}`;
  if (!obj(C, p, r)) return;
  idKey(C, p, r, key, "a render setting");
  str(C, `${p}.name`, r.name, { max: C.limits.nameLength, optional: true });
  oneOf(C, `${p}.tier`, r.tier, S.RENDER_TIERS);
  vecN(C, `${p}.size`, r.size, 2, { min: 1, max: 16384, int: true });
  num(C, `${p}.aspect`, r.aspect, { gt: 0, optional: true });
  num(C, `${p}.samples`, r.samples, { min: 1, max: 4096, int: true, optional: true });
  oneOf(C, `${p}.tone`, r.tone, S.TONE_MAPPINGS, { optional: true });
  num(C, `${p}.exposure`, r.exposure, { min: -20, max: 20, optional: true });
  str(C, `${p}.bg`, r.bg, { max: 64, optional: true });
  for (const k of ["transparent", "ao", "ssr", "motionBlur", "dof"]) bool(C, `${p}.${k}`, r[k], { optional: true });
  if (r.shadows !== undefined && obj(C, `${p}.shadows`, r.shadows)) {
    oneOf(C, `${p}.shadows.kind`, r.shadows.kind, S.SHADOW_KINDS);
    num(C, `${p}.shadows.res`, r.shadows.res, { min: 16, max: 8192, int: true, optional: true });
    num(C, `${p}.shadows.cascades`, r.shadows.cascades, { min: 1, max: 4, int: true, optional: true });
    num(C, `${p}.shadows.soft`, r.shadows.soft, { min: 0, optional: true });
  }
  if (r.post !== undefined && list(C, `${p}.post`, r.post, C.limits.postPasses)) {
    const seen = new Set();
    r.post.forEach((x, i) => {
      const pp = `${p}.post[${i}]`;
      if (!obj(C, pp, x)) return;
      if (!isId(x.id)) C.r.err(`${pp}.id`, "id", "Expected a pass id.");
      else if (seen.has(x.id)) C.r.err(`${pp}.id`, "duplicate", `The pass id “${x.id}” is used twice.`);
      else seen.add(x.id);
      oneOf(C, `${pp}.type`, x.type, S.POST_TYPES);
      bool(C, `${pp}.on`, x.on);
      if (x.p !== undefined) obj(C, `${pp}.p`, x.p);
    });
  }
}

function mediaChecks(C, m, key) {
  const p = `media.${key}`;
  if (!obj(C, p, m)) return;
  idKey(C, p, m, key, "a media");
  if (!S.MEDIA_TYPES.includes(m.mime)) C.r.err(`${p}.mime`, "mime", `Media of type “${m.mime}” is not supported.`);
  str(C, `${p}.name`, m.name, { max: 1000, optional: true });
  num(C, `${p}.size`, m.size, { min: 0, max: C.limits.mediaBytes, int: true, optional: true });
  if (m.hash !== undefined && !isHash(m.hash)) C.r.err(`${p}.hash`, "hash", "Expected “sha256-” and 64 hex digits.");
  for (const k of ["w", "h"]) num(C, `${p}.${k}`, m[k], { min: 0, max: 100000, int: true, optional: true });
  if (m.bytes != null && !(m.bytes instanceof Uint8Array)) C.r.err(`${p}.bytes`, "bytes", "Media bytes must be binary data.");
  else if (m.bytes && m.bytes.length > C.limits.mediaBytes) C.r.err(`${p}.bytes`, "limit", `The media is larger than ${C.limits.mediaBytes / 1048576} MiB.`);
}

const ENTRY_CHECKS = { scene: sceneChecks, mesh: meshChecks, material: materialChecks, shader: shaderChecks, texture: textureChecks, env: envChecks, render: renderChecks, media: mediaChecks };

function timeline(C) {
  const t = C.model.timeline;
  if (t === undefined) return;
  if (!obj(C, "timeline", t)) return;
  num(C, "timeline.fps", t.fps, { min: 1, max: 240 });
  num(C, "timeline.start", t.start);
  num(C, "timeline.end", t.end);
  if (finite(t.start) && finite(t.end) && t.end < t.start) C.r.err("timeline.end", "range", "The end must not be before the start.");
  bool(C, "timeline.loop", t.loop, { optional: true });
  if (t.markers !== undefined && list(C, "timeline.markers", t.markers, C.limits.markers))
    t.markers.forEach((k, i) => {
      if (!obj(C, `timeline.markers[${i}]`, k)) return;
      num(C, `timeline.markers[${i}].t`, k.t);
      str(C, `timeline.markers[${i}].name`, k.name, { max: C.limits.nameLength });
      str(C, `timeline.markers[${i}].id`, k.id, { max: 64, optional: true });
      softNode(C, `timeline.markers[${i}].camera`, k.camera);
    });
}

function meta(C) {
  const m = C.model.meta;
  if (m === undefined) return;
  if (!obj(C, "meta", m)) return;
  for (const k of ["title", "created", "app"]) str(C, `meta.${k}`, m[k], { max: 1000, optional: true });
  oneOf(C, "meta.unit", m.unit, ["m"], { optional: true });
  oneOf(C, "meta.up", m.up, ["+Y"], { optional: true });
}

// ------------------------------------------------------------------------------------------------- structure

function structure(C) {
  const nodes = C.model.nodes;
  // parent cycles and depth (colors: 1 = on the current chain, 2 = done)
  const state = new Map();
  const depth = new Map();
  for (const start of Object.keys(nodes)) {
    if (state.has(start)) continue;
    const chain = [];
    let cur = start;
    while (cur != null && isObj(nodes[cur]) && !state.has(cur)) {
      state.set(cur, 1);
      chain.push(cur);
      cur = nodes[cur].parent;
    }
    let d = cur != null && state.get(cur) === 2 ? depth.get(cur) + 1 : 0;
    if (cur != null && state.get(cur) === 1) C.r.err(`nodes.${cur}.parent`, "cycle", `The node “${cur}” is inside itself.`);
    for (let i = chain.length - 1; i >= 0; i--) {
      state.set(chain[i], 2);
      depth.set(chain[i], d);
      if (d === C.limits.depth) C.r.err(`nodes.${chain[i]}.parent`, "depth", `Nodes can be nested at most ${C.limits.depth} levels deep.`);
      d++;
    }
  }
  // instances that contain themselves: edges node → children and instance → its target
  const ix = indexOf(C.model);
  const color = new Map();
  for (const start of Object.keys(nodes)) {
    if (color.has(start)) continue;
    const out = (id) => {
      const n = nodes[id];
      const kids = ix.get(id);
      return isObj(n) && n.type === "instance" && typeof n.of === "string" && own(nodes, n.of) ? [...kids, n.of] : kids;
    };
    const stack = [[start, out(start), 0]];
    color.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const next = top[1][top[2]++];
      if (next === undefined) {
        color.set(top[0], 2);
        stack.pop();
      } else if (color.get(next) === 1) {
        // a cycle: name the first instance on it (parent edges alone cannot form one once parents are acyclic)
        const j = stack.findIndex((s) => s[0] === next);
        const inst = stack.slice(j).find((s) => nodes[s[0]]?.type === "instance");
        if (inst) C.r.err(`nodes.${inst[0]}.of`, "instance-cycle", `The instance “${inst[0]}” contains itself.`);
      } else if (!color.has(next)) {
        color.set(next, 1);
        stack.push([next, out(next), 0]);
      }
    }
  }
}

/** Parent cycles, nesting depth and instances that contain themselves (errors). */
export function structureProblems(model, { limits = S.LIMITS } = {}) {
  const C = { model, r: new Report(50), limits, channels: 0, keyframes: 0, faces: 0 };
  if (isObj(model?.nodes)) structure(C);
  return C.r.errors;
}

/** Checks of `meta` or `timeline` (used by ops.js after `meta.update` and `timeline.update`). */
export function topProblems(model, key, { limits = S.LIMITS } = {}) {
  const C = { model, r: new Report(50), limits, channels: 0, keyframes: 0, faces: 0 };
  if (key === "meta") meta(C);
  else if (key === "timeline") timeline(C);
  return [...C.r.errors, ...C.r.warnings];
}

/** Checks of one node against the model (used by ops.js for every node an operation touched). */
export function nodeProblems(model, node, { limits = S.LIMITS } = {}) {
  const C = { model, r: new Report(50), limits, channels: 0, keyframes: 0, faces: 0 };
  nodeChecks(C, node, node?.id);
  return [...C.r.errors, ...C.r.warnings];
}

/** Checks of one scene, mesh, material, shader, texture, environment, render setting or media item. */
export function entryProblems(model, kind, entry, { limits = S.LIMITS } = {}) {
  const C = { model, r: new Report(50), limits, channels: 0, keyframes: 0, faces: 0 };
  ENTRY_CHECKS[kind](C, entry, entry?.id);
  return [...C.r.errors, ...C.r.warnings];
}

/**
 * References that must resolve, as [{ path, map, id }]: node scenes and parents, meshes, material slots, instance
 * targets, scene environments and render settings, texture and environment media, texture inputs and custom shader
 * nodes of material graphs. Tolerates invalid models.
 */
export function hardReferences(model) {
  const out = [];
  const push = (path, map, id) => typeof id === "string" && out.push({ path, map, id });
  const each = (m) => Object.entries(isObj(m) ? m : {}).filter(([, v]) => isObj(v));
  for (const [id, n] of each(model?.nodes)) {
    push(`nodes.${id}.scene`, "scenes", n.scene);
    push(`nodes.${id}.parent`, "nodes", n.parent);
    if (n.type === "mesh") push(`nodes.${id}.mesh`, "meshes", n.mesh);
    if (n.type === "instance") push(`nodes.${id}.of`, "nodes", n.of);
    if (Array.isArray(n.mats)) n.mats.forEach((m, i) => push(`nodes.${id}.mats[${i}]`, "materials", m));
  }
  for (const [id, s] of each(model?.scenes)) {
    push(`scenes.${id}.env`, "envs", s.env);
    push(`scenes.${id}.render`, "renders", s.render);
  }
  for (const [id, t] of each(model?.textures)) push(`textures.${id}.media`, "media", t.media);
  for (const [id, e] of each(model?.envs)) push(`envs.${id}.media`, "media", e.media);
  for (const [id, m] of each(model?.materials))
    for (const [gid, g] of each(m.graph?.nodes)) {
      if (typeof g.type === "string" && g.type.startsWith("custom.")) push(`materials.${id}.graph.nodes.${gid}.type`, "shaders", g.type.slice(7));
      for (const [k, v] of Object.entries(isObj(g.in) ? g.in : {})) if (isObj(v) && typeof v.tex === "string") push(`materials.${id}.graph.nodes.${gid}.in.${k}.tex`, "textures", v.tex);
    }
  return out;
}

/**
 * Validates a whole model.
 * @param {object} model
 * @param {{ limits?: typeof S.LIMITS, maxProblems?: number }} [o]
 * @returns {{ ok: boolean, errors: object[], warnings: object[], truncated: boolean }}
 */
export function validate(model, { limits = S.LIMITS, maxProblems = 1000 } = {}) {
  const r = new Report(maxProblems);
  const C = { model, r, limits, channels: 0, keyframes: 0, faces: 0 };
  const done = () => ({ ok: r.errors.length === 0, errors: r.errors, warnings: r.warnings, truncated: r.truncated });
  if (!isObj(model)) {
    r.err("", "object", "A World model is an object.");
    return done();
  }
  if (!Number.isInteger(model.schema) || model.schema < 1) r.err("schema", "schema", "Expected a schema version (a whole number from 1).");
  meta(C);
  for (const k of S.ALL_MAPS) if (model[k] !== undefined && !isObj(model[k])) r.err(k, "object", "Expected an object of id → entry.");
  if (!isObj(model.scenes) || !isObj(model.nodes)) {
    if (!isObj(model.scenes)) r.err("scenes", "object", "Expected an object of id → scene.");
    if (!isObj(model.nodes)) r.err("nodes", "object", "Expected an object of id → node.");
    return done();
  }
  const sceneIds = Object.keys(model.scenes);
  if (!sceneIds.length) r.err("scenes", "no-scenes", "A World document needs at least one scene.");
  if (sceneIds.length > limits.scenes) r.err("scenes", "limit", `A World document can have at most ${limits.scenes} scenes.`);
  const nodeIds = Object.keys(model.nodes);
  if (nodeIds.length > limits.nodes) {
    r.err("nodes", "limit", `A World document can have at most ${limits.nodes} nodes.`);
    return done();
  }
  // ids are unique across every map of the document
  const owner = new Map();
  for (const map of S.ALL_MAPS)
    for (const id of Object.keys(isObj(model[map]) ? model[map] : {})) {
      if (owner.has(id)) r.err(`${map}.${id}`, "duplicate-id", `The id “${id}” is also used in ${owner.get(id)}.`);
      else owner.set(id, map);
    }
  for (const [kind, { map }] of Object.entries(S.ENTRY_KINDS)) {
    if (!isObj(model[map])) continue;
    const entries = Object.entries(model[map]);
    if (kind !== "scene" && entries.length > (kind === "texture" ? limits.textures : limits.entries)) {
      r.err(map, "limit", `A World document can have at most ${kind === "texture" ? limits.textures : limits.entries} ${map}.`);
      continue;
    }
    for (const [id, e] of entries) {
      ENTRY_CHECKS[kind](C, e, id);
      if (r.truncated) return done();
    }
  }
  if (C.faces > limits.facesPerDocument) r.err("meshes", "limit", `A World document can have at most ${limits.facesPerDocument} faces in all.`);
  for (const id of nodeIds) {
    nodeChecks(C, model.nodes[id], id);
    if (r.truncated) return done();
  }
  if (C.channels > limits.channels) r.err("nodes", "limit", `A World document can have at most ${limits.channels} animation channels.`);
  if (C.keyframes > limits.keyframes) r.err("nodes", "limit", `A World document can have at most ${limits.keyframes} keyframes.`);
  timeline(C);
  structure(C);
  return done();
}

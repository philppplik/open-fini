// Objects and materials from short specs: the logic of world_create, world_edit and world_material. Pure.
// Everything works on a Plan (scene.js); one vocabulary of fields serves new objects and changes to old ones.
import { CapabilityError } from "../../errors.js";
import { bad, fail, label, listed, nodeOf, nodesOf, Plan, plural, pointOf, round, shapesOf, topmost, worldOf } from "./scene.js";
import { LIGHT_KINDS, MOD_PARAMS, MOD_TYPES, modDefaults, nodeDefaults, lightDefaults, primDefaults, primProblem, PRIM_KINDS, PRIM_PARAMS, materialDefaults } from "../../../engine/world/schema.js";
import { children, isInside, subtree, worldMatrix } from "../../../engine/world/tree.js";
import { composeMatrix, cross, eulerToQuat, multiply, norm, quatFromMatrix, sub } from "../../../engine/world/math.js";
import { meshEntrySync } from "../../../engine/world/mesh-body.js";
import { meshToBody } from "../../../engine/world/mesh/ofwm.js";
import { primitive } from "../../../engine/world/mesh/prims.js";
import { faceCount } from "../../../engine/world/mesh/mesh.js";
import { extrudeShape, lathe, svgToOutlines, sweepShape } from "../../../engine/world/mesh/shapes.js";
import { runOp } from "../../../engine/world/mesh/ops/index.js";
import { selectAll, sharpEdges } from "../../../engine/world/mesh/select.js";
import { GENERATORS, SLOT_MATERIALS } from "../../../engine/world/procedural/index.js";
import { findPresets, presetControls, presetMaterial, PRESETS } from "../../../engine/world/material/presets.js";
import { assign, setInput, unlink, users } from "../../../engine/world/material/edit.js";
import { isMoving, outputNode } from "../../../engine/world/material/graph.js";
import { nodeType } from "../../../engine/world/material/nodes/index.js";

export const LIMITS = Object.freeze({ objects: 500, faces: 200000 });

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v) => typeof v === "number" && Number.isFinite(v);
const want3 = (v, path) => (Array.isArray(v) && v.length === 3 && v.every(num) ? v.slice() : bad(path, "needs three numbers [x, y, z]."));
export const color = (v, path) => {
  if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (typeof v === "string" && /^#[0-9a-f]{3}$/i.test(v)) return `#${[...v.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
  return bad(path, "colors are written as #rrggbb, for example #c0392b.");
};
const bool = (v, path) => (typeof v === "boolean" ? v : bad(path, "needs true or false."));

// ------------------------------------------------------------------------------------------------ materials

/** Names for a material's values → inputs of its output node. */
const VALUES = { color: "baseColor", metallic: "metallic", roughness: "roughness", opacity: "alpha", glow: "emissive", glowStrength: "emissiveStrength", glass: "transmission", ior: "ior", coat: "clearcoat", sheen: "sheenColor", iridescence: "iridescence", thickness: "thickness" };
const MATERIAL_KEYS = ["preset", "name", "settings", ...Object.keys(VALUES)];
const presetHits = (text) => {
  const all = findPresets(text);
  if (all.length) return all;
  const seen = new Set(String(text).split(/[\s_-]+/).filter((w) => w.length > 2).flatMap((w) => findPresets(w)));
  return [...seen];
};
const suggest = (text) => (presetHits(text).length ? presetHits(text) : PRESETS).slice(0, 12).map((p) => ({ ref: p.id, name: p.name }));

export function presetOf(text, path) {
  const low = String(text).toLowerCase();
  const p = PRESETS.find((x) => x.id === low) || PRESETS.find((x) => x.name.toLowerCase() === low);
  return p || fail("not_found", `There is no starter material “${text}”.`, { path, candidates: suggest(text), hint: "Search with world_materials, or describe your own: {\"color\":\"#7a5230\",\"roughness\":0.8}." });
}

/** Changes values of a material that is in the plan. */
export function setValues(plan, id, spec, path) {
  const cur = () => plan.model.materials[id];
  for (const k of Object.keys(spec)) if (!MATERIAL_KEYS.includes(k)) bad(`${path}.${k}`, `materials have no “${k}”. They have: ${MATERIAL_KEYS.join(", ")}.`);
  if (spec.name !== undefined) plan.do({ op: "material.update", id, set: { name: String(spec.name) } }, `${path}.name`);
  for (const [k, input] of Object.entries(VALUES)) {
    if (spec[k] === undefined) continue;
    const def = nodeType(outputNode(cur()).type).inputs[input];
    if (!def) bad(`${path}.${k}`, `a ${cur().model} material has no “${k}”.`);
    const v = def.type === "color" ? color(spec[k], `${path}.${k}`) : num(spec[k]) ? spec[k] : bad(`${path}.${k}`, `needs a number from ${def.min} to ${def.max}.`);
    if (num(v) && (v < def.min || v > def.max)) bad(`${path}.${k}`, `needs a number from ${def.min} to ${def.max}.`);
    const off = unlink(cur(), input);
    if (off) {
      plan.note(`${label(cur())}: the ${k} was a pattern and is now one plain value.`);
      plan.do(off, `${path}.${k}`);
    }
    plan.do(setInput(cur(), input, v), `${path}.${k}`);
  }
  if (spec.settings !== undefined) {
    if (!isObj(spec.settings)) bad(`${path}.settings`, "needs an object such as {\"scale\": 2}.");
    const controls = presetControls({ material: cur() });
    for (const [k, v] of Object.entries(spec.settings)) {
      const c = controls.find((x) => x.name === k);
      if (!c) bad(`${path}.settings.${k}`, controls.length ? `${label(cur())} has these settings: ${controls.map((x) => `${x.name} (now ${JSON.stringify(x.value)})`).join(", ")}.` : `${label(cur())} has no settings of its own.`);
      plan.do({ op: "material.update", id, set: { [c.path]: typeof v === "string" ? color(v, `${path}.settings.${k}`) : v } }, `${path}.settings.${k}`);
    }
  }
}

/** The id of a material: an existing one, a starter material by name, a color, or a spec. Creates what is missing. */
export function materialFor(plan, spec, path) {
  const M = plan.model.materials;
  if (typeof spec === "string") {
    if (M[spec]) return spec;
    const low = spec.toLowerCase();
    const named = Object.values(M).find((m) => m.name.toLowerCase() === low);
    if (named) return named.id;
    if (spec[0] === "#") {
      const c = color(spec, path);
      const same = Object.values(M).find((m) => m.name === c);
      return same?.id || create(plan, { ...materialDefaults("pbr", { name: c, baseColor: c }) }, path);
    }
    const p = presetOf(spec, path);
    return Object.values(M).find((m) => m.name === p.name)?.id || create(plan, presetMaterial(p.id), path);
  }
  if (!isObj(spec)) bad(path, "needs the name of a material, a starter material, a color #rrggbb or {\"color\":…, \"roughness\":…}.");
  const { preset, ...rest } = spec;
  const base = preset !== undefined ? presetMaterial(presetOf(preset, `${path}.preset`).id) : materialDefaults("pbr", { name: spec.name || (typeof spec.color === "string" ? spec.color : "Material") });
  const id = create(plan, base, path);
  setValues(plan, id, rest, path);
  return id;
}
const create = (plan, fields, path) => plan.do({ op: "material.create", fields }, path)[0];

// ------------------------------------------------------------------------------------------------ meshes

/** Smooth where the surface is round, crisp where it has an edge. */
export function shade(mesh, how) {
  if (how === "flat") return runOp("set-shading", mesh, selectAll(mesh), { smooth: false }).mesh;
  const m = runOp("set-shading", mesh, selectAll(mesh), { smooth: true }).mesh;
  return runOp("mark-sharp", m, sharpEdges(m, 35), { value: true }).mesh;
}

/** The id of a mesh entry; the same geometry is stored once. */
export function meshFor(plan, mesh, name, path) {
  if (faceCount(mesh) > LIMITS.faces) fail("limit", `${path}: ${faceCount(mesh)} faces are too many for one object (at most ${LIMITS.faces}). Use fewer segments.`, { path });
  const { id: _none, ...fields } = meshEntrySync(meshToBody(mesh), { name });
  return Object.values(plan.model.meshes).find((m) => m.hash === fields.hash && m.body)?.id || plan.do({ op: "mesh.create", fields }, path)[0];
}

const points = (v, n, path) => (Array.isArray(v) && v.length >= 2 && v.every((p) => Array.isArray(p) && p.length === n && p.every(num)) ? v : bad(path, `needs a list of at least two points with ${n} numbers.`));
/** Shapes made from a path. */
const DRAWN = {
  extrude: {
    params: { svg: "svg", depth: "depth", bevel: "bevel" },
    make(s, path) {
      if (typeof s.svg !== "string" || !s.svg.trim()) bad(`${path}.svg`, "needs the path data of an SVG, for example \"M0 0 H10 V10 H0 Z\".");
      let outlines;
      try {
        outlines = svgToOutlines(s.svg, { scale: 1, tolerance: 0.05, center: true });
      } catch (e) {
        bad(`${path}.svg`, e.message);
      }
      if (!outlines.length) bad(`${path}.svg`, "the path has no closed outline.");
      // path units are arbitrary: the outline becomes 1 m tall unless `size` says otherwise
      const ys = outlines.flatMap((o) => o.outer.filter((_, i) => i % 2));
      const k = 1 / (Math.max(...ys) - Math.min(...ys) || 1);
      const sc = (r) => r.map((v) => v * k);
      const depth = s.depth ?? 0.2;
      return shade(extrudeShape(outlines.map((o) => ({ ...o, outer: sc(o.outer), holes: (o.holes || []).map(sc) })), { depth, bevel: Math.min(s.bevel ?? 0.01, depth / 2.01), bevelSegments: 2 }), "smooth");
    },
  },
  lathe: {
    params: { profile: "profile", segments: "segments" },
    make(s, path) {
      const p = points(s.profile, 2, `${path}.profile`);
      if (p.some((q) => q[0] < 0)) bad(`${path}.profile`, "points are [distance from the axis, height]; the distance cannot be negative.");
      return shade(lathe(p.flat(), { segments: Math.max(3, Math.min(256, Math.round(s.segments ?? 48))) }), "smooth");
    },
  },
  pipe: {
    params: { points: "points", radius: "radius", closed: "closed", sides: "sides" },
    make: (s, path) => shade(sweepShape(points(s.points, 3, `${path}.points`).flat(), { radius: num(s.radius) && s.radius > 0 ? s.radius : 0.05, sides: Math.max(3, Math.min(64, Math.round(s.sides ?? 12))), closed: s.closed === true }), "smooth"),
  },
};
const NODES = ["group", "light", "sun", "spot", "camera", "copy"];
/** Every value of `type` in a spec. */
export const OBJECT_TYPES = Object.freeze([...PRIM_KINDS, ...Object.keys(GENERATORS), ...Object.keys(DRAWN), ...NODES]);

// other words for the parameters of a primitive
const SAME = { height: ["depth", "height"], sides: ["vertices", "sides", "segments"], segments: ["segments", "vertices", "sides"], radius: ["radius", "radius1", "outer", "major"], inner: ["inner", "minor"] };
function primFrom(type, spec, path) {
  const P = PRIM_PARAMS[type];
  const prim = primDefaults(type);
  for (const [k, v] of Object.entries(spec)) {
    const name = k in P ? k : (SAME[k] || []).find((x) => x in P) || (type === "capsule" && k === "height" ? "length" : null);
    if (!name) bad(`${path}.${k}`, `a ${type} has no “${k}”. It has: ${Object.keys(P).join(", ")}; every object has: ${COMMON.join(", ")}.`);
    const val = type === "capsule" && k === "height" ? Math.max(0, v - 2 * (spec.radius ?? prim.radius)) : v;
    const p = primProblem(type, name, val);
    if (p) bad(`${path}.${k}`, p.message);
    prim[name] = val;
  }
  return prim;
}
function generated(type, spec, path) {
  const { make, params } = GENERATORS[type];
  const o = {};
  for (const [k, v] of Object.entries(spec)) {
    const p = params[k];
    if (!p) bad(`${path}.${k}`, `a ${type} has no “${k}”. It has: ${Object.keys(params).join(", ")}; every object has: ${COMMON.join(", ")}.`);
    if (p.of) {
      if (!p.of.includes(v)) bad(`${path}.${k}`, `is one of ${p.of.join(", ")}.`);
      o[k] = v;
      continue;
    }
    const list = p.list ? (num(v) ? new Array(p.list).fill(v) : v) : [v];
    if (!Array.isArray(list) || list.length !== (p.list || 1) || !list.every((x) => num(x) && x >= p.min && x <= p.max)) bad(`${path}.${k}`, `needs ${p.list ? `${p.list} numbers` : "a number"} from ${p.min} to ${p.max}.`);
    o[k] = p.list ? list : p.int ? Math.round(v) : v;
  }
  return make(o);
}

// ------------------------------------------------------------------------------------------------ fields

/** Fields every object takes, new or old. */
const COMMON = ["name", "position", "rotation", "scale", "size", "on", "material", "materials", "modifiers", "shading", "visible", "shadow", "tags", "children"];
const CHANGE = ["name", "position", "rotation", "scale", "move", "turn", "grow", "size", "on", "material", "materials", "modifiers", "addModifier", "visible", "locked", "shadow", "tags", "target"];
const LIGHT = ["color", "power", "cone", "penumbra", "range", "shadow", "target", "area", "kind"];
const CAMERA = ["fov", "target", "active", "focus", "fstop", "ortho"];

export function modifierFrom(plan, spec, taken, path) {
  if (typeof spec === "string") spec = { type: spec };
  if (!isObj(spec) || !MOD_TYPES.includes(spec.type)) bad(`${path}.type`, `is one of ${MOD_TYPES.join(", ")}.`);
  const P = MOD_PARAMS[spec.type];
  const mod = modDefaults(spec.type);
  for (const [k, v] of Object.entries(spec)) {
    if (k === "type" || k === "id" || k === "on") continue;
    if (!(k in P) && k !== "view") bad(`${path}.${k}`, `the ${spec.type} modifier has no “${k}”. It has: ${Object.keys(P).join(", ")}.`);
    // references to objects and materials by name
    if ((k === "with" || k === "instance" || k === "pivot" || k === "curve") && typeof v === "string") mod[k] = nodeOf(plan, v, `${path}.${k}`);
    else if (k === "texture" && typeof v === "string") mod[k] = `material:${materialFor(plan, v.replace(/^material:/, ""), `${path}.${k}`)}`;
    else if (k === "offset" && spec.type === "array") mod[k] = Array.isArray(v) ? { rel: [0, 0, 0], abs: want3(v, `${path}.offset`), node: null } : { ...mod.offset, ...v };
    else mod[k] = v;
  }
  if (spec.type === "boolean" && !mod.with) bad(`${path}.with`, "needs the object that cuts, for example {\"type\":\"boolean\",\"op\":\"difference\",\"with\":\"Window\"}.");
  let i = 1;
  while (taken.has(`d${i}`)) i++;
  taken.add(`d${i}`);
  return { id: `d${i}`, ...mod };
}

/** Turns a node so that its front (cameras and lights: the direction they look) points at a place in the world. */
export function aim(plan, id, to, path, { flat = false } = {}) {
  const m = worldMatrix(plan.model, id);
  const at = [m[12], m[13], m[14]];
  const looks = ["camera", "light"].includes(plan.node(id).type);
  let z = looks ? sub(at, to) : sub(to, at);
  if (flat) z = [z[0], 0, z[2]];
  if (Math.hypot(...z) < 1e-6) return;
  z = norm(z);
  let x = cross([0, 1, 0], z);
  if (Math.hypot(...x) < 1e-6) x = [1, 0, 0];
  x = norm(x);
  const y = cross(z, x);
  const s = plan.node(id).xf?.s || [1, 1, 1];
  const q = quatFromMatrix([...x, 0, ...y, 0, ...z, 0, 0, 0, 0, 1]);
  plan.update(id, { "xf.ro": "YXZ" }, path);
  const parent = plan.node(id).parent ? worldMatrix(plan.model, plan.node(id).parent) : null;
  const scale = parent ? [0, 1, 2].map((k) => Math.hypot(parent[k * 4], parent[k * 4 + 1], parent[k * 4 + 2]) * s[k]) : s;
  plan.place(id, composeMatrix(at, q, scale), path);
}

/** Stands objects on a surface: the bottom of their bounds touches it. `extra`: lift. */
export async function standOn(plan, shapes, id, on, path, extra = 0) {
  await shapes.load(plan.model, subtree(plan.model, [id]));
  const m = worldMatrix(plan.model, id);
  const b = shapes.bounds([id], plan.model);
  const bottom = b ? b[0][1] : m[13];
  let y = 0;
  if (on !== "ground") {
    const base = nodesOf(plan, on, path).filter((x) => !isInside(plan.model, x, id));
    if (!base.length) bad(path, "an object cannot stand on itself.");
    await shapes.load(plan.model, subtree(plan.model, base));
    const surface = shapes.surface(base.flatMap((x) => subtree(plan.model, [x])).filter((x) => !isInside(plan.model, x, id)), plan.model);
    const c = b ? [(b[0][0] + b[1][0]) / 2, (b[0][2] + b[1][2]) / 2] : [m[12], m[14]];
    const hit = surface.at(c[0], c[1]);
    if (!hit) {
      const bb = shapes.bounds(base, plan.model);
      bad(path, `${label(plan.node(id))} at x ${round(c[0])}, z ${round(c[1])} is not above “${on}”${bb ? ` (x ${round(bb[0][0])}..${round(bb[1][0])}, z ${round(bb[0][2])}..${round(bb[1][2])})` : ""}.`);
    }
    y = hit.y;
  }
  plan.shift(id, [0, y + extra - bottom, 0], path);
}

const animatedWarning = (plan, id, group, what) => {
  const n = plan.node(id);
  if (Object.keys(n.anim || {}).some((k) => k.startsWith(group))) plan.note(`${label(n)} has keys for its ${what}; they win over the new value. Change them with world_animate, or remove them with action delete.`);
};

/** Applies fields to a node; the same for new and old objects. */
export async function applyFields(plan, shapes, id, f, path) {
  const n = () => plan.node(id);
  const xf = () => ({ p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ...n().xf });
  const type = n().type;
  if (f.name !== undefined) plan.update(id, { name: String(f.name) }, `${path}.name`);
  if (f.position !== undefined) plan.update(id, { "xf.p": want3(f.position, `${path}.position`) }, `${path}.position`), animatedWarning(plan, id, "xf.p", "position");
  if (f.move !== undefined) plan.shift(id, want3(f.move, `${path}.move`), `${path}.move`), animatedWarning(plan, id, "xf.p", "position");
  if (f.rotation !== undefined) plan.update(id, { "xf.r": want3(f.rotation, `${path}.rotation`) }, `${path}.rotation`, n().xf?.q ? ["xf.q"] : []), animatedWarning(plan, id, "xf.r", "rotation");
  if (f.turn !== undefined) {
    // degrees about the vertical, or about x, y, z in the world
    const t = num(f.turn) ? [0, f.turn, 0] : want3(f.turn, `${path}.turn`);
    const m = worldMatrix(plan.model, id);
    const at = [m[12], m[13], m[14]];
    const r = composeMatrix([0, 0, 0], eulerToQuat(t, "XYZ"), [1, 1, 1]);
    const turned = multiply(r, [...m.slice(0, 12), 0, 0, 0, 1]);
    plan.place(id, [...turned.slice(0, 12), ...at, 1], `${path}.turn`);
    animatedWarning(plan, id, "xf.r", "rotation");
  }
  if (f.scale !== undefined) plan.update(id, { "xf.s": num(f.scale) ? [f.scale, f.scale, f.scale] : want3(f.scale, `${path}.scale`) }, `${path}.scale`), animatedWarning(plan, id, "xf.s", "scale");
  if (f.grow !== undefined) {
    if (!num(f.grow) || f.grow <= 0) bad(`${path}.grow`, "needs a factor above 0, for example 1.5.");
    plan.update(id, { "xf.s": xf().s.map((v) => round(v * f.grow, 5)) }, `${path}.grow`);
  }
  if (f.size !== undefined) {
    const size = Array.isArray(f.size) && f.size.length === 2 ? [f.size[0], f.size[1], null] : num(f.size) ? null : want3(f.size, `${path}.size`);
    if (size?.some((v) => v !== null && !(v > 0))) bad(`${path}.size`, "every size is above 0.");
    await shapes.load(plan.model, subtree(plan.model, [id]));
    // the size before rotation: along the object's own axes
    const flat = { ...plan.model, nodes: { ...plan.model.nodes, [id]: { ...n(), parent: null, xf: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } } } };
    const b = shapes.bounds([id], flat);
    if (!b) bad(`${path}.size`, `${label(n())} has no shape to size.`);
    const now = b[1].map((v, i) => v - b[0][i]);
    const k = size ? size.map((v, i) => (v === null || now[i] < 1e-9 ? null : v / now[i])) : new Array(3).fill(f.size / Math.max(...now));
    plan.update(id, { "xf.s": k.map((v, i) => round(v ?? (i === 2 && size?.[2] === null ? 1 : 1), 5)) }, `${path}.size`);
  }
  if (f.visible !== undefined) plan.update(id, { visible: bool(f.visible, `${path}.visible`) });
  if (f.locked !== undefined) plan.update(id, { locked: bool(f.locked, `${path}.locked`) });
  if (f.tags !== undefined) plan.update(id, { tags: Array.isArray(f.tags) ? f.tags.map(String) : [String(f.tags)] }, `${path}.tags`);
  if (f.shadow !== undefined && type !== "light") plan.update(id, { shadow: { cast: bool(f.shadow, `${path}.shadow`), receive: true } });
  if (f.material !== undefined) {
    const mat = materialFor(plan, f.material, `${path}.material`);
    const ids = type === "group" ? subtree(plan.model, [id]) : [id];
    const ops = assign(plan.model, ids, mat);
    if (!ops.length && !ids.some((x) => plan.node(x).mats?.includes(mat))) bad(`${path}.material`, `${label(n())} has no surface for a material.`);
    ops.forEach((o) => plan.do(o, `${path}.material`));
  }
  if (f.modifiers !== undefined || f.addModifier !== undefined) {
    if (type !== "mesh") bad(`${path}.modifiers`, `only meshes take modifiers, not a ${type}.`);
    const keep = f.modifiers === undefined ? n().mods || [] : [];
    const taken = new Set(keep.map((m) => m.id));
    const list = f.modifiers === undefined ? [f.addModifier].flat() : [f.modifiers].flat().filter(Boolean);
    plan.update(id, { mods: [...keep, ...list.map((m, i) => modifierFrom(plan, m, taken, `${path}.${f.modifiers === undefined ? "addModifier" : "modifiers"}[${i}]`))] }, `${path}.modifiers`);
  }
  if (type === "light") lightFields(plan, id, f, path);
  if (type === "camera") cameraFields(plan, id, f, path);
  if (f.on !== undefined) {
    const p = xf().p;
    if (f.position === undefined && f.move === undefined && f.on !== "ground" && plan.made.includes(id)) {
      // new and without a place of its own: in the middle of what it stands on
      const [bx, , bz] = pointOf(plan, await shapes.load(plan.model, subtree(plan.model, nodesOf(plan, f.on, `${path}.on`))), f.on, `${path}.on`);
      const m = worldMatrix(plan.model, id);
      plan.shift(id, [bx - m[12], 0, bz - m[14]], `${path}.on`);
    }
    await standOn(plan, shapes, id, f.on, `${path}.on`, f.position !== undefined ? p[1] : 0);
  }
  if (f.target !== undefined && f.target !== null) aim(plan, id, pointOf(plan, await shapes.load(plan.model, listed(plan.model, plan.scene).map((x) => x.id)), f.target, `${path}.target`), `${path}.target`);
}

/** A new light. Soft lights count in lumens like lamps, not in watts. */
const lamp = (kind) => ({ ...lightDefaults(kind), ...(kind === "area" && { unit: "lm", power: 800 }) });
function lightFields(plan, id, f, path) {
  const L = plan.node(id).light;
  if (f.kind !== undefined && f.kind !== L.kind) {
    if (!LIGHT_KINDS.includes(f.kind)) bad(`${path}.kind`, `is one of ${LIGHT_KINDS.join(", ")} (dir is the sun).`);
    plan.update(id, { light: { ...lamp(f.kind), color: L.color } }, path);
  }
  const set = {};
  if (f.color !== undefined) set["light.color"] = color(f.color, `${path}.color`);
  for (const k of ["power", "cone", "penumbra", "range"]) if (f[k] !== undefined) set[`light.${k}`] = f[k];
  if (f.area !== undefined) set["light.size"] = num(f.area) ? [f.area, f.area] : f.area;
  if (f.shadow !== undefined) set["light.shadow"] = { ...plan.node(id).light.shadow, on: bool(f.shadow, `${path}.shadow`) };
  if (Object.keys(set).length) plan.update(id, set, path);
}
function cameraFields(plan, id, f, path) {
  const set = {};
  if (f.fov !== undefined) set["cam.fov"] = f.fov;
  if (f.ortho !== undefined) Object.assign(set, f.ortho === false ? { "cam.kind": "persp" } : { "cam.kind": "ortho", ...(num(f.ortho) && { "cam.size": f.ortho }) });
  if (f.focus !== undefined || f.fstop !== undefined) set["cam.dof"] = { ...plan.node(id).cam.dof, on: f.fstop !== 0 && f.focus !== 0, ...(f.focus > 0 && { focus: f.focus }), ...(f.fstop > 0 && { fstop: f.fstop }) };
  if (Object.keys(set).length) plan.update(id, set, path);
  if (f.active) plan.do({ op: "scene.update", id: plan.scene, set: { camera: id } }, path);
}

// ------------------------------------------------------------------------------------------------ create

async function build(plan, shapes, spec, parent, path, budget) {
  if (!isObj(spec)) bad(path, "needs an object such as {\"type\":\"box\",\"size\":[1,1,1],\"on\":\"ground\"}.");
  spec = tidy(plan, spec, path);
  if (++budget.n > LIMITS.objects) fail("limit", `At most ${LIMITS.objects} objects in one call. For many equal things, make one and use world_arrange with action scatter, grid or circle.`);
  const type = String(spec.type ?? (spec.children ? "group" : ""));
  if (!OBJECT_TYPES.includes(type)) bad(`${path}.type`, type ? `“${type}” is not a type.${type === "text" ? " World has no 3D text yet: draw the letters as an SVG path and use extrude." : ""}` : "is missing.", { hint: `Types: ${OBJECT_TYPES.join(", ")}.` });
  const own = {};
  const common = {};
  const extra = type === "camera" ? CAMERA : ["light", "sun", "spot"].includes(type) ? LIGHT : [];
  for (const [k, v] of Object.entries(spec)) {
    if (k === "type" || v === undefined || v === null) continue;
    // `size` is a real measure for boxes, planes and generators, and a fit for everything else
    const isOwn = k === "size" ? !!(PRIM_PARAMS[type]?.size || GENERATORS[type]?.params.size) : !COMMON.includes(k) && !extra.includes(k) && k !== "target";
    if (isOwn) own[k] = v;
    else common[k] = v;
  }
  const fields = { ...nodeDefaults(PRIM_KINDS.includes(type) || GENERATORS[type] || DRAWN[type] ? "mesh" : type === "copy" ? "instance" : ["sun", "spot"].includes(type) ? "light" : type), name: spec.name || type.replace(/^./, (c) => c.toUpperCase()).replace(/-/g, " ") };
  const make = (t, f) => plan.do({ op: "node.create", type: t, scene: plan.scene, parent, fields: f }, path)[0];
  let id;
  const noOwn = (list) => {
    const k = Object.keys(own).find((x) => !list.includes(x));
    if (k) bad(`${path}.${k}`, `a ${type} has no “${k}”. It has: ${[...new Set([...list, ...extra, ...COMMON])].join(", ")}.`);
  };
  if (PRIM_KINDS.includes(type)) {
    const prim = primFrom(type, own, path);
    if (common.shading === undefined) fields.prim = prim;
    else {
      delete fields.prim;
      if (!["flat", "smooth"].includes(common.shading)) bad(`${path}.shading`, "is flat or smooth.");
      fields.mesh = meshFor(plan, shade(primitive(prim), common.shading), fields.name, path);
    }
    id = make("mesh", fields);
  } else if (GENERATORS[type] || DRAWN[type]) {
    delete fields.prim;
    let mesh;
    let slots = [];
    if (GENERATORS[type]) ({ mesh, slots } = generated(type, own, path));
    else {
      noOwn(Object.keys(DRAWN[type].params));
      try {
        mesh = DRAWN[type].make(own, path);
      } catch (e) {
        if (e instanceof CapabilityError) throw e;
        bad(path, e.message);
      }
    }
    if (common.shading) mesh = shade(mesh, common.shading);
    const given = common.materials || {};
    for (const k of Object.keys(given)) if (!slots.includes(k)) bad(`${path}.materials.${k}`, slots.length ? `a ${type} has the parts ${slots.join(", ")}.` : `a ${type} has one material; use material.`);
    const main = type === "tree" ? slots.length - 1 : 0;
    fields.mats = slots.map((s, i) => materialFor(plan, given[s] ?? (i === main ? common.material : undefined) ?? SLOT_MATERIALS[s], `${path}.materials.${s}`));
    if (slots.length) delete common.material;
    fields.mesh = meshFor(plan, mesh, fields.name, path);
    id = make("mesh", fields);
  } else if (type === "copy") {
    noOwn(["of"]);
    const of = nodeOf(plan, own.of ?? bad(`${path}.of`, "needs the object to copy."), `${path}.of`);
    if (plan.node(of).type === "group") bad(`${path}.of`, "a group cannot be copied like this; use world_edit with action duplicate.");
    id = make("instance", { ...fields, name: spec.name || plan.node(of).name, of: plan.node(of).type === "instance" ? plan.node(of).of : of });
  } else if (type === "group") {
    noOwn([]);
    id = make("group", fields);
  } else if (type === "camera") {
    noOwn([]);
    id = make("camera", fields);
    if (!plan.model.scenes[plan.scene].camera) common.active ??= true;
  } else {
    noOwn([]);
    const kind = type === "sun" ? "dir" : type === "spot" ? "spot" : common.kind || "point";
    if (!LIGHT_KINDS.includes(kind)) bad(`${path}.kind`, `is one of ${LIGHT_KINDS.join(", ")} (dir is the sun).`);
    delete common.kind;
    id = make("light", { ...fields, light: lamp(kind) });
    if (type === "sun") common.position ??= [4, 8, 5];
    if (["dir", "spot", "area"].includes(kind)) common.target ??= [0, 0, 0];
  }
  const { children: kids, on, target, ...now } = common;
  delete now.materials;
  await applyFields(plan, shapes, id, now, path);
  if (kids !== undefined) {
    if (!Array.isArray(kids)) bad(`${path}.children`, "needs a list of objects.");
    for (const [i, k] of kids.entries()) await build(plan, shapes, k, id, `${path}.children[${i}]`, budget);
  }
  // with everything inside it, so that a whole group stands on something
  if (on !== undefined || target !== undefined) await applyFields(plan, shapes, id, { ...(on !== undefined && { on, ...(now.position && { position: now.position }) }), ...(target !== undefined && { target }) }, path);
  return id;
}

/** What a model needs to go on: ids, names and where things are. */
export async function report(plan, ids) {
  const shapes = await shapesOf(plan.model, plan.scene, subtree(plan.model, ids));
  return ids.slice(0, 60).map((id) => {
    const n = plan.node(id);
    const b = shapes.bounds([id]);
    return { id, name: n.name, ...(b ? { min: b[0].map((v) => round(v)), max: b[1].map((v) => round(v)) } : { position: n.xf?.p?.map((v) => round(v)) }), ...(children(plan.model, id).length && { inside: subtree(plan.model, [id]).length - 1 }) };
  });
}

const names = (plan, ids) => `${ids.slice(0, 5).map((id) => label(plan.node(id))).join(", ")}${ids.length > 5 ? ` and ${ids.length - 5} more` : ""}`;
const unknownFields = (o, allowed, path) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(`${path}.${k}`, `there is no “${k}” here. Known: ${allowed.join(", ")}.`);
};

/** Everyday names of types, and fields that say the type under another name. */
const TYPE_WORDS = { cube: "box", cuboid: "box", ball: "sphere", ground: "plane", floor: "plane", cylindre: "cylinder", ring: "torus", donut: "torus", lamp: "light", pointlight: "light", spotlight: "spot", sunlight: "sun", directional: "sun" };
const typeWord = (v) => {
  const low = String(v ?? "").trim().toLowerCase().replace(/[\s_]+/g, "-");
  return OBJECT_TYPES.includes(low) ? low : TYPE_WORDS[low.replace(/-/g, "")];
};
/** How a new object was meant when its spec nearly fits. Nothing exists yet, so the worst case is one object to correct. */
function tidy(plan, spec, path) {
  const s = { ...spec };
  const say = (text) => plan.note(`${path}: ${text}`);
  let type = typeWord(s.type);
  // {"x":1,"y":2,"z":3} and {"width":1,"height":2,"depth":3} for lists, "2" for 2
  for (const k of ["position", "rotation", "scale", "size", "target"]) {
    const v = s[k];
    const list = isObj(v) ? [["x", "y", "z"], ["width", "height", "depth"], ["w", "h", "d"], ["width", "depth"], ["width", "height"], ["x", "z"], ["w", "d"]].find((ks) => Object.keys(v).length === ks.length && ks.every((x) => x in v))?.map((x) => v[x]) : typeof v === "string" && /^[\s[(]*[-\d.][-\d.\s,e]*[\s\])]*$/i.test(v) ? v.match(/-?[\d.]+(e-?\d+)?/gi) : v;
    if (!Array.isArray(list)) continue;
    const nums = list.map((x) => (typeof x === "string" && x.trim() ? Number(x) : x));
    if (list === v ? nums.every((x, i) => x === v[i]) : !nums.every(num)) continue;
    if (!nums.every(num)) continue;
    s[k] = nums.length === 1 ? nums[0] : nums;
    say(`${k} is a list of numbers; used ${JSON.stringify(s[k])}`);
  }
  if (s.type === undefined && !s.children) {
    for (const k of ["kind", "shape", "primitive", "geometry", "object"]) {
      if (typeof s[k] === "string" && (type = typeWord(s[k]))) {
        delete s[k];
        break;
      }
    }
    // "Tree 3", "pine tree": the last word of the name is a type
    type ||= typeWord(String(s.name || "").replace(/[\s_-]*\d+$/, "").split(/[\s_-]+/).pop());
    // fields that only one kind of object has
    if (!type) {
      if (["intensity", "power", "penumbra", "cone"].some((k) => k in s)) type = "cone" in s || "penumbra" in s ? "spot" : "light";
      else if ("fov" in s || "fstop" in s) type = "camera";
      else if (s.of !== undefined) type = "copy";
      else if (Array.isArray(s.size) && s.size.every(num) && s.size.length === 3) type = "box";
      else if (Array.isArray(s.size) && s.size.every(num) && s.size.length === 2) type = "plane";
      else if (num(s.radius)) type = num(s.height) || num(s.depth) ? "cylinder" : "sphere";
    }
    if (type) say(`has no type; made a ${type}`);
  }
  if (type) s.type = type;
  else return s;
  if (num(s.rotation)) {
    s.rotation = [0, s.rotation, 0];
    say(`rotation is [x, y, z]; turned it ${s.rotation[1]}° about the vertical`);
  }
  // a flat thing with a thickness: [width, thickness, depth] or [width, depth, 0]
  if (["plane", "grid", "terrain"].includes(type) && Array.isArray(s.size) && s.size.length === 3 && s.size.every(num)) {
    const [x, y, z] = s.size;
    s.size = y <= Math.min(x, z) ? [x, z] : [x, y];
    say(`the size of a ${type} is [width, depth]; used ${JSON.stringify(s.size)}`);
  }
  if (Array.isArray(s.size) && s.size.length === 1 && num(s.size[0])) s.size = s.size[0];
  const extra = type === "camera" ? CAMERA : ["light", "sun", "spot"].includes(type) ? LIGHT : [];
  if (extra === LIGHT) {
    const w = ["intensity", "brightness", "strength", "energy"].find((k) => s[k] !== undefined);
    if (w && s.power === undefined && num(Number(s[w])) && Number(s[w]) >= 0) {
      // elsewhere 1 is an ordinary lamp; here a lamp has 800 lumens and the sun 3 lux
      const usual = lamp(type === "sun" ? "dir" : type === "spot" ? "spot" : LIGHT_KINDS.includes(s.kind) ? s.kind : "point").power;
      const n = Number(s[w]);
      s.power = usual > 20 && n <= 20 ? round(n * usual) : n;
      delete s[w];
      say(`a light has no ${w}. Brightness is power, an ordinary one has ${usual}: used power ${s.power} for ${w} ${n}`);
    }
  }
  const known = (k) => k === "type" || k === "target" || COMMON.includes(k) || extra.includes(k) || k === "of" || k in (PRIM_PARAMS[type] || GENERATORS[type]?.params || DRAWN[type]?.params || {}) || (PRIM_PARAMS[type] && k in SAME);
  const odd = Object.keys(s).filter((k) => !known(k));
  if (odd.length) {
    for (const k of odd) delete s[k];
    say(`a ${type} has no ${odd.join(", ")}; left out${extra === LIGHT ? ". Brightness is power" : ""}. It has: ${[...Object.keys(PRIM_PARAMS[type] || GENERATORS[type]?.params || DRAWN[type]?.params || {}), ...extra, ...COMMON].join(", ")}`);
  }
  if (typeof s.material === "string" && s.material[0] !== "#") {
    try {
      materialFor(plan, s.material, `${path}.material`);
    } catch (e) {
      if (!(e instanceof CapabilityError) || e.code !== "not_found") throw e;
      say(`there is no material “${s.material}”; it is plain for now. Similar: ${suggest(s.material).slice(0, 6).map((m) => m.ref).join(", ")}, or #rrggbb`);
      delete s.material;
    }
  }
  return s;
}

export async function planCreate(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const shapes = await shapesOf(plan.model, plan.scene, []);
  let parent = a.parent ? nodeOf(plan, a.parent, "parent") : null;
  let wrap = null;
  if (a.group) {
    wrap = plan.do({ op: "node.create", type: "group", scene: plan.scene, parent, fields: { ...nodeDefaults("group"), name: a.group } })[0];
    parent = wrap;
  }
  const ids = [];
  const budget = { n: 0 };
  for (const [i, s] of a.objects.entries()) ids.push(await build(plan, shapes, s, parent, `objects[${i}]`, budget));
  if (wrap && a.position) await applyFields(plan, shapes, wrap, { position: a.position }, "position");
  if (wrap && a.on) await applyFields(plan, shapes, wrap, { on: a.on, ...(a.position && { position: a.position }) }, "on");
  const top = wrap ? [wrap] : ids;
  return { plan, select: top, result: { summary: `Created ${names(plan, top)}${budget.n > top.length ? ` (${plural(budget.n, "object")})` : ""}.`, ids: top, objects: await report(plan, wrap ? [wrap, ...ids] : ids) } };
}

// ------------------------------------------------------------------------------------------------ edit

export async function planUpdate(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const ids = nodesOf(plan, a.objects);
  const shapes = await shapesOf(plan.model, plan.scene, []);
  for (const id of ids) {
    const n = plan.node(id);
    const prim = n.prim;
    const allowed = [...CHANGE, ...(n.type === "light" ? LIGHT : n.type === "camera" ? CAMERA : [])];
    const own = Object.fromEntries(Object.entries(a.set).filter(([k]) => prim && (k === "size" ? "size" in PRIM_PARAMS[prim.kind] : !allowed.includes(k))));
    const rest = Object.fromEntries(Object.entries(a.set).filter(([k]) => !(k in own)));
    if (Object.keys(own).length) {
      const { kind, ...now } = prim;
      plan.update(id, { prim: primFrom(kind, { ...now, ...own }, "set") }, "set");
    }
    if (!prim && n.type === "mesh" && !Object.keys(rest).every((k) => allowed.includes(k))) bad(`set.${Object.keys(rest).find((k) => !allowed.includes(k))}`, `${label(n)} is an edited or generated mesh without such parameters. Create it again, size it with size, or change it with world_mesh. Fields: ${allowed.join(", ")}.`);
    unknownFields(rest, allowed, "set");
    if (rest.materials !== undefined) {
      if (!Array.isArray(rest.materials)) bad("set.materials", "needs a list, one material for every slot in order.");
      plan.update(id, { mats: rest.materials.map((m, i) => (m === null ? null : materialFor(plan, m, `set.materials[${i}]`))) }, "set.materials");
      delete rest.materials;
    }
    await applyFields(plan, shapes, id, rest, "set");
  }
  return { plan, select: ids, result: { summary: plan.ops.length ? `Changed ${names(plan, ids)}.` : "Nothing had to change.", ids, objects: await report(plan, ids) } };
}

export async function planDelete(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const ids = topmost(plan.model, nodesOf(plan, a.objects));
  const said = names(plan, ids);
  const all = subtree(plan.model, ids);
  const gone = new Set(all);
  const copies = Object.values(plan.model.nodes).filter((n) => n.type === "instance" && gone.has(n.of) && !gone.has(n.id));
  if (copies.length) fail("conflict", `${label(plan.node(copies[0].of))} is the original of ${plural(copies.length, "copy", "copies")}. Delete the copies too, or hide the original with visible: false.`, { path: "objects", candidates: copies.map((n) => ({ ref: n.id, name: n.name })) });
  const cam = plan.model.scenes[plan.scene].camera;
  plan.do({ op: "node.delete", ids }, "objects");
  if (gone.has(cam)) plan.note("The camera of the scene is gone; make another one with world_camera.");
  return { plan, result: { summary: `Deleted ${said}${all.length > ids.length ? ` with ${plural(all.length - ids.length, "object")} inside` : ""}.`, deleted: all.length } };
}

export async function planDuplicate(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const src = topmost(plan.model, nodesOf(plan, a.objects));
  const shapes = await shapesOf(plan.model, plan.scene, subtree(plan.model, src));
  const step = a.offset || [round((() => { const b = shapes.bounds(src); return b ? (b[1][0] - b[0][0]) * 1.2 : 1; })()), 0, 0];
  if (a.count * subtree(plan.model, src).length > LIMITS.objects * 4) fail("limit", `That makes more than ${LIMITS.objects * 4} objects.`, { path: "count" });
  const ids = [];
  for (let i = 1; i <= a.count; i++) {
    const before = new Set(Object.keys(plan.model.nodes));
    const op = { op: "node.duplicate", ids: src, linked: a.linked, offset: step.map((v) => v * i) };
    // the ids of copies come from the engine: repeat the result as plain nodes, so document and plan agree
    const made = duplicateAsNodes(plan, op);
    ids.push(...made.filter((id) => !before.has(id)));
  }
  return { plan, select: ids, result: { summary: `Made ${plural(ids.length, "copy", "copies")} of ${names(plan, src)}.`, ids, objects: await report(plan, ids) } };
}
/** node.duplicate through a plan: the new nodes with fixed ids. */
export function duplicateAsNodes(plan, op) {
  const probe = new Plan({ ...plan.w, model: plan.model });
  const top = probe.do(op, "objects");
  const fresh = Object.values(probe.model.nodes).filter((n) => !plan.model.nodes[n.id]);
  plan.do({ op: "node.insert", nodes: fresh }, "objects");
  // copies may have moved the order keys of their neighbors
  for (const n of Object.values(probe.model.nodes)) if (plan.model.nodes[n.id] && plan.model.nodes[n.id] !== n && plan.model.nodes[n.id].ord !== n.ord) plan.note("The order in the outliner changed a little.");
  return top;
}

export async function planMove(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const ids = topmost(plan.model, nodesOf(plan, a.objects));
  const n0 = plan.node(ids[0]);
  if ((a.into === undefined) === (a.group === undefined)) bad("into", "name an existing group with into (null: out of every group), or a new one with group.");
  let parent = a.into ? nodeOf(plan, a.into, "into") : null;
  if (a.group !== undefined) {
    const shapes = await shapesOf(plan.model, plan.scene, subtree(plan.model, ids));
    const b = shapes.bounds(ids);
    // the group starts at the foot of its content, so that it turns and scales sensibly
    const p = b ? [(b[0][0] + b[1][0]) / 2, b[0][1], (b[0][2] + b[1][2]) / 2].map((v) => round(v, 4)) : [0, 0, 0];
    parent = plan.do({ op: "node.create", type: "group", scene: plan.scene, parent: null, fields: { ...nodeDefaults("group"), name: a.group } })[0];
    if (n0.parent) plan.do({ op: "node.move", ids: [parent], parent: n0.parent });
    plan.place(parent, composeMatrix(p, [0, 0, 0, 1], [1, 1, 1]));
  }
  const before = new Map(ids.map((id) => [id, worldMatrix(plan.model, id)]));
  plan.do({ op: "node.move", ids, parent }, "into");
  for (const id of ids) plan.place(id, before.get(id), "into");
  return { plan, select: a.group !== undefined ? [parent] : ids, result: { summary: parent ? `Moved ${names(plan, ids)} into ${label(plan.node(parent))}.` : `Moved ${names(plan, ids)} out of its group.`, ids: parent ? [parent, ...ids] : ids } };
}

// ------------------------------------------------------------------------------------------------ material

export async function planMaterial(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const { material, to, ...spec } = a;
  let id;
  if (material !== undefined) {
    id = Object.values(plan.model.materials).find((m) => m.id === material || m.name.toLowerCase() === material.toLowerCase())?.id;
    if (!id) fail("not_found", `The scene has no material “${material}”.`, { path: "material", candidates: Object.values(plan.model.materials).map((m) => ({ ref: m.id, name: m.name })), hint: "To add a starter material, use preset instead of material." });
    if (spec.preset !== undefined) {
      const fresh = presetMaterial(presetOf(spec.preset, "preset").id);
      plan.do({ op: "material.update", id, set: { graph: fresh.graph, model: fresh.model, blend: fresh.blend, side: fresh.side, name: spec.name || fresh.name } }, "preset");
      delete spec.preset;
    }
    setValues(plan, id, spec, "material");
  } else {
    if (!Object.keys(spec).length) bad("preset", "name a starter material (preset), values such as color and roughness, or an existing material to change.");
    id = materialFor(plan, spec, "material");
  }
  let ids = [];
  if (to !== undefined) {
    ids = nodesOf(plan, to, "to");
    const ops = assign(plan.model, subtree(plan.model, ids), id);
    if (!ops.length && !users(plan.model, id).length) bad("to", "these objects have no surface.");
    ops.forEach((o) => plan.do(o, "to"));
  }
  const m = plan.model.materials[id];
  const n = users(plan.model, id).length;
  return { plan, select: ids, result: { summary: `${material === undefined ? "Added" : "Changed"} the material ${label(m)}${ids.length ? ` on ${names(plan, ids)}` : ""}.`, id, name: m.name, users: n, settings: presetControls({ material: m }).map(({ name, value }) => ({ name, value })), ...(isMoving(m) && { moves: true }) } };
}

/** Starter materials and those of the scene. */
export function listMaterials(ctx, a) {
  const w = worldOf(ctx);
  const own = Object.values(w.model.materials).map((m) => ({ id: m.id, name: m.name, users: users(w.model, m.id).length }));
  let hits = findPresets(a.search || "", a.group || "");
  let note;
  if (!hits.length && a.search) {
    hits = presetHits(a.search).filter((p) => !a.group || p.group === a.group);
    note = hits.length ? "No material has all the words; these have some of them." : "Nothing fits. Leave search out to see everything, or describe your own with world_material.";
  }
  const shown = hits.slice(0, a.search || a.group ? 40 : 100);
  return { summary: `${plural(hits.length, "starter material")}, ${plural(own.length, "material")} in the scene.`, starters: shown.map((p) => ({ preset: p.id, name: p.name, group: p.group, ...((a.search || a.group) && { settings: presetControls(p).map((c) => `${c.name}=${JSON.stringify(c.value)}`).join(" ") }), ...(isMoving(p.material) && { moves: true }) })), scene: own, ...(note && { note }) };
}

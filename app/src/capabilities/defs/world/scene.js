// What every World capability works with: the open scene, a plan of operations on a working copy, references to objects,
// evaluated shapes and surfaces. Pure; loaded with the first call (index.js holds only the definitions).
//
//   worldOf(ctx) → { doc, prj, ws, model, scene, time, selection }      throws when no World scene is open
//   new Plan(w)     do(op) → ids (runs on the copy; OpErrors become readable CapabilityErrors), anim(op), model, made
//   commit(ctx, plan)                                 the plan as one operation inside the undo step of the runtime
//   nodesOf(w | plan, refs, path, o) / nodeOf(…)      references: id, name, "name*", "all", "selection", "tag:x"
//   shapesOf(model, scene, ids?) → Promise<Shapes>    meshes after modifiers: bounds(ids), surface(ids)
//   Surface.at(x, z, below?) → { y, normal } | null   the highest point under a height
import { CapabilityError } from "../../errors.js";
import { apply, OpError } from "../../../engine/world/ops.js";
import { expandAnim } from "../../../engine/world/anim-ops.js";
import { evaluateAt } from "../../../engine/world/evaluate.js";
import { ensureWorld } from "../../../engine/world/project.js";
import { opStep } from "../../../engine/world/step.js";
import { children, isInside, roots, sceneList, subtree, topmost, walk, worldMatrix } from "../../../engine/world/tree.js";
import { baseMesh, evaluatedMesh } from "../../../engine/world/scene-mesh.js";
import { decompose, invert, multiply, transformPoint } from "../../../engine/world/math.js";
import { triangulateFaceLocal } from "../../../engine/world/mesh/triangulate.js";

export const fail = (code, message, more) => {
  throw new CapabilityError(code, message, more);
};
export const bad = (path, message, more = {}) => fail("invalid_input", `${path}: ${message}`, { path, ...more });
export const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d || 0;
export const vec = (v, d = 2) => v.map((x) => round(x, d)).join(",");
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const label = (n) => `“${n.name || n.id}”`;

export function worldOf(ctx) {
  const { doc, app } = ctx;
  const prj = doc.office;
  if (prj?.kind !== "world") fail("not_found", `“${doc.name}” is not a World scene.`, { hint: app ? "Create one with world_new, or ask the person to open one." : "Create one with: ofini new world scene.ofini" });
  const info = ensureWorld(prj);
  const ws = app?.worldUI?.doc === doc ? app.worldUI : null;
  const model = prj.model;
  const scene = ws?.scene && model.scenes[ws.scene] ? ws.scene : prj.view?.world?.scene && model.scenes[prj.view.world.scene] ? prj.view.world.scene : sceneList(model)[0]?.id;
  if (!scene) fail("failed", "The document has no scene.");
  return { doc, prj, info, ws, model, scene, time: prj.view?.world?.time ?? model.timeline?.start ?? 0, selection: ws ? [...ws.selection] : null };
}

export class Plan {
  constructor(w) {
    this.w = w;
    this.scene = w.scene;
    this.selection = w.selection;
    this.model = w.model;
    this.ops = [];
    this.made = [];
    this.notes = [];
  }

  note(text) {
    if (!this.notes.includes(text)) this.notes.push(text);
  }

  /** One operation on the working copy; `path` names the part of the input it comes from. */
  do(op, path = "") {
    let r;
    try {
      r = apply(this.model, op);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      const code = e.code === "limit" || e.code === "depth" ? "limit" : e.code === "in-use" ? "conflict" : "invalid_input";
      fail(code, `${path ? `${path}: ` : ""}${e.message}`, { ...(path && { path }) });
    }
    if (r.model === this.model) return [];
    this.model = r.model;
    // the copy decides the ids, the document gets the same ones
    this.ops.push(/\.create$/.test(op.op) && !op.id ? { ...op, id: r.ids[0] } : op);
    if (op.op === "node.create") this.made.push(r.ids[0]);
    return r.ids;
  }

  /** An animation operation (engine/world/anim-ops.js) as its plain operations. */
  anim(op, path = "") {
    let list;
    try {
      list = expandAnim(this.model, op);
    } catch (e) {
      if (!(e instanceof OpError)) throw e;
      bad(path || "keys", e.message);
    }
    for (const x of list) this.do(x, path);
    return list;
  }

  update(id, set, path = "", unset) {
    return this.do({ op: "node.update", id, set, ...(unset?.length && { unset }) }, path);
  }

  node(id) {
    return this.model.nodes[id];
  }

  /** Writes a world matrix into a node (kept in the rotation order it has), with its own scale unless `scale`. */
  place(id, matrix, path = "") {
    const n = this.node(id);
    const local = n.parent ? multiply(invert(worldMatrix(this.model, n.parent)) || bad(path, "the group is scaled to zero"), matrix) : matrix;
    const { p, r, s } = decompose(local, n.xf?.ro || "XYZ");
    const clean = (v) => v.map((x) => round(x, 5));
    this.update(id, { "xf.p": clean(p), "xf.r": clean(r), "xf.s": clean(s) }, path, n.xf?.q ? ["xf.q"] : []);
  }

  /** Moves a node by a distance in world space. */
  shift(id, d, path = "") {
    if (d.every((v) => Math.abs(v) < 1e-9)) return;
    const n = this.node(id);
    const m = n.parent ? invert(worldMatrix(this.model, n.parent)) : null;
    const q = m ? [0, 1, 2].map((r) => m[r] * d[0] + m[4 + r] * d[1] + m[8 + r] * d[2]) : d;
    const p = n.xf?.p || [0, 0, 0];
    this.update(id, { "xf.p": p.map((v, i) => round(v + q[i], 5)) }, path);
  }
}

const bodyBytes = (op) => op.ops.reduce((n, x) => n + (x.fields?.body?.length || 0), 0);

/** Makes the plan part of the document. Runs inside the undo step the runtime has opened. */
export function commit(ctx, plan, { select, look, lit } = {}) {
  const { prj, info, doc, model } = plan.w;
  if (info.readOnly) fail("not_allowed", "This scene is read-only (saved by a newer version, or damaged).");
  plan.notes.forEach(ctx.warn);
  const op = { op: "batch", ops: plan.ops };
  const step = plan.ops.length ? opStep(model, op) : null;
  if (!step) return false;
  doc._do({ redo: () => prj.set(step.redo(prj.model), { origin: "redo" }), undo: () => prj.set(step.undo(prj.model), { origin: "undo" }), meta: true, bytes: 256 + bodyBytes(op) });
  const colored = plan.ops.some((o) => o.op.startsWith("material."));
  ctx.after((app) => {
    const ws = app.worldUI;
    if (ws?.doc !== doc) return;
    if (lit || colored) ws.showLook?.(lit ? "rendered" : "material");
    if (select?.length) ws.select(select);
    if (look) ws.lookThrough?.(look);
    else ws.bringIntoView?.(select?.length ? select : null);
  });
  return true;
}

// ------------------------------------------------------------------------------------------------ references

const isHelper = (n) => n.type === "camera" || n.type === "light";
/** Objects of the scene in the order of the outliner. */
export function listed(model, scene) {
  const out = [];
  walk(model, scene, (n) => void out.push(n));
  return out;
}

function nearest(list, text) {
  const q = text.toLowerCase();
  const words = q.split(/[\s_-]+/).filter(Boolean);
  const score = (n) => {
    const s = (n.name || "").toLowerCase();
    return s.includes(q) || (s && q.includes(s)) ? 2 : words.some((x) => s.includes(x)) ? 1 : 0;
  };
  return [...list].sort((a, b) => score(b) - score(a)).slice(0, 12).map((n) => ({ ref: n.id, name: n.name || n.type }));
}

/**
 * The nodes that references name, in order and without repeats.
 * @param {{ model, scene, selection }} w @param {string|string[]} refs
 */
export function nodesOf(w, refs, path = "objects") {
  const all = listed(w.model, w.scene);
  const out = new Set();
  const list = (Array.isArray(refs) ? refs : [refs]).flatMap((r) => (typeof r === "string" && !all.some((n) => n.id === r || n.name === r) ? r.split(",") : [r])).map((r) => String(r ?? "").trim()).filter(Boolean);
  if (!list.length) bad(path, "name at least one object.", { candidates: nearest(all, "") });
  for (const ref of list) {
    const low = ref.toLowerCase();
    let hit;
    if (w.model.nodes[ref]?.scene === w.scene) hit = [w.model.nodes[ref]];
    else if (low === "selection") {
      if (!w.selection) fail("needs_window", "“selection” needs the open scene in the window. Name the objects instead.", { path });
      if (!w.selection.length) fail("not_found", "Nothing is selected.", { path, candidates: nearest(all, "") });
      hit = w.selection.map((id) => w.model.nodes[id]).filter(Boolean);
    } else if (low === "all") hit = roots(w.model, w.scene).map((id) => w.model.nodes[id]).filter((n) => !isHelper(n));
    else if (low.startsWith("tag:")) hit = all.filter((n) => n.tags?.includes(ref.slice(4)));
    else {
      hit = all.filter((n) => n.name === ref);
      if (!hit.length) hit = all.filter((n) => (n.name || "").toLowerCase() === low);
      if (!hit.length && ref.includes("*")) {
        const re = new RegExp(`^${low.split("*").map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
        hit = all.filter((n) => re.test((n.name || "").toLowerCase()));
      }
    }
    if (!hit.length) fail("not_found", all.length ? `There is no object “${ref}”.` : "The scene is empty.", { path, candidates: nearest(all, ref) });
    hit.forEach((n) => out.add(n.id));
  }
  return [...out];
}

export function nodeOf(w, ref, path = "object") {
  const ids = nodesOf(w, ref, path);
  if (ids.length > 1) fail("ambiguous", `“${ref}” names ${ids.length} objects. Use an id.`, { path, candidates: ids.map((id) => ({ ref: id, name: `${w.model.nodes[id].name} at ${vec(w.model.nodes[id].xf?.p || [0, 0, 0])}` })) });
  return ids[0];
}

/** A point: [x, y, z] or the middle of an object. */
export function pointOf(w, shapes, v, path) {
  if (Array.isArray(v)) return v;
  const id = nodeOf(w, v, path);
  const b = shapes.bounds([id]);
  if (b) return [0, 1, 2].map((i) => (b[0][i] + b[1][i]) / 2);
  return worldMatrix(w.model, id).slice(12, 15);
}

// ------------------------------------------------------------------------------------------------ shapes

/** Modifiers that change the size of an object; the others only refine its surface. */
const RESHAPES = new Set(["mirror", "array", "solidify", "displace", "boolean", "scatter", "wireframe"]);
const cache = new WeakMap(); // prim, body or modifier list → { src, mesh }

const sourceOf = (model, n) => (typeof n.mesh === "string" ? model.meshes[n.mesh]?.body : n.prim) || null;

async function meshOf(model, n) {
  const src = sourceOf(model, n) || (n.type === "shape3d" ? n.path : null);
  if (!src) return null;
  const mods = (n.mods || []).filter((m) => m.on !== false && RESHAPES.has(m.type));
  if (mods.length) {
    const c = cache.get(n.mods);
    if (c?.src === src) return c.mesh;
    const r = await evaluatedMesh(model, { ...n, mods }).catch(() => null);
    if (r) {
      // a result that depends on other objects is not kept
      if (!mods.some((m) => ["boolean", "scatter", "displace"].includes(m.type) || m.pivot || m.curve || m.offset?.node)) cache.set(n.mods, { src, mesh: r.mesh });
      return r.mesh;
    }
  }
  if (!cache.has(src)) cache.set(src, { mesh: baseMesh(model, n) });
  return cache.get(src).mesh;
}

export class Shapes {
  constructor(model) {
    this.model = model;
    this.meshes = new Map();
  }

  /** Loads the meshes of nodes that are new since the last call. */
  async load(model, ids) {
    this.model = model;
    for (const id of ids) {
      const n = model.nodes[id];
      const src = n?.type === "instance" ? model.nodes[n.of] : n;
      if (src && (src.type === "mesh" || src.type === "shape3d")) this.meshes.set(id, await meshOf(model, src));
    }
    return this;
  }

  /** World bounds [[min], [max]] of nodes with everything inside them, or null without geometry. */
  bounds(ids, model = this.model) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const id of subtree(model, ids)) {
      const mesh = this.meshes.get(id);
      if (!mesh?.positions.length || model.nodes[id].visible === false || model.nodes[id].render === false) continue;
      const m = worldMatrix(model, id);
      const p = mesh.positions;
      for (let i = 0; i < p.length; i += 3)
        for (let k = 0; k < 3; k++) {
          const v = m[k] * p[i] + m[4 + k] * p[i + 1] + m[8 + k] * p[i + 2] + m[12 + k];
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
        }
    }
    return Number.isFinite(lo[0]) ? [lo, hi] : null;
  }

  /** Some points of the shapes in the world, at most about `max` per object. */
  points(ids, model = this.model, max = 400) {
    const out = [];
    for (const id of subtree(model, ids)) {
      const p = this.meshes.get(id)?.positions;
      if (!p?.length || model.nodes[id].visible === false || model.nodes[id].render === false) continue;
      const m = worldMatrix(model, id);
      const step = Math.max(1, Math.floor(p.length / 3 / max));
      for (let i = 0; i < p.length; i += step * 3) out.push(transformPoint(m, [p[i], p[i + 1], p[i + 2]]));
    }
    return out;
  }

  surface(ids, model = this.model) {
    return new Surface(subtree(model, ids).filter((id) => model.nodes[id].visible !== false && this.meshes.get(id)?.positions.length).map((id) => ({ mesh: this.meshes.get(id), matrix: worldMatrix(model, id) })));
  }
}

export const shapesOf = (model, scene, ids) => new Shapes(model).load(model, ids || listed(model, scene).map((n) => n.id));

/** World triangles sorted into columns, to find what lies under a point. */
export class Surface {
  constructor(items) {
    const t = [];
    for (const { mesh, matrix } of items) {
      const pts = [];
      for (let i = 0; i < mesh.positions.length; i += 3) pts.push(transformPoint(matrix, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]));
      const flip = invert(matrix) && matrix[0] * (matrix[5] * matrix[10] - matrix[6] * matrix[9]) - matrix[4] * (matrix[1] * matrix[10] - matrix[2] * matrix[9]) + matrix[8] * (matrix[1] * matrix[6] - matrix[2] * matrix[5]) < 0;
      for (let f = 0; f < mesh.faceStart.length - 1; f++) {
        const s = mesh.faceStart[f];
        const n = mesh.faceStart[f + 1] - s;
        const tri = n === 3 ? [0, 1, 2] : triangulateFaceLocal(mesh, f);
        for (let k = 0; k < tri.length; k += 3) {
          const [a, b, c] = [0, 1, 2].map((q) => pts[mesh.corners[s + tri[k + q]]]);
          t.push(flip ? [a, c, b] : [a, b, c]);
        }
      }
    }
    this.lo = [Infinity, Infinity];
    this.hi = [-Infinity, -Infinity];
    for (const tri of t)
      for (const q of tri) {
        this.lo = [Math.min(this.lo[0], q[0]), Math.min(this.lo[1], q[2])];
        this.hi = [Math.max(this.hi[0], q[0]), Math.max(this.hi[1], q[2])];
      }
    this.n = Math.max(1, Math.min(96, Math.ceil(Math.sqrt(t.length / 2))));
    this.cells = new Map();
    const col = (v, k) => Math.max(0, Math.min(this.n - 1, Math.floor(((v - this.lo[k]) / (this.hi[k] - this.lo[k] || 1)) * this.n)));
    this.col = col;
    for (const tri of t) {
      const x = tri.map((q) => q[0]);
      const z = tri.map((q) => q[2]);
      for (let i = col(Math.min(...x), 0); i <= col(Math.max(...x), 0); i++)
        for (let j = col(Math.min(...z), 1); j <= col(Math.max(...z), 1); j++) {
          const key = j * this.n + i;
          if (!this.cells.has(key)) this.cells.set(key, []);
          this.cells.get(key).push(tri);
        }
    }
  }

  at(x, z, below = Infinity) {
    if (!(x >= this.lo[0] - 1e-9 && x <= this.hi[0] + 1e-9 && z >= this.lo[1] - 1e-9 && z <= this.hi[1] + 1e-9)) return null;
    let best = null;
    for (const [a, b, c] of this.cells.get(this.col(z, 1) * this.n + this.col(x, 0)) || []) {
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(d) < 1e-14) continue;
      const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
      const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
      if (u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7) continue;
      const y = u * a[1] + v * b[1] + (1 - u - v) * c[1];
      if (y <= below + 1e-6 && (!best || y > best.y)) best = { y, tri: [a, b, c] };
    }
    if (!best) return null;
    const [a, b, c] = best.tri;
    const e = [0, 1, 2].map((k) => b[k] - a[k]);
    const f = [0, 1, 2].map((k) => c[k] - a[k]);
    const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
    const l = Math.hypot(...n) || 1;
    return { y: best.y, normal: n.map((v) => v / l) };
  }
}

// ------------------------------------------------------------------------------------------------ outline

const GRID_KINDS = { light: (n) => `${n.light.kind} ${n.light.color} ${round(n.light.power)} ${n.light.unit}`, camera: (n) => (n.cam.kind === "ortho" ? `orthographic ${round(n.cam.size)} m` : `${round(n.cam.fov, 1)}° view`), instance: (n, m) => `copy of ${label(m.nodes[n.of] || { id: n.of })}` };

function line(model, shapes, n, inner) {
  const b = shapes.bounds([n.id]);
  const parts = [n.id, n.type === "mesh" ? n.prim?.kind || "mesh" : n.type, label(n), `at ${vec(n.xf?.p || [0, 0, 0])}`];
  if (n.xf?.r?.some((v) => Math.abs(v) > 1e-3)) parts.push(`rot ${vec(n.xf.r, 1)}`);
  if (n.xf?.s?.some((v) => Math.abs(v - 1) > 1e-3)) parts.push(`scale ${vec(n.xf.s)}`);
  if (b) parts.push(`size ${b[1].map((v, i) => round(v - b[0][i], 2)).join("×")}`, `y ${round(b[0][1], 2)}..${round(b[1][1], 2)}`);
  if (GRID_KINDS[n.type]) parts.push(GRID_KINDS[n.type](n, model));
  if (n.mats?.some(Boolean)) parts.push(`material ${[...new Set(n.mats.filter(Boolean))].map((id) => label(model.materials[id] || { id })).join(", ")}`);
  if (n.mods?.length) parts.push(`modifiers ${n.mods.map((m) => m.type).join(", ")}`);
  const keys = Object.keys(n.anim || {});
  if (keys.length) parts.push(`animated ${[...new Set(keys.map((k) => k.split(".").slice(0, 2).join(".")))].join(", ")}`);
  if (n.track?.target) parts.push(`looks at ${label(model.nodes[n.track.target] || { id: n.track.target })}`);
  if (n.track?.path) parts.push("on a path");
  if (n.visible === false) parts.push("hidden");
  if (inner) parts.push(`(${inner} inside)`);
  return parts.join(" ");
}

/** The scene as a short text for a model (docs/world-studio.md ▸ The assistant). */
export async function describe(w, { root, depth = 3, max = 150 } = {}) {
  const model = evaluateAt(w.model, w.time);
  const sc = model.scenes[w.scene];
  const shapes = await shapesOf(model, w.scene);
  const top = root ? [root] : roots(model, w.scene);
  const b = shapes.bounds(top);
  const L = [];
  let left = 0;
  // many equal things (a forest) are one line
  const visit = (ids, d) => {
    const seen = new Map();
    for (const id of ids) {
      const n = model.nodes[id];
      const kids = children(model, id);
      const key = n.type === "instance" && !kids.length ? n.of : null;
      if (key) seen.set(key, (seen.get(key) || 0) + 1);
      if (key && seen.get(key) > 3) continue;
      if (L.length >= max) {
        left++;
        continue;
      }
      const deep = d + 1 >= depth && kids.length;
      L.push(`${"  ".repeat(d)}${line(model, shapes, n, deep ? subtree(model, [id]).length - 1 : 0)}`);
      if (!deep) visit(kids, d + 1);
    }
    for (const [of, n] of seen) if (n > 3) L.push(`${"  ".repeat(d)}… ${n - 3} more copies of ${label(model.nodes[of] || { id: of })}`);
  };
  visit(top, 0);
  if (left) L.push(`… ${left} more objects; describe one group with objects, or raise max`);
  const env = model.envs[sc.env];
  const tl = model.timeline || { start: 0, end: 4, fps: 30 };
  const used = (id) => listed(model, w.scene).filter((n) => n.mats?.includes(id)).length;
  const mats = Object.values(model.materials);
  const head = [
    `Scene “${sc.name}” of “${w.doc.name}”: ${plural(listed(model, w.scene).length, "object")}. Meters, Y is up, −Z is forward, rotations in degrees.`,
    b ? `Bounds x ${round(b[0][0], 2)}..${round(b[1][0], 2)}, y ${round(b[0][1], 2)}..${round(b[1][1], 2)}, z ${round(b[0][2], 2)}..${round(b[1][2], 2)}.` : "No geometry yet.",
    `Environment: ${env ? `${env.type}${env.type === "color" ? ` ${env.color}` : ""}, intensity ${round(env.intensity ?? 1)}, background ${env.bg || "env"}` : "none"}. Camera: ${model.nodes[sc.camera] ? label(model.nodes[sc.camera]) : "none"}. Timeline ${tl.start}..${tl.end} s at ${tl.fps} fps${tl.loop === false ? "" : ", loops"}${w.time > tl.start ? `; values at ${round(w.time)} s` : ""}.`,
  ];
  if (w.selection?.length) head.push(`Selected: ${w.selection.map((id) => label(model.nodes[id] || { id })).join(", ")}.`);
  const tail = mats.length ? [`Materials: ${mats.slice(0, 40).map((m) => `${m.id} ${label(m)} (${used(m.id)}×)`).join(", ")}${mats.length > 40 ? ` and ${mats.length - 40} more` : ""}.`] : [];
  return { text: [...head, "Objects (id, type, name, position in its group, size and height range in the world):", ...L, ...tail].join("\n"), bounds: b?.map((p) => p.map((v) => round(v))) || null, objects: listed(model, w.scene).length };
}

export { isInside, topmost };

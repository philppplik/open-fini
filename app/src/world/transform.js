// Transform math of the World Studio tools: move, rotate and scale (modal G / R / S or gizmos), axis constraints,
// pivots, snapping, typed values, keeping world transforms on reparenting, and baking transforms or origins into mesh
// bodies (Object ▸ Apply Transform, Set Origin). Pure: no DOM, no three.js; tested in Node (tests/world/controller.test.js).
//
// A session (`beginTransform`) captures the selection's world matrices once; every pointer move computes a *delta*
// from the start (never from the previous frame, so nothing drifts) and `transformOps(session, delta)` returns ONE
// `batch` operation of `node.update` xf changes for engine/world/ops.js: previewed while dragging, committed as one
// undo step on release.
//
//   delta = { move: [dx, dy, dz] }                  world translation
//         | { rotate: { axis: [x, y, z], deg } }      world rotation around the pivot (or each origin)
//         | { scale: [fx, fy, fz], basis? }          factors along a basis (default: world axes)
//
// Snapping: increments (`SNAP_DEFAULTS`); move snaps the pivot to the grid through `snapPoint` (a function of a world
// point). The default is a uniform grid of `step` meters (`gridSnapper`); the angled-grid engine (engine/grid/,
// docs/concepts/world-studio.md §6.2) plugs in here by passing its own `snapPoint` (workspace ▸ setGridSnap).
import { worldMatrix, topmost, localMatrix } from "../engine/world/tree.js";
import { newId, ID_PREFIX } from "../engine/world/ids.js";
import { field } from "../engine/world/schema.js";
import { writeBody, meshEntrySync } from "../engine/world/mesh-body.js";
import { add, sub, scale, dot, norm, len, linear, applyLinear, invert, IDENTITY, multiply, quatFromMatrix, quatMul, quatAxisAngle, quatToEuler, decompose, eulerToQuat, transformPoint, composeMatrix } from "./math.js";
import { boundsOf, primMeshData, bodyMeshData, localBounds } from "./geometry.js";
import { project, worldPerPixel, ray } from "./camera.js";

export const SNAP_DEFAULTS = Object.freeze({ on: false, move: 0.25, rotate: 15, scale: 0.1, to: Object.freeze(["grid"]) });
/** What moves snap to: the grid or its increments, and elements of the meshes on screen (world/edit/snap.js). */
export const SNAP_TARGETS = Object.freeze(["grid", "vertex", "edge", "face"]);
export const PIVOTS = Object.freeze(["median", "individual", "active", "cursor", "bounds"]);
export const AXES = Object.freeze({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] });

export const snapValue = (v, step) => (step > 0 ? Math.round(v / step) * step : v);
/** A uniform grid of `step` meters on every axis. */
export const gridSnapper = (step) => (p) => p.map((v) => snapValue(v, step));

const parentMatrix = (model, n) => (n.parent ? worldMatrix(model, n.parent) : IDENTITY.slice());
const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
const isLocked = (model, id) => {
  for (let cur = model.nodes[id]; cur; cur = cur.parent ? model.nodes[cur.parent] : null) if (cur.locked) return true;
  return false;
};

/**
 * Starts a transform of the selection.
 * @param {object} model
 * @param {string[]} ids
 * @param {{ mode: "move"|"rotate"|"scale", pivot?: string, cursor?: number[], active?: string|null }} o
 */
export function beginTransform(model, ids, { mode = "move", pivot = "median", cursor = [0, 0, 0], active = null } = {}) {
  const items = [];
  for (const id of topmost(model, ids)) {
    const n = model.nodes[id];
    if (!n || isLocked(model, id)) continue;
    const W = worldMatrix(model, id);
    const P = parentMatrix(model, n);
    const xf = field(n, "xf");
    items.push({ id, xf: { p: (xf.p || [0, 0, 0]).slice(), r: (xf.r || [0, 0, 0]).slice(), s: (xf.s || [1, 1, 1]).slice(), ro: xf.ro || "XYZ", q: xf.q }, W, P, Pinv: invert(P) || IDENTITY.slice(), origin: [W[12], W[13], W[14]] });
  }
  const act = items.find((it) => it.id === active) || items[items.length - 1] || null;
  let center = [0, 0, 0];
  if (pivot === "active" && act) center = act.origin;
  else if (pivot === "cursor") center = cursor.slice();
  else if (pivot === "bounds") {
    const b = boundsOf(model, items.map((it) => it.id));
    center = b ? scale(add(b[0], b[1]), 0.5) : center;
  } else if (items.length) center = scale(items.reduce((s, it) => add(s, it.origin), [0, 0, 0]), 1 / items.length);
  return { mode, items, pivot: center, pivotMode: PIVOTS.includes(pivot) ? pivot : "median", active: act?.id || null };
}

/** Unit axes of a constraint space: the world axes, axes the session brings (mesh elements: "normal"), or the active item's own axes ("local"). */
export function axesOf(session, space = "global") {
  if (session.axes?.[space]) return session.axes[space];
  const it = session.items.find((x) => x.id === session.active);
  if (space !== "local" || !it) return [AXES.x, AXES.y, AXES.z];
  return linear(it.W).map(norm);
}

/** The new local transform of one item for a delta. */
export function itemXf(it, delta, session) {
  const c = session.pivotMode === "individual" ? it.origin : session.pivot;
  const base = { p: it.xf.p.slice(), r: it.xf.r.slice(), s: it.xf.s.slice(), ro: it.xf.ro };
  if (delta.move) {
    base.p = add(it.xf.p, applyLinear(it.Pinv, delta.move));
    if (it.xf.q) base.q = it.xf.q;
    return base;
  }
  if (delta.rotate) {
    const qr = quatAxisAngle(delta.rotate.axis, delta.rotate.deg);
    const qp = quatFromMatrix(it.P);
    const local = quatMul(quatMul(conj(qp), qr), qp);
    const q0 = it.xf.q || eulerToQuat(it.xf.r, it.xf.ro);
    base.r = quatToEuler(quatMul(local, q0), it.xf.ro);
    const pw = add(c, applyLinear(composeMatrix([0, 0, 0], qr, [1, 1, 1]), sub(it.origin, c)));
    base.p = transformPoint(it.Pinv, pw);
    return base;
  }
  if (delta.scale) {
    const B = delta.basis || [AXES.x, AXES.y, AXES.z];
    const f = delta.scale;
    const S = (v) => B.reduce((acc, b, i) => add(acc, scale(b, dot(b, v) * f[i])), [0, 0, 0]);
    const pw = add(c, S(sub(it.origin, c)));
    base.p = transformPoint(it.Pinv, pw);
    const axes = linear(it.W).map(norm);
    base.s = it.xf.s.map((s, i) => s * len(S(axes[i])));
    if (it.xf.q) base.q = it.xf.q;
    return base;
  }
  return base;
}

/** Drops floating-point dust (files keep six decimals too, serialize.js), so typed values stay readable. */
const round = (v) => Math.round(v * 1e6) / 1e6 + 0;
const tidy = (xf) => ({ ...xf, p: xf.p.map(round), r: xf.r.map(round), s: xf.s.map(round) });

/** One batch operation for the delta (null when the session is empty). */
export function transformOps(session, delta) {
  if (!session.items.length) return null;
  return { op: "batch", ops: session.items.map((it) => ({ op: "node.update", id: it.id, set: { xf: tidy(itemXf(it, delta, session)) } })) };
}

// ------------------------------------------------------------------------------------------- pointer → delta

/** Where on the line pivot + t · axis (unit) the ray passes closest: t, or 0 when it looks along the line. */
function axisParam({ origin: o, dir: d }, pivot, axis) {
  const w0 = sub(pivot, o);
  const b = dot(axis, d);
  const den = 1 - b * b;
  return den > 1e-5 ? (b * dot(d, w0) - dot(axis, w0)) / den : 0;
}

/**
 * World translation for a pointer move from `from` to `to` (screen pixels). `axis` constrains to a line, `plane`
 * (an axis) removes that axis's component. `snap` ({ step, snapPoint? }) snaps the pivot.
 */
export function moveDelta(l, w, h, pivot, from, to, { axis = null, plane = null, snap = null } = {}) {
  const wpp = worldPerPixel(l, pivot, h);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let d;
  if (axis) {
    // the pointer slides along the axis's line on screen; the ray through it gives the exact place on the axis, so the
    // object stays under the pointer in perspective too
    const s0 = project(l, pivot, w, h);
    const s1 = project(l, add(pivot, scale(axis, wpp * 100)), w, h);
    const len2 = (s1.x - s0.x) ** 2 + (s1.y - s0.y) ** 2;
    const u = [s1.x - s0.x, s1.y - s0.y];
    const along = (p) => ((p.x - s0.x) * u[0] + (p.y - s0.y) * u[1]) / len2;
    const at = (k) => axisParam(ray(l, s0.x + u[0] * k, s0.y + u[1] * k, w, h), pivot, axis);
    // a drag that starts away from the pivot (G over empty space) counts from the pivot
    const k0 = Math.abs(along(from)) < 1.5 ? along(from) : 0;
    const m = len2 > 16 && Number.isFinite(len2) ? at(k0 + along(to) - along(from)) - at(k0) : 0;
    d = scale(axis, m);
  } else {
    d = add(scale(l.right, dx * wpp), scale(l.up, -dy * wpp));
    if (plane) {
      const s0 = project(l, pivot, w, h);
      const { origin: o, dir: v } = ray(l, s0.x + dx, s0.y + dy, w, h);
      const f = dot(v, plane);
      const s = Math.abs(f) > 0.05 ? dot(sub(pivot, o), plane) / f : -1;
      d = s > 0 ? sub(add(o, scale(v, s)), pivot) : d;
      d = sub(d, scale(plane, dot(d, plane)));
    }
  }
  if (snap?.step > 0) {
    if (axis) d = scale(axis, snapValue(dot(d, axis), snap.step));
    else {
      const target = (snap.snapPoint || gridSnapper(snap.step))(add(pivot, d));
      d = sub(target, pivot);
      if (plane) d = sub(d, scale(plane, dot(d, plane)));
    }
  }
  return { move: d };
}

/** Angle (degrees, counterclockwise on screen positive) swept around the pivot's screen position. */
export function screenAngle(ps, from, to) {
  const a0 = Math.atan2(from.y - ps.y, from.x - ps.x);
  const a1 = Math.atan2(to.y - ps.y, to.x - ps.x);
  let d = -(a1 - a0) * (180 / Math.PI);
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

/** Rotation for an accumulated screen angle: around the view axis, or around `axis` (sign follows the view). */
export function rotateDelta(l, deg, { axis = null, snap = null } = {}) {
  const a = axis || l.back;
  const sign = axis && dot(axis, l.back) < 0 ? -1 : 1;
  const v = snap?.step > 0 ? snapValue(deg * sign, snap.step) : deg * sign;
  return { rotate: { axis: a, deg: v } };
}

/** Scale factors from the distance of the pointer to the pivot's screen position. */
export function scaleDelta(ps, from, to, { axis = null, plane = null, basis = null, snap = null } = {}) {
  const d0 = Math.max(1, Math.hypot(from.x - ps.x, from.y - ps.y));
  let k = Math.hypot(to.x - ps.x, to.y - ps.y) / d0;
  if (snap?.step > 0) k = snapValue(k, snap.step);
  return { scale: constrainedFactors(k, axis, plane, basis), basis: basis || undefined };
}

/** [fx, fy, fz] for a factor `k` on one axis (index of the basis), on all but one (`plane`), or uniform. */
export function constrainedFactors(k, axis = null, plane = null, basis = null) {
  const B = basis || [AXES.x, AXES.y, AXES.z];
  const idx = (v) => (v ? B.findIndex((b) => Math.abs(dot(b, v)) > 0.999) : -1);
  const ai = idx(axis);
  const pi = idx(plane);
  return [0, 1, 2].map((i) => (ai >= 0 ? (i === ai ? k : 1) : pi >= 0 ? (i === pi ? 1 : k) : k));
}

// ------------------------------------------------------------------------------------------- constraints and typing

/**
 * The next constraint after pressing X, Y or Z (Shift: the plane without that axis): global, then local (or `own`),
 * then none. `cur.start` marks a constraint the tool began with (extrude: along the normal).
 * @param {{ axis: string, space: string, plane: boolean } | null} cur
 */
export function nextConstraint(cur, key, shift = false, own = "local") {
  const axis = String(key).toLowerCase();
  if (!AXES[axis]) return cur;
  if (!cur || cur.axis !== axis || cur.plane !== shift || cur.start) return { axis, space: "global", plane: shift };
  if (cur.space === "global") return { axis, space: own, plane: shift };
  return null;
}

/** The constraint's world vector ({ axis, plane } for the delta helpers). */
export function constraintVectors(session, c) {
  if (!c) return { axis: null, plane: null, basis: null };
  const axes = axesOf(session, c.space);
  const v = axes["xyz".indexOf(c.axis)];
  return { axis: c.plane ? null : v, plane: c.plane ? v : null, basis: axes };
}

/** A typed number ("2", "-1.5", "45", "", "-"): the value or null. */
export function parseTyped(text) {
  const s = String(text ?? "").trim();
  if (!s || s === "-" || s === "." || s === "-.") return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/** The delta for a typed value: meters along the axis (X without one), degrees, or a factor. */
export function typedDelta(session, mode, value, c, l) {
  const { axis, plane, basis } = constraintVectors(session, c);
  if (mode === "move") return { move: plane ? sub(scale([1, 1, 1], value), scale(plane, dot(scale([1, 1, 1], value), plane))) : scale(axis || AXES.x, value) };
  if (mode === "rotate") return { rotate: { axis: axis || plane || (l ? l.back : AXES.z), deg: value } };
  return { scale: constrainedFactors(value, axis, plane, basis), basis: basis || undefined };
}

// ------------------------------------------------------------------------------------------- reparenting

/** The local transform that keeps a node's world transform under a new parent (null = scene root). */
export function keepWorldXf(model, id, parentId) {
  const n = model.nodes[id];
  const W = worldMatrix(model, id);
  const P = parentId ? worldMatrix(model, parentId) : IDENTITY.slice();
  const L = multiply(invert(P) || IDENTITY.slice(), W);
  const ro = field(n, "xf").ro || "XYZ";
  const d = decompose(L, ro);
  return { p: d.p, r: d.r, s: d.s, ro };
}

/** Ops that move `ids` under `parentId` (null = scene root) keeping their world transforms. */
export function reparentOps(model, ids, parentId, scene) {
  const ops = [{ op: "node.move", ids, parent: parentId, ...(parentId ? {} : { scene }) }];
  for (const id of ids) ops.push({ op: "node.update", id, set: { xf: keepWorldXf(model, id, parentId) } });
  return { op: "batch", ops };
}

// ------------------------------------------------------------------------------------------- baking

/** MeshData of a mesh node (its body, or its primitive generated). */
function meshDataOf(model, n) {
  if (typeof n.mesh === "string") return bodyMeshData(model.meshes?.[n.mesh]);
  return n.prim ? primMeshData(n.prim) : null;
}

/** MeshData with positions (and custom normals) transformed by `m`; null for a mirroring matrix. */
export function transformMeshData(data, m) {
  const cols = linear(m);
  const det = dot(cols[0], [cols[1][1] * cols[2][2] - cols[1][2] * cols[2][1], cols[1][2] * cols[2][0] - cols[1][0] * cols[2][2], cols[1][0] * cols[2][1] - cols[1][1] * cols[2][0]]);
  if (!(det > 1e-12)) return null;
  const positions = new Float32Array(data.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const q = transformPoint(m, [data.positions[i], data.positions[i + 1], data.positions[i + 2]]);
    positions[i] = q[0];
    positions[i + 1] = q[1];
    positions[i + 2] = q[2];
  }
  let normals = data.normals;
  if (normals) {
    const inv = invert(m);
    const nt = inv ? [inv[0], inv[4], inv[8], 0, inv[1], inv[5], inv[9], 0, inv[2], inv[6], inv[10], 0, 0, 0, 0, 1] : IDENTITY;
    normals = new Float32Array(normals.length);
    for (let i = 0; i < normals.length; i += 3) {
      const v = norm(applyLinear(nt, [data.normals[i], data.normals[i + 1], data.normals[i + 2]]));
      normals[i] = v[0];
      normals[i + 1] = v[1];
      normals[i + 2] = v[2];
    }
  }
  return { ...data, positions, normals };
}

/** True when a mesh entry is referenced by no node other than `except`. */
const unusedAfter = (model, meshId, except) => !Object.values(model.nodes).some((n) => n.mesh === meshId && !except.has(n.id));

function bakeNode(model, id, makeMatrix, taken, out, changed) {
  const n = model.nodes[id];
  if (!n || n.type !== "mesh") return "type";
  const data = meshDataOf(model, n);
  if (!data) return "empty";
  const xf = field(n, "xf");
  const r = makeMatrix(n, xf, data);
  if (!r) return "none";
  const baked = transformMeshData(data, r.mesh);
  if (!baked) return "mirror";
  const meshId = newId(ID_PREFIX.mesh, taken);
  taken.add(meshId);
  const { id: _id, ...entry } = meshEntrySync(writeBody(baked), { name: n.name || "Mesh" });
  out.push({ op: "mesh.create", id: meshId, fields: entry });
  out.push({ op: "node.update", id, set: { mesh: meshId, xf: r.xf }, unset: ["prim"] });
  if (typeof n.mesh === "string") changed.push(n.mesh);
  return null;
}

function bakeBatch(model, ids, makeMatrix) {
  const taken = new Set([...Object.keys(model.nodes), ...Object.keys(model.meshes || {}), ...Object.keys(model.materials || {})]);
  const ops = [];
  const old = [];
  const skipped = [];
  const targets = ids.filter((id) => model.nodes[id]);
  for (const id of targets) {
    const why = bakeNode(model, id, makeMatrix, taken, ops, old);
    if (why) skipped.push({ id, why });
  }
  const set = new Set(targets);
  for (const m of [...new Set(old)]) if (unusedAfter(model, m, set)) ops.push({ op: "mesh.delete", ids: [m] });
  return { op: ops.length ? { op: "batch", ops } : null, skipped };
}

/**
 * Object ▸ Apply Transform: bakes location, rotation and/or scale of mesh nodes into new mesh bodies (primitives
 * become meshes). Nodes with children, other node types and mirrored scales are skipped (listed in `skipped`).
 * @param {{ location?: boolean, rotation?: boolean, scale?: boolean }} what
 */
export function applyTransformOps(model, ids, what = { location: true, rotation: true, scale: true }) {
  const kids = new Set(Object.values(model.nodes).map((n) => n.parent).filter(Boolean));
  const res = bakeBatch(
    model,
    ids.filter((id) => !kids.has(id)),
    (n, xf) => {
      const p = what.location ? [0, 0, 0] : xf.p || [0, 0, 0];
      const r = what.rotation ? [0, 0, 0] : xf.r || [0, 0, 0];
      const s = what.scale ? [1, 1, 1] : xf.s || [1, 1, 1];
      const before = localMatrix(xf);
      const after = localMatrix({ p, r, s, ro: xf.ro });
      const inv = invert(after);
      return inv ? { mesh: multiply(inv, before), xf: { p, r, s, ro: xf.ro || "XYZ" } } : null;
    },
  );
  for (const id of ids) if (kids.has(id)) res.skipped.push({ id, why: "children" });
  return res;
}

/**
 * Object ▸ Set Origin: moves the origin of mesh nodes to the center of their geometry ("geometry"), the bottom center
 * ("bottom") or the 3D cursor ("cursor") without moving the geometry in the world.
 */
export function originOps(model, ids, to = "geometry", cursor = [0, 0, 0]) {
  return bakeBatch(model, ids, (n, xf, data) => {
    const b = localBounds(model, n.id) || [[0, 0, 0], [0, 0, 0]];
    let local;
    if (to === "cursor") {
      const inv = invert(worldMatrix(model, n.id));
      local = inv ? transformPoint(inv, cursor) : [0, 0, 0];
    } else {
      const c = scale(add(b[0], b[1]), 0.5);
      local = to === "bottom" ? [c[0], b[0][1], c[2]] : c;
    }
    if (len(local) < 1e-9) return null;
    const L = localMatrix(xf);
    const p = transformPoint(L, local);
    return { mesh: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -local[0], -local[1], -local[2], 1], xf: { p, r: (xf.r || [0, 0, 0]).slice(), s: (xf.s || [1, 1, 1]).slice(), ro: xf.ro || "XYZ" } };
  });
}


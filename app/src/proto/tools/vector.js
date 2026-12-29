// Vector operations of the Proto Studio (docs/proto-studio.md ▸ Vectors): each builds ONE operation of
// engine/proto/ops.js (a batch when it changes several layers) for the canvas tools, the commands, the Design panel,
// Vibe and MCP. Pure: no DOM; tests call them with plain models (tests/proto/vector-ops.test.js).
//
//   EDITABLE / canEdit(node)                       layers the vector edit mode can open (converted on entry)
//   editNet(model, id) → net | null                the layer's outline as a vector network (its own coordinates)
//   toVectorOp(model, id) → op | null              turns a rectangle, ellipse, line or shape into a network vector
//                                                  (same id, place, paint and interactions)
//   netUpdate(model, id, net) → op                 stores an edited network (derive.js fits the box and the path data)
//   createVector(parent, page, net, origin, fields?, index?) → op   a new network vector; `net` in world units,
//                                                  `origin` the parent's world position
//   booleanOp(model, ids, bool) → op | null        wraps sibling shapes in a live boolean group
//   flattenOp(model, ids) → op | null              one vector from the outlines of the layers (booleans resolved)
//   outlineStrokeOp(model, ids) → op | null        strokes become filled vectors (Outline stroke)
//   pathFnOp(model, ids, fn, args) → Promise<op | null>   a path function (engine/vector/pathops.js: offset, simplify,
//                                                  smooth, reverse, pixel) on every layer, which become vectors
//   shapeFields(kind, extra?) → fields             the fields of a new shape vector (engine/vector/shapes.js)
import { t } from "../../i18n/index.js";
import { field, BOOL_OPS, BOOL_OPERANDS } from "../../engine/proto/schema.js";
import { indexOf, roots as rootIds } from "../../engine/proto/tree.js";
import { localOutline, outlineOf } from "../../engine/proto/derive.js";
import { netFromPath, netToPath, netBBox, translateNet, isNet } from "../../engine/vector/network.js";
import { svgDToPath, transformPath, linePath } from "../../engine/vector/path.js";
import { booleanPaths, expandStroke } from "../../engine/vector/boolean.js";
import { normShape, isOpenShape } from "../../engine/vector/shapes.js";

export const EDITABLE = Object.freeze(["vector", "rect", "ellipse", "line"]);
export const canEdit = (n) => !!n && EDITABLE.includes(n.type) && !n.locked;

/** Layer types with an outline. */
export const OUTLINED = Object.freeze([...BOOL_OPERANDS, "line"]);

const r2 = (v) => Math.round(v * 100) / 100 || 0;
const fixed = (n, axis) => (field(n, axis)?.mode === "fixed" ? field(n, axis).value : 0);

/** A line layer's segment in its own coordinates (from its start to its end, before rotation). */
const lineLocal = (n) => linePath(0, 0, fixed(n, "w"), 0);

/** The layer's outline as a network in its own box coordinates (null for layers without an outline). */
export function editNet(model, id) {
  const n = model.nodes[id];
  if (!n) return null;
  if (n.type === "vector" && isNet(n.net) && !n.shape) return n.net;
  if (n.type === "line") return netFromPath(lineLocal(n));
  if (n.type === "vector" && !n.shape && typeof n.d === "string") return netFromPath(svgDToPath(n.d));
  const p = localOutline(model, n);
  return p ? netFromPath(p) : null;
}

/** Converts a layer into a network vector in place: one operation (null when it already is one). */
export function toVectorOp(model, id) {
  const n = model.nodes[id];
  if (!canEdit(n)) return null;
  if (n.type === "vector" && isNet(n.net) && !n.shape) return null;
  const net = editNet(model, id);
  if (!net) return null;
  if (n.type === "vector") return { op: "node.update", id, set: { net }, unset: n.shape ? ["shape"] : [] };
  const next = { ...n, type: "vector", net, d: "", rule: "nonzero" };
  delete next.radius;
  delete next.layout;
  if (n.type === "line") {
    next.fills = [];
    next.h = { ...field(n, "h"), mode: "fixed", value: 0 };
  }
  if (["Rectangle", "Ellipse", "Line"].flatMap((x) => [x, t(x)]).includes(String(next.name || "").replace(/ \d+$/, ""))) next.name = t("Vector");
  return { op: "batch", ops: [{ op: "node.delete", ids: [id] }, { op: "node.insert", nodes: [next] }] };
}

/** Stores an edited network; derive.js recomputes the box and the path data. */
export const netUpdate = (model, id, net) => ({ op: "node.update", id, set: { net } });

/** A new network vector from a network in world units. */
export function createVector(parent, page, net, origin = { x: 0, y: 0 }, fields = {}, index) {
  const b = netBBox(net) || { x: 0, y: 0, w: 0, h: 0 };
  const local = translateNet(net, -b.x, -b.y);
  const op = {
    op: "node.create",
    type: "vector",
    page,
    parent,
    fields: { name: "Vector", x: r2(b.x - origin.x), y: r2(b.y - origin.y), w: { mode: "fixed", value: r2(b.w) }, h: { mode: "fixed", value: r2(b.h) }, net: local, fills: [], strokes: [{ color: "#18181b", w: 1, align: "center" }], ...fields },
  };
  if (index !== undefined) op.index = index;
  return op;
}

/** Sibling ids in paint order (bottom → top). */
export function siblingsInOrder(model, ids) {
  const list = rootIds(model, ids).filter((id) => model.nodes[id]);
  if (!list.length) return null;
  const n0 = model.nodes[list[0]];
  if (list.some((id) => model.nodes[id].parent !== n0.parent || model.nodes[id].page !== n0.page)) return null;
  const sibs = indexOf(model).get(n0.parent ?? `#${n0.page}`);
  return list.sort((a, b) => sibs.indexOf(a) - sibs.indexOf(b));
}

/** Wraps sibling shapes in a live boolean group painted like the bottom-most one. */
export function booleanOp(model, ids, bool = "union") {
  if (!BOOL_OPS.includes(bool)) return null;
  const list = siblingsInOrder(model, ids);
  if (!list) return null;
  // one boolean group selected: change its operation
  if (list.length === 1 && model.nodes[list[0]].type === "boolean") return model.nodes[list[0]].bool === bool ? null : { op: "node.update", id: list[0], set: { bool } };
  if (list.length < 2 || list.some((id) => !BOOL_OPERANDS.includes(model.nodes[id].type))) return null;
  const bottom = model.nodes[list[0]];
  const fills = field(bottom, "fills");
  const strokes = field(bottom, "strokes");
  const fields = { bool, name: { union: "Union", subtract: "Subtract", intersect: "Intersect", exclude: "Exclude" }[bool], fills: fills.length ? fills : [{ type: "solid", color: "#d4d4d8" }] };
  if (strokes.length) fields.strokes = strokes;
  return { op: "node.wrap", ids: list, type: "boolean", fields };
}

/** An outline in parent coordinates for flattening (lines too; booleans by their result). */
export function flatOutline(model, n) {
  if (n.type === "line") {
    const rot = ((field(n, "rot") || 0) * Math.PI) / 180;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const w = fixed(n, "w");
    // a line rotates about the center of its box (w × 0)
    const cx = w / 2;
    return transformPath(lineLocal(n), [c, s, -s, c, field(n, "x") + cx - c * cx, field(n, "y") - s * cx]);
  }
  return outlineOf(model, n);
}

/** License records (assets/credits.js) of the layers a new one is made from. */
function creditsOf(nodes) {
  const all = new Map(nodes.flatMap((n) => (Array.isArray(n.credits) ? n.credits : [])).map((c) => [JSON.stringify(c), c]));
  return all.size ? { credits: [...all.values()].slice(0, 32) } : {};
}

/** Replaces the layers with one vector made of their outlines (the bottom-most layer's paint). */
export function flattenOp(model, ids) {
  const list = siblingsInOrder(model, ids);
  if (!list) return null;
  const nodes = list.map((id) => model.nodes[id]).filter((n) => OUTLINED.includes(n.type));
  if (!nodes.length) return null;
  if (nodes.length === 1 && nodes[0].type === "vector" && isNet(nodes[0].net) && !nodes[0].shape) return null;
  const subpaths = [];
  for (const n of nodes) {
    const p = flatOutline(model, n);
    if (p) subpaths.push(...p.subpaths);
  }
  if (!subpaths.length) return null;
  const bottom = nodes[0];
  const top = nodes[nodes.length - 1];
  const net = netFromPath({ subpaths });
  const b = netBBox(net) || { x: 0, y: 0, w: 0, h: 0 };
  const open = nodes.every((n) => n.type === "line" || (n.type === "vector" && isOpenShape(n.shape)));
  const fields = {
    name: nodes.length === 1 && !/^(Rectangle|Ellipse|Line|Vector|Union|Subtract|Intersect|Exclude|Boolean)( \d+)?$/.test(bottom.name || "") ? bottom.name : "Vector",
    x: r2(b.x),
    y: r2(b.y),
    w: { mode: "fixed", value: r2(b.w) },
    h: { mode: "fixed", value: r2(b.h) },
    net: translateNet(net, -b.x, -b.y),
    fills: open ? [] : field(bottom, "fills"),
    rule: bottom.rule === "evenodd" ? "evenodd" : "nonzero",
  };
  const strokes = field(bottom, "strokes");
  if (strokes.length) fields.strokes = strokes;
  for (const k of ["opacity", "blend", "effects", "proto", "a11y"]) if (bottom[k] !== undefined) fields[k] = bottom[k];
  Object.assign(fields, creditsOf(nodes));
  return { op: "batch", ops: [{ op: "node.create", type: "vector", parent: bottom.parent, page: bottom.page, after: top.id, fields }, { op: "node.delete", ids: list.filter((id) => nodes.some((n) => n.id === id)) }] };
}

/** Outline stroke: each layer's first visible stroke becomes a filled vector above it; the layer keeps its fill. */
export function outlineStrokeOp(model, ids) {
  const list = siblingsInOrder(model, ids) || [];
  const ops = [];
  for (const id of list) {
    const n = model.nodes[id];
    const s = field(n, "strokes").find((x) => x && x.visible !== false && x.w > 0 && typeof x.color === "string");
    if (!s || !OUTLINED.includes(n.type)) continue;
    const shape = flatOutline(model, n);
    if (!shape) continue;
    const align = n.type === "line" || n.type === "vector" || n.type === "boolean" ? "center" : s.align || "inside";
    const closed = shape.subpaths.some((p) => p.closed);
    const spec = { width: align === "center" || !closed ? s.w : s.w * 2, cap: s.cap || "butt", join: s.join || "miter", dash: Array.isArray(s.dash) ? s.dash : undefined };
    let out = expandStroke(shape, spec);
    if (align !== "center" && closed) out = booleanPaths(align === "inside" ? "intersect" : "subtract", [{ path: out }, { path: shape, rule: n.rule || "nonzero" }])[0] || { subpaths: [] };
    if (!out.subpaths.length) continue;
    const net = netFromPath(out);
    const b = netBBox(net) || { x: 0, y: 0, w: 0, h: 0 };
    const fields = { name: t("{name} stroke", { name: n.name || t("Layer") }), x: r2(b.x), y: r2(b.y), w: { mode: "fixed", value: r2(b.w) }, h: { mode: "fixed", value: r2(b.h) }, net: translateNet(net, -b.x, -b.y), fills: [{ type: "solid", color: s.color }], strokes: [], ...creditsOf([n]) };
    ops.push({ op: "node.create", type: "vector", parent: n.parent, page: n.page, after: id, fields });
    const fills = field(n, "fills");
    if (!fills.length || n.type === "line") ops.push({ op: "node.delete", ids: [id] });
    else ops.push({ op: "node.update", id, set: { strokes: field(n, "strokes").filter((x) => x !== s) } });
  }
  if (!ops.length) return null;
  return ops.length === 1 ? ops[0] : { op: "batch", ops };
}

/** Runs a path function on the outline of every layer (null when nothing changes or a path vanishes). */
export async function pathFnOp(model, ids, fn, args = {}) {
  const F = await import("../../engine/vector/pathops.js");
  const ops = [];
  for (const id of ids) {
    const n = model.nodes[id];
    if (!n || n.locked || !OUTLINED.includes(n.type)) continue;
    // a boolean group is flattened first (its result is the path)
    const net = editNet(model, id);
    if (!net) continue;
    let path = netToPath(net);
    if (fn === "offset") path = F.offsetPath(path, args.distance, { rule: n.rule, join: args.join });
    else if (fn === "simplify") path = F.simplifyPath(path, args.tolerance);
    else if (fn === "smooth") path = F.smoothPath(path);
    else if (fn === "reverse") path = F.reversePath(path);
    else if (fn === "pixel") {
      const x = numOf(field(n, "x"));
      const y = numOf(field(n, "y"));
      path = F.pixelAlign(path, x - Math.floor(x), y - Math.floor(y));
    } else throw new Error(`Unknown path function “${fn}”.`);
    if (!path.subpaths.length) continue;
    const next = netFromPath(path);
    if (n.type === "boolean") {
      const op = flattenOp(model, [id]);
      if (op) ops.push({ ...op.ops[0], fields: { ...op.ops[0].fields, name: n.name, x: field(n, "x"), y: field(n, "y"), w: field(n, "w"), h: field(n, "h"), rot: field(n, "rot"), net: next } }, op.ops[1]);
    } else ops.push(toVectorOp(model, id), netUpdate(model, id, next));
  }
  const list = ops.filter(Boolean);
  return list.length ? { op: "batch", ops: list } : null;
}
const numOf = (v) => (typeof v === "number" ? v : 0);

/** Fields of a new shape vector of `kind` (parameters at their defaults, merged with `extra`). */
export function shapeFields(kind, extra = {}) {
  const shape = normShape({ kind, ...extra });
  if (!shape) return null;
  const open = isOpenShape(shape);
  return { shape, d: "", fills: open ? [] : [{ type: "solid", color: "#d4d4d8" }], strokes: open ? [{ color: "#18181b", w: 2, align: "center", cap: "round" }] : [] };
}

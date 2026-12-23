// Placing an asset in a Proto design (place.js): a frame of the icon's size with vector layers that scale with it, in
// the color of the text beside it (a value or a variable), as operations of one undo step.
//
//   prepareProto(app, o) → { color, place(asset, item, bind) }     reads place and color before the asset loads
//   textColor(model, selected, parent, index) → "#rrggbb" | { $var }
//   protoIconOps(model, asset, o) → { ops, id }                     pure
import { t } from "../i18n/index.js";
import { importInto, applyImport } from "../engine/proto/import/index.js";
import { indexOf } from "../engine/proto/tree.js";
import { placement } from "../proto/tools/draw.js";
import { AssetError } from "./svg.js";
import { MARK, freeSpot } from "./place.js";

const HEX = /^#[0-9a-f]{6}/i;
const INK = "#18181b";
const CONTAINERS = new Set(["frame", "component", "slot"]);

/** Where it goes and which color applies there, read before the asset loads. */
export function prepareProto(app, o) {
  const ws = app.protoUI;
  const target = o.target || { model: () => ws.model(), page: ws.page, selection: ws.selection, run: (op, label) => ws.apply(op, label) };
  const m = target.model();
  const size = o.size || 24;
  const sel = target.selection.length === 1 ? m.nodes[target.selection[0]] : null;
  let where;
  if (o.parent) {
    const p = m.nodes[o.parent];
    if (!p || !CONTAINERS.has(p.type)) throw new AssetError(t("There is no frame “{id}” to place the icon in.", { id: String(o.parent).slice(0, 64) }), "parent");
    where = { parent: p.id, at: o.at || middle(p, size), flow: isFlow(p) };
  } else if (o.at && ws) where = placement(ws, o.at);
  else if (o.at) where = { parent: null, at: o.at, flow: false };
  else if (sel && CONTAINERS.has(sel.type)) where = { parent: sel.id, at: middle(sel, size), flow: isFlow(sel) };
  else if (sel?.parent != null && CONTAINERS.has(m.nodes[sel.parent]?.type) && isFlow(m.nodes[sel.parent])) where = { parent: sel.parent, at: { x: 0, y: 0 }, flow: true, index: indexOf(m).get(sel.parent).indexOf(sel.id) + 1 };
  else {
    const c = ws ? ws.toWorld(ws.view.size.w / 2, ws.view.size.h / 2) : { x: 0, y: 0 };
    where = { parent: null, at: c, flow: false };
  }
  if (!o.at && !where.flow) {
    const near = Object.values(m.nodes).filter((n) => n.parent === where.parent && n.page === target.page && n.w?.mode === "fixed" && n.h?.mode === "fixed" && typeof n.w.value === "number" && typeof n.h.value === "number");
    where.at = freeSpot(where.at, size, near.map((n) => ({ x: n.x || 0, y: n.y || 0, w: n.w.value, h: n.h.value })));
  }
  return {
    color: textColor(m, sel, where.parent, indexOf(m)),
    place(asset, item, bind) {
      const { ops, id } = protoIconOps(target.model(), asset, { ...where, page: target.page, size, bind, name: item.name, credit: item.credit });
      const done = target.run(ops.length === 1 ? ops[0] : { op: "batch", ops }, o.label || t("Place {name}", { name: item.name }));
      if (done) ws?.select([id]);
      return { ids: done ? [id] : [], size };
    },
  };
}

const isFlow = (n) => n.layout?.type === "flex" || n.layout?.type === "grid";
const middle = (n, size) => ({ x: n.w?.mode === "fixed" && typeof n.w.value === "number" ? n.w.value / 2 : size / 2, y: n.h?.mode === "fixed" && typeof n.h.value === "number" ? n.h.value / 2 : size / 2 });

/** The color of the selected text, else of the first text next to the icon: a value or a variable binding. */
export function textColor(model, sel, parent, ix) {
  const colorOf = (n) => (n?.type === "text" ? n.text?.style?.color : undefined);
  const near = parent != null ? ix.get(parent).map((id) => colorOf(model.nodes[id])).find(Boolean) : undefined;
  const c = colorOf(sel) ?? near ?? INK;
  return typeof c === "string" ? (HEX.test(c) ? c : INK) : typeof c?.$var === "string" ? { $var: c.$var } : INK;
}

export function protoIconOps(model, asset, { page, parent = null, at, flow = false, index, size, bind = null, name, credit, random }) {
  const k = size / Math.max(asset.width, asset.height);
  // cleanSvg wrote this text, so its two size attributes are where they are expected
  const svg = asset.svg.replace(/ width="[^"]*" height="[^"]*"/, ` width="${asset.width * k}" height="${asset.height * k}"`);
  const res = importInto(model, { name, text: svg, from: "svg", random });
  const [id] = res.roots;
  const paint = (p) => (bind && p.color?.slice(0, 7).toLowerCase() === MARK ? { ...p, color: bind } : p);
  const layer = (spec) => {
    const f = { ...spec.fields, credits: [{ ...credit }], ...(spec.children ? {} : { cx: "scale", cy: "scale" }) };
    if (f.fills) f.fills = f.fills.map(paint);
    if (f.strokes) f.strokes = f.strokes.map(paint);
    return { ...spec, fields: f, ...(spec.children ? { children: spec.children.map(layer) } : {}) };
  };
  res.ops = res.ops.map((op) => {
    if (op.op !== "node.create" || op.id !== id) return op;
    return { ...op, fields: { ...op.fields, name, clip: false }, children: (op.children || []).map(layer) };
  });
  const ops = applyImport(res, { page, parent, flow, at: flow ? null : [Math.round(at.x - (asset.width * k) / 2), Math.round(at.y - (asset.height * k) / 2)] });
  if (index !== undefined) for (const op of ops) if (op.id === id) op.index = index;
  return { ops, id };
}

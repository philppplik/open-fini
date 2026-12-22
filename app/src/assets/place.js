// Placing an asset in a document (docs/assets.md): editable shapes in the color of the context, at a sensible size, as
// one undo step. Canvas documents (Vector, Pixel, Layout) get path nodes, Proto designs a frame with vector layers.
// The SVG went through cleanSvg (svg.js) before it gets here, then through the app's normal SVG importers.
//
//   placeAsset(app, item, { at?, size?, color?, parent?, label?, signal? }) → { ids, notes, size }
//       at      canvas: a page point; Proto: a world point (the asset is centered on it). Default: the middle of the view
//       parent  Proto only: a container layer
//   canPlace(app) → boolean
//   dropPoint(app, e) → at | null          the document point under a drag event (null: not over a canvas)
//   bakeIcon(root, s) → nodes              pure: a Vector import scaled into its geometry (unit tests)
//   protoIconOps(I, model, svg, o) → { ops, id }     pure: the operations of a placed icon in a Proto design
import { t } from "../i18n/index.js";
import { transformPath } from "../engine/vector/path.js";
import { mul, invert, translate, scale, ident, det } from "../core/math.js";
import { assetSources } from "./sources.js";
import { AssetError } from "./svg.js";

const CANVAS = new Set(["vector", "pixel", "layout"]);
const HEX = /^#[0-9a-f]{6}/i;
const INK = "#18181b";
/** Stands for "the color of the text here" between the importer and a color variable; no icon set uses it. */
const MARK = "#fe01fd";

export function canPlace(app) {
  if (app.studio === "proto") return !!app.protoUI && !app.protoUI.readOnly;
  return CANVAS.has(app.studio) && !!app.doc?.pages?.length && !app.doc.office && !!app.page;
}

export async function placeAsset(app, item, o = {}) {
  const doc = app.doc;
  const studio = app.studio;
  if (!canPlace(app) && !(studio === "proto" && o.target)) throw new AssetError(app.protoUI?.readOnly ? t("This design is read-only.") : t("Open a document in the Vector, Layout or Proto studio first."), "no-document");
  if (item.local) return { ids: (await item.place(o.at || null)) || [], notes: [], size: null };
  const sources = assetSources(app);
  const proto = studio === "proto" ? await prepareProto(app, o) : null;
  const color = o.color || (proto ? proto.color : canvasColor(app));
  const bound = typeof color !== "string";
  const asset = await sources.asset(item, { color: bound ? MARK : color.slice(0, 7), signal: o.signal });
  // the answer of a server can arrive after the person went on to another document
  if (app.doc !== doc || app.studio !== studio) throw new AssetError(t("The document changed before the asset arrived. Place it again."), "moved");
  const res = proto ? proto.place(asset, item, bound ? color : null) : await placeOnCanvas(app, asset, item, o);
  return { ...res, notes: asset.notes };
}

// ------------------------------------------------------------------------------------------------ canvas documents

/** The color of a selected text, else the current fill. */
function canvasColor(app) {
  const n = app.selection.length === 1 ? app.selection[0] : null;
  const paint = n?.type === "text" ? n.fill : app.style?.fill;
  return paint?.type === "solid" && HEX.test(paint.color) ? paint.color : "#000000";
}

/** About a twentieth of the page, at least 24 px: visible on a poster, not huge on a screen design. */
export const defaultSize = (page) => Math.max(24, Math.round((Math.min(page.w, page.h) * 0.05) / 8) * 8);

async function placeOnCanvas(app, asset, item, o) {
  const [{ importSVG }, { createNode, worldMatrix }, { addNodes }, { pageBounds }] = await Promise.all([import("../engine/vector/svg-import.js"), import("../core/nodes.js"), import("../core/ops.js"), import("../core/transform.js")]);
  const { page } = app;
  const size = o.size || defaultSize(page);
  const s = size / Math.max(asset.width, asset.height);
  const nodes = bakeIcon(importSVG(asset.svg).root, s);
  for (const n of nodes) n.credits = [{ ...item.credit }];
  let at = o.at;
  if (!at) {
    const r = app.view.visibleRect();
    const mid = (a, len, from, max) => Math.min(max, Math.max(0, a + len / 2 - from));
    at = freeSpot({ x: mid(r.x, r.w, page.x, page.w), y: mid(r.y, r.h, page.y, page.h) }, size, app.context.children.map((n) => {
      try {
        return pageBounds(n);
      } catch {
        return null;
      }
    }), page.w);
  }
  // page space → the group that is being edited
  const M = mul(invert(worldMatrix(app.context)) || ident(), translate(at.x - (asset.width * s) / 2, at.y - (asset.height * s) / 2));
  const node = nodes.length === 1 ? nodes[0] : createNode("group", { children: nodes });
  node.name = item.name;
  node.m = mul(M, node.m);
  addNodes(app, node, { label: o.label || t("Place {name}", { name: item.name }) });
  return { ids: [node.id], size };
}

/** Next to icons that were placed before, instead of on top of them; below them where the page ends (`width`). */
export function freeSpot(at, size, boxes, width = Infinity) {
  const p = { ...at };
  const taken = () => boxes.some((b) => b && b.w < size * 2 && b.h < size * 2 && Math.abs(b.x + b.w / 2 - p.x) < size * 0.6 && Math.abs(b.y + b.h / 2 - p.y) < size * 0.6);
  for (let i = 0; i < 100 && taken(); i++) {
    p.x += size * 1.25;
    if (p.x + size / 2 > width) Object.assign(p, { x: at.x, y: p.y + size * 1.25 });
  }
  return p;
}

/** Path nodes of an imported icon with its scale written into points and stroke widths, relative to its corner. */
export function bakeIcon(root, s) {
  const S = mul(scale(s), root.m);
  const back = invert(S) || ident();
  const k = Math.sqrt(Math.abs(det(S)));
  return root.children.map((n) => {
    const node = { ...n, m: mul(S, mul(n.m, back)) };
    if (n.path) node.path = transformPath(n.path, S);
    if (n.stroke) node.stroke = { ...n.stroke, width: +(n.stroke.width * k).toFixed(3), dash: n.stroke.dash?.map((d) => d * k) || null };
    return node;
  });
}

// ------------------------------------------------------------------------------------------------ Proto designs

const CONTAINERS = new Set(["frame", "component", "slot"]);

/** Where it goes and which color applies there, read before the asset loads. */
async function prepareProto(app, o) {
  const [I, { placement }, { indexOf }] = await Promise.all([import("../engine/proto/import/index.js"), import("../proto/tools/draw.js"), import("../engine/proto/tree.js")]);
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
      const { ops, id } = protoIconOps(I, target.model(), asset, { ...where, page: target.page, size, bind, name: item.name, credit: item.credit });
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

export function protoIconOps(I, model, asset, { page, parent = null, at, flow = false, index, size, bind = null, name, credit, random }) {
  const k = size / Math.max(asset.width, asset.height);
  // cleanSvg wrote this text, so its two size attributes are where they are expected
  const svg = asset.svg.replace(/ width="[^"]*" height="[^"]*"/, ` width="${asset.width * k}" height="${asset.height * k}"`);
  const res = I.importInto(model, { name, text: svg, from: "svg", random });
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
  const ops = I.applyImport(res, { page, parent, flow, at: flow ? null : [Math.round(at.x - (asset.width * k) / 2), Math.round(at.y - (asset.height * k) / 2)] });
  if (index !== undefined) for (const op of ops) if (op.id === id) op.index = index;
  return { ops, id };
}

// ------------------------------------------------------------------------------------------------ drag and drop

/** The canvas under a pointer or drag event and its document point, or null when it is over something else. */
export function dropPoint(app, e) {
  if (!canPlace(app)) return null;
  const over = document.elementFromPoint(e.clientX, e.clientY);
  if (app.studio === "proto") {
    const { stage } = app.protoUI.view;
    if (!over || !stage.contains(over)) return null;
    const r = stage.getBoundingClientRect();
    return app.protoUI.toWorld(e.clientX - r.left, e.clientY - r.top);
  }
  const stage = over?.closest?.(".cv__stage");
  if (!stage) return null;
  const r = stage.getBoundingClientRect();
  const [x, y] = app.screenToPage(e.clientX - r.left, e.clientY - r.top);
  return { x, y };
}

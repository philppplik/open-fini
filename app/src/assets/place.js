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
// Proto designs are placed by place-proto.js.
import { t } from "../i18n/index.js";
import { transformPath } from "../engine/vector/path.js";
import { mul, invert, translate, scale, ident, det } from "../core/math.js";
// start-up modules: static, because an import() of one would split the start-up bundle
import { createNode, worldMatrix } from "../core/nodes.js";
import { addNodes } from "../core/ops.js";
import { pageBounds } from "../core/transform.js";
import { assetSources } from "./sources.js";
import { AssetError } from "./svg.js";

const CANVAS = new Set(["vector", "pixel", "layout"]);
const HEX = /^#[0-9a-f]{6}/i;
/** Stands for "the color of the text here" between the importer and a color variable; no icon set uses it. */
export const MARK = "#fe01fd";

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
  const proto = studio === "proto" ? (await import("./place-proto.js")).prepareProto(app, o) : null;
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
  const { importSVG } = await import("../engine/vector/svg-import.js");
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

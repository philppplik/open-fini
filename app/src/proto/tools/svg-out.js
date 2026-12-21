// Copy as SVG of the Proto Studio: the selected shapes (rectangles, ellipses, lines, vectors, boolean groups) as one
// SVG file with their fills (gradients as SVG gradients, no images), strokes and arrowheads. Pure (tests/proto/vector-ops.test.js).
//
//   selectionSvg(model, ids) → string | null       null when nothing selected has an outline
import { field } from "../../engine/proto/schema.js";
import { createResolver } from "../../engine/proto/resolve.js";
import { nodeCss } from "../../engine/proto/css.js";
import { svgInner } from "../../engine/proto/codegen/html.js";
import { pathBBox, pathToSvgD } from "../../engine/vector/path.js";
import { localOutline } from "../../engine/proto/derive.js";
import { siblingsInOrder, flatOutline } from "./vector.js";

const r2 = (v) => Math.round(v * 100) / 100 || 0;
const val = (n, k) => (typeof field(n, k)?.value === "number" ? field(n, k).value : 0);

export function selectionSvg(model, ids) {
  const list = siblingsInOrder(model, ids);
  if (!list) return null;
  const res = createResolver(model);
  let box = null;
  const parts = [];
  for (const id of list) {
    const n = model.nodes[id];
    const out = flatOutline(model, n);
    const b = out && pathBBox(out);
    const r = b && res.tree(id);
    if (!r) continue;
    const pad = Math.max(0, ...field(n, "strokes").map((s) => (s?.visible === false ? 0 : Number(s?.w) || 0))) * 2;
    const q = { x: b.x - pad, y: b.y - pad, X: b.x + b.w + pad, Y: b.y + b.h + pad };
    box = box ? { x: Math.min(box.x, q.x), y: Math.min(box.y, q.y), X: Math.max(box.X, q.X), Y: Math.max(box.Y, q.Y) } : q;
    // rectangles and ellipses as paths
    const node = n.type === "rect" || n.type === "ellipse" ? { ...r, type: "vector", node: { ...r.node, type: "vector", d: pathToSvgD(localOutline(model, n), undefined, 2) } } : r;
    const w = val(n, "w");
    const h = val(n, "h");
    const rot = field(n, "rot") || 0;
    const op = field(n, "opacity");
    const svg = { ...nodeCss(node, { model, resolver: res }).svg, w, h: n.type === "line" ? 0 : h };
    parts.push(`<g transform="translate(${r2(field(n, "x"))} ${r2(field(n, "y"))})${rot ? ` rotate(${r2(rot)} ${r2(w / 2)} ${r2(h / 2)})` : ""}"${typeof op === "number" && op < 1 ? ` opacity="${op}"` : ""}>${svgInner({ svg })}</g>`);
  }
  if (!parts.length) return null;
  const w = r2(box.X - box.x);
  const h = r2(box.Y - box.y);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${r2(box.x)} ${r2(box.y)} ${w} ${h}">${parts.join("")}</svg>`;
}

// Path commands of the Vector studio (Shape menu; docs/studios.md ▸ Paths and shape builder), loaded on demand. They
// work in page space, so distances are page pixels also for scaled and rotated objects.
//
//   pathCommand(app, fn, args)      offset | simplify | smooth | reverse | pixel on the selected shapes (→ curves)
//   shapePieces(items)              the distinct areas of overlapping shapes: [{ path, source }]
//   buildShapes(app, pieces, hit, { remove })   Shape Builder: merges (or removes) the pieces in the set `hit`
//   textToOutlines(app, nodes?)     text objects → traced curves
import { clone } from "./util.js";
import { t } from "../i18n/index.js";
import { createNode, isShape, shapeGeometry, worldMatrix, visualBounds, solid } from "./nodes.js";
import { mul, invert, ident, rectTransform, rectUnion } from "./math.js";
import { isDefaultName, compareOrder, keepCredits, topLevelSelection } from "./ops.js";
import { transformPath, flattenPath } from "../engine/vector/path.js";
import { offsetPath, simplifyPath, smoothPath, reversePath, pixelAlign } from "../engine/vector/pathops.js";
import { booleanPaths } from "../engine/vector/boolean.js";

const FNS = {
  offset: (p, a, rule) => offsetPath(p, a.distance, { join: a.join, rule }),
  simplify: (p, a) => simplifyPath(p, a.tolerance ?? 1),
  smooth: (p) => smoothPath(p),
  reverse: (p) => reversePath(p),
  pixel: (p) => pixelAlign(p),
};
const NAMES = { offset: "Offset Path", simplify: "Simplify Path", smooth: "Smooth Path", reverse: "Reverse Path", pixel: "Align to Pixel Grid" };
const SHAPE_KEYS = ["w", "h", "r", "sides", "points", "ratio", "cr"];

export function pathCommand(app, fn, args = {}) {
  const doc = app.doc;
  const nodes = topLevelSelection(app).filter((n) => isShape(n) && !n.locked);
  const edits = [];
  for (const n of nodes) {
    const W = worldMatrix(n);
    const inv = invert(W);
    if (!inv) continue;
    const path = FNS[fn](transformPath(shapeGeometry(n), W), args, n.rule || "nonzero");
    if (path.subpaths.length) edits.push([n, transformPath(path, inv)]);
  }
  if (!edits.length) {
    app.toast(nodes.length ? t("Nothing is left of the path.") : t("Select a shape first."), "warning");
    return false;
  }
  doc.tx(NAMES[fn], () => {
    for (const [n, path] of edits) {
      const was = n.type;
      doc.set(n, { path, rule: fn === "offset" ? "nonzero" : n.rule || "nonzero", type: "path", name: isDefaultName(n.name, was) ? t("Curve") : n.name });
      if (was !== "path") for (const k of SHAPE_KEYS) if (n[k] !== undefined) doc.set(n, { [k]: undefined });
    }
  });
  return true;
}

// ---------------------------------------------------------------- shape builder

/** Filled area of a path under the even-odd rule. */
function area(path) {
  // boolean results never overlap themselves: outer rings and holes wind in opposite directions
  let sum = 0;
  for (const { pts } of flattenPath(path, 0.25)) for (let i = 0, n = pts.length; i < n; i += 2) sum += pts[i] * pts[(i + 3) % n] - pts[(i + 2) % n] * pts[i + 1];
  return Math.abs(sum / 2);
}

/** Whether a point is inside a path (even-odd). */
export function insidePath(path, x, y) {
  let inside = false;
  for (const { pts } of flattenPath(path, 0.25))
    for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      const yi = pts[i + 1];
      const yj = pts[j + 1];
      if (yi > y !== yj > y && x < ((pts[j] - pts[i]) * (y - yi)) / (yj - yi) + pts[i]) inside = !inside;
    }
  return inside;
}

/** The distinct areas of overlapping shapes (bottom → top); `source` is the index of the top-most shape covering one. */
export function shapePieces(items) {
  const out = [];
  for (const path of booleanPaths("divide", items)) {
    const a = area(path);
    if (a < 0.01) continue; // slivers
    let source = 0;
    items.forEach((it, i) => {
      const common = booleanPaths("intersect", [{ path, rule: "evenodd" }, it])[0];
      if (common && area(common) > a / 2) source = i;
    });
    out.push({ path, source });
  }
  return out;
}

/** The selected shapes and their pieces in page space, or null with fewer than two shapes. */
export function builderPieces(app) {
  const nodes = topLevelSelection(app).filter((n) => isShape(n) && !n.locked).sort(compareOrder);
  if (nodes.length < 2) return null;
  return { nodes, pieces: shapePieces(nodes.map((n) => ({ path: transformPath(shapeGeometry(n), worldMatrix(n)), rule: n.rule || "nonzero" }))) };
}

/** Replaces the shapes by their pieces, with those in `hit` merged into one or removed. */
export function buildShapes(app, { nodes, pieces }, hit, { remove = false } = {}) {
  if (!hit.size) return false;
  const doc = app.doc;
  const bottom = nodes[0];
  const parent = bottom._parent;
  const inv = invert(worldMatrix(parent)) || ident();
  const picked = [...hit].map((i) => pieces[i]);
  const list = pieces.filter((_, i) => !hit.has(i));
  if (!remove) {
    const path = picked.length > 1 ? booleanPaths("union", picked.map((p) => ({ path: p.path, rule: "evenodd" })))[0] : picked[0].path;
    if (path) list.push({ path, source: Math.max(...picked.map((p) => p.source)) });
  }
  const created = [];
  doc.tx("Shape Builder", () => {
    const at = parent.children.indexOf(bottom);
    list.forEach((p, i) => {
      const src = nodes[p.source];
      const n = createNode("path", { name: "Curve", path: transformPath(p.path, inv), rule: "evenodd" });
      n.fill = clone(src.fill);
      n.stroke = clone(src.stroke);
      n.opacity = src.opacity;
      n.blend = src.blend;
      n.fx = clone(src.fx || []);
      keepCredits(n, nodes);
      doc.insert(n, parent, at + i);
      created.push(n);
    });
    for (const n of nodes) doc.remove(n);
  });
  app.select(created);
  return true;
}

// ---------------------------------------------------------------- text → outlines

/** The color of the opaque pixels when they all share one, else null. */
export function uniformColor(data) {
  let c = null;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 250) continue;
    if (!c) c = [data[i], data[i + 1], data[i + 2]];
    else if (Math.abs(c[0] - data[i]) + Math.abs(c[1] - data[i + 1]) + Math.abs(c[2] - data[i + 2]) > 12) return null;
  }
  return c && `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Replaces text objects by curves. Fonts are drawn by the browser, which gives no access to their outlines, so the text
 * is rendered large and traced: this works with every font, but the curves are close approximations.
 */
export async function textToOutlines(app, nodes = topLevelSelection(app).filter((n) => n.type === "text" && !n.locked)) {
  if (!nodes.length) {
    app.toast(t("Select a text object first."), "warning");
    return false;
  }
  const [{ nodeItems }, { renderToCanvas }, { ctx2d }, { runJob }, { fitSubpath }] = await Promise.all([import("../engine/dl.js"), import("../engine/backends/canvas.js"), import("./doc.js"), import("./workers/index.js"), import("../engine/vector/fit.js")]);
  const doc = app.doc;
  const page = app.page;
  const done = [];
  for (const n of nodes) {
    // compiling the text measures it: the cached bounds of text that was just typed can still be empty
    const own = nodeItems(n, { doc, page, requestAsset: doc.requestAsset });
    const b0 = rectUnion(visualBounds(n), n._bounds ? rectTransform(n._bounds, n.m) : null);
    if (!own.length || !b0) continue;
    const P = n._parent ? worldMatrix(n._parent) : ident();
    const b = rectTransform(b0, P);
    const rect = { x: Math.floor(b.x) - 1, y: Math.floor(b.y) - 1, w: Math.ceil(b.w) + 3, h: Math.ceil(b.h) + 3 };
    const scale = Math.min(8, 4096 / Math.max(rect.w, rect.h));
    // without the object's own opacity, blend mode and effects, which the curves keep
    const items = own.map((it) => ({ ...it, opacity: 1, blend: "normal", fx: null }));
    const canvas = renderToCanvas({ width: page.w, height: page.h, items: [{ t: "group", items, m: P, opacity: 1, blend: "normal", clip: null, isolate: false, fx: null, mask: null, b: null }] }, { crop: rect, scale });
    const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
    const color = uniformColor(img.data);
    // one color: trace only the shape, as black
    if (color) for (let i = 0; i < img.data.length; i += 4) img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
    const res = await runJob("pixel.trace", { img: { width: img.width, height: img.height, data: img.data }, maxSide: 4096, opts: color ? { mode: "mono", speckle: 6, smoothing: 1, color } : { mode: "color", colors: 8, speckle: 12, smoothing: 1, stacking: "cutout" } }, { transfer: [img.data.buffer] });
    const back = mul(invert(P) || ident(), [rect.w / res.width, 0, 0, rect.h / res.height, rect.x, rect.y]);
    const curves = [];
    for (const layer of res.trace.layers) {
      const subpaths = [];
      for (const c of layer.contours) {
        const pts = [];
        for (let i = 0; i < c.points.length; i += 2) pts.push([c.points[i], c.points[i + 1]]);
        if (pts.length >= 3) subpaths.push(fitSubpath(pts, { closed: true, tolerance: 0.7, cornerAngle: 40 }));
      }
      if (subpaths.length) curves.push(createNode("path", { name: "Curve", path: transformPath({ subpaths }, back), rule: "evenodd", fill: solid(layer.color), stroke: null }));
    }
    if (!curves.length) continue;
    const out = curves.length === 1 ? curves[0] : createNode("group", { name: n.name });
    if (out.type === "group") out.children = curves;
    out.name = n.name;
    out.opacity = n.opacity;
    out.blend = n.blend;
    out.fx = clone(n.fx || []);
    done.push([n, out]);
  }
  // the text may have been deleted while it was traced
  const list = done.filter(([n]) => n._parent?.children.includes(n));
  if (!list.length) {
    app.toast(t("Nothing to trace."), "warning");
    return false;
  }
  doc.tx("Text to Outlines", () => {
    for (const [n, out] of list) {
      doc.insert(out, n._parent, n._parent.children.indexOf(n));
      doc.remove(n);
    }
  });
  app.select(list.map(([, out]) => out));
  return true;
}

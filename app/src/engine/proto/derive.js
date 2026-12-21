// Derived path data of Proto vector and boolean layers (docs/concepts/proto-studio.md §3.2 "Vector and boolean").
// Pure. The SVG path data `d` stays the one field renderers and code export read (what code can express); editors
// keep richer sources next to it and this module recomputes `d` from them:
//   vector + shape   → d from the shape's parameters and the layer's size (engine/vector/shapes.js)
//   vector + net     → d from the vector network (engine/vector/network.js)
//   boolean          → d from its children's outlines and its operation (engine/vector/boolean.js); the group's box
//                      is fitted to its children
// ops.js runs `deriveTouched` after every operation (recorded in the operation's inverse), so tools, Vibe, MCP and the
// CLI only set the sources.
//
//   vectorD(node) → string | null                  the derived d of a vector (null: d is the source)
//   outlineOf(model, node) → vpath | null          a layer's outline in its parent's coordinates (rect, ellipse, vector,
//                                                  boolean; rotation applied)
//   booleanOf(model, id) → { d, box } | null       the result of a boolean group in its own coordinates
//   scaleD(d, sx, sy) → string                     path data scaled about the origin
//   deriveTouched(draft) → void                    the ops.js hook
import { field, BOOL_OPERANDS } from "./schema.js";
import { indexOf } from "./tree.js";
import { shapePath } from "../vector/shapes.js";
import { netToD, scaleNet, netBBox, translateNet } from "../vector/network.js";
import { rectPath, ellipsePath, svgDToPath, pathToSvgD, transformPath, pathBBox } from "../vector/path.js";
import { booleanPaths } from "../vector/boolean.js";

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const fixedOr = (node, axis, d = 0) => {
  const s = field(node, axis);
  return isObj(s) && typeof s.value === "number" && Number.isFinite(s.value) ? s.value : d;
};
const r2 = (v) => Math.round(v * 100) / 100 || 0;

/** The derived path data of a vector layer, or null when `d` itself is the source. */
export function vectorD(node) {
  if (node?.type !== "vector") return null;
  if (isObj(node.shape)) return pathToSvgD(shapePath(node.shape, fixedOr(node, "w", 0), fixedOr(node, "h", 0)), undefined, 2);
  if (isObj(node.net)) return netToD(node.net, 2);
  return null;
}

/** Path data scaled about the origin. */
export function scaleD(d, sx, sy) {
  if (typeof d !== "string" || !d.trim()) return d;
  return pathToSvgD(transformPath(svgDToPath(d), [sx, 0, 0, sy, 0, 0]), undefined, 2);
}
export { scaleNet };

/** A layer's own outline in its box (0, 0, w, h), or null for layers without one. */
export function localOutline(model, n) {
  const w = fixedOr(n, "w", 0);
  const h = fixedOr(n, "h", 0);
  switch (n.type) {
    case "rect": {
      const r = field(n, "radius");
      return rectPath(w, h, Array.isArray(r) ? r.map((v) => (typeof v === "number" ? v : 0)) : typeof r === "number" ? r : 0);
    }
    case "ellipse":
      return ellipsePath(w, h);
    case "vector": {
      const d = vectorD(n) ?? n.d;
      return typeof d === "string" && d.trim() ? svgDToPath(d) : null;
    }
    case "boolean":
      // inner groups are derived first (deriveTouched), so their stored result is current
      return typeof n.d === "string" && n.d.trim() ? svgDToPath(n.d) : null;
    default:
      return null;
  }
}

/** A layer's outline in its parent's coordinates (position and rotation about the box center applied). */
export function outlineOf(model, n) {
  if (!n || field(n, "visible") === false || !BOOL_OPERANDS.includes(n.type)) return null;
  const p = localOutline(model, n);
  if (!p || !p.subpaths.length) return null;
  const x = field(n, "x") || 0;
  const y = field(n, "y") || 0;
  const rot = ((field(n, "rot") || 0) * Math.PI) / 180;
  if (!rot) return transformPath(p, [1, 0, 0, 1, x, y]);
  const cx = fixedOr(n, "w", 0) / 2;
  const cy = fixedOr(n, "h", 0) / 2;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  // translate(x + cx, y + cy) · rotate · translate(-cx, -cy) (CSS rotate: clockwise on screen)
  return transformPath(p, [c, s, -s, c, x + cx - c * cx + s * cy, y + cy - s * cx - c * cy]);
}

const OPS = { union: "union", subtract: "subtract", intersect: "intersect", exclude: "xor" };

/** Children of a boolean, bottom → top. */
const kidsOf = (model, id) => indexOf(model).get(id).map((k) => model.nodes[k]).filter(Boolean);

/** The result of a boolean group in its own coordinates: { d, box } with box the union of its operands' bounds. */
export function booleanOf(model, id, kids = null) {
  const n = model.nodes[id];
  if (n?.type !== "boolean") return null;
  const items = [];
  let box = null;
  for (const c of kids || kidsOf(model, id)) {
    const p = outlineOf(model, c);
    if (!p) continue;
    items.push({ path: p, rule: c.rule === "evenodd" ? "evenodd" : "nonzero" });
    const b = pathBBox(p);
    if (b) box = box ? union(box, b) : b;
  }
  if (!items.length) return { d: "", box: null };
  let res;
  try {
    res = booleanPaths(OPS[n.bool] || "union", items);
  } catch {
    res = [];
  }
  return { d: res.length ? pathToSvgD(res[0], undefined, 2) : "", box };
}

function union(a, b) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** A network vector whose box is its network's bounds (the network moves to the box origin, the layer by as much). */
export function fitNet(n) {
  const b = netBBox(n.net);
  if (!b) return n;
  const dx = r2(b.x);
  const dy = r2(b.y);
  const w = r2(b.w);
  const h = r2(b.h);
  const flow = field(n, "pos") === "flow";
  const rot = field(n, "rot") || 0;
  const move = (dx || dy) && !flow && !rot;
  if (!move && Math.abs(w - fixedOr(n, "w", -1)) < 0.005 && Math.abs(h - fixedOr(n, "h", -1)) < 0.005) return n;
  const out = { ...n, w: { ...field(n, "w"), mode: "fixed", value: w }, h: { ...field(n, "h"), mode: "fixed", value: h } };
  if (move) {
    out.net = translateNet(n.net, -dx, -dy);
    out.x = r2((field(n, "x") || 0) + dx);
    out.y = r2((field(n, "y") || 0) + dy);
  }
  return out;
}

/** Recomputes the derived fields of the layers an operation touched (and of the boolean groups around them). */
export function deriveTouched(d) {
  const nodes = d.m.nodes;
  const booleans = new Set();
  const visit = (id) => {
    for (let p = id, guard = 0; p != null && guard < 80; guard++) {
      const n = nodes[p];
      if (!n) break;
      if (n.type === "boolean") booleans.add(p);
      p = n.parent;
    }
  };
  for (const id of [...d.touched]) {
    const n = nodes[id];
    if (!n) continue;
    if (n.type === "vector") {
      const fitted = isObj(n.net) && !isObj(n.shape) ? fitNet(n) : n;
      const next = vectorD(fitted);
      if (fitted !== n || (next != null && next !== n.d)) d.put(next != null ? { ...fitted, d: next } : fitted);
    }
    visit(id);
  }
  for (const p of d.dropParents || []) visit(p);
  if (!booleans.size) return;
  const depth = (id) => {
    let k = 0;
    for (let p = nodes[id]?.parent; p != null && k < 80; p = nodes[p]?.parent) k++;
    return k;
  };
  // innermost groups first: an outer group reads the result of an inner one
  for (const id of [...booleans].sort((a, b) => depth(b) - depth(a))) fitBoolean(d, id);
}

/** Fits a boolean group's box to its operands (moving them by the same amount) and stores its result. */
function fitBoolean(d, id) {
  const model = d.m;
  const n = model.nodes[id];
  if (!n) return;
  const kidsNow = () => d.kids(id).map((k) => d.m.nodes[k]).filter(Boolean);
  const kids = kidsNow();
  let res = booleanOf(model, id, kids);
  if (!res) return;
  const b = res.box;
  const set = {};
  const rot = field(n, "rot") || 0;
  if (b && !rot && (Math.abs(b.x) > 0.005 || Math.abs(b.y) > 0.005 || Math.abs(b.w - fixedOr(n, "w", -1)) > 0.005 || Math.abs(b.h - fixedOr(n, "h", -1)) > 0.005)) {
    const dx = r2(b.x);
    const dy = r2(b.y);
    if (dx || dy) {
      for (const c of kids) d.put({ ...c, x: r2((field(c, "x") || 0) - dx), y: r2((field(c, "y") || 0) - dy) });
      if (field(n, "pos") !== "flow") {
        set.x = r2((field(n, "x") || 0) + dx);
        set.y = r2((field(n, "y") || 0) + dy);
      }
    }
    set.w = { ...field(n, "w"), mode: "fixed", value: Math.max(0.01, r2(b.w)) };
    set.h = { ...field(n, "h"), mode: "fixed", value: Math.max(0.01, r2(b.h)) };
    if (dx || dy) res = booleanOf(d.m, id, kidsNow());
  }
  if (res.d !== n.d) set.d = res.d;
  if (Object.keys(set).length) d.put({ ...d.m.nodes[id], ...set });
}

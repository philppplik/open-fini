// Shared helpers of the Proto Studio tools: picking that respects locked layers, the container a new layer goes into,
// snap targets from the geometry cache, and overlay drawing of guides, distance labels and value badges (stage
// pixels). The tools themselves are in this folder; the workspace (proto/workspace.js) routes pointer input to them.
import { field, isContainer } from "../../engine/proto/schema.js";
import { hitTest, pickAt as pick } from "../geometry.js";
import { toScreen } from "../camera.js";

export const GUIDE = "#f43f5e";
export const LABEL_FONT = "11px Inter, system-ui, sans-serif";
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform || "");
export const isMod = (e) => (onMac() ? e.metaKey : e.ctrlKey);
/** The `key` of that modifier when it is pressed on its own. */
export const modKey = () => (onMac() ? "Meta" : "Control");

const lockCache = new WeakMap();
/** Ids of locked layers and of everything inside them (cached per node map). */
export function lockedSet(model) {
  let s = lockCache.get(model.nodes);
  if (s) return s;
  s = new Set();
  const nodes = model.nodes;
  const locked = (id, guard = 0) => {
    if (s.has(id)) return true;
    const n = nodes[id];
    if (!n || guard > 256) return false;
    if (n.locked) return true;
    return n.parent != null && locked(n.parent, guard + 1);
  };
  for (const id of Object.keys(nodes)) if (locked(id)) s.add(id);
  lockCache.set(model.nodes, s);
  return s;
}

/** The geometry cache without locked layers (and without `exclude`d keys and their descendants). */
export function selectableGeo(ws, exclude = null) {
  const geo = ws.view.geo;
  const locked = lockedSet(ws.model());
  const skip = (e) => locked.has(e.sel) || locked.has(e.id) || (exclude && (exclude.has(e.sel) || insideAny(geo, e, exclude)));
  return {
    get: (k) => geo.get(k),
    *entries() {
      for (const e of geo.entries()) if (!skip(e)) yield e;
    },
  };
}

function insideAny(geo, e, set) {
  let cur = e;
  let guard = 0;
  while (cur && guard++ < 256) {
    if (set.has(cur.key) || set.has(cur.sel)) return true;
    cur = cur.parent != null ? geo.get(cur.parent) : null;
  }
  return false;
}

/** (id) → whether the layer is a boolean group, which a click selects as a whole. */
export const isBoolean = (model) => (id) => model.nodes[id]?.type === "boolean";

/** What a click at a world point selects (locked layers are skipped). */
export function pickLayer(ws, w, { deep = false, context } = {}) {
  return pick(selectableGeo(ws), w.x, w.y, { deep, context: context === undefined ? ws.controller.context() : context, whole: isBoolean(ws.model()) });
}

/**
 * The container a layer drawn or dropped at the world point goes into: the deepest frame or component under the point
 * that is not locked, not inside an instance, and not in `exclude` (the layers being moved). Null: the page.
 */
export function containerAt(ws, w, exclude = null) {
  const model = ws.model();
  for (const e of hitTest(selectableGeo(ws, exclude), w.x, w.y)) {
    if (e.key !== e.id || e.sel !== e.id) continue; // inside an instance
    const n = model.nodes[e.id];
    if (!n || !isContainer(n.type) || n.type === "instance" || n.type === "componentSet" || n.type === "boolean") continue;
    return e.id;
  }
  return null;
}

/** World boxes of the children of a parent key (geometry entries), in model order. */
export function childBoxes(ws, parentId, exclude = null) {
  const out = [];
  for (const e of ws.view.geo.entries()) if (e.parent === parentId && e.key === e.id && !(exclude && exclude.has(e.id))) out.push(e);
  return out;
}

/** Boxes a layer with parent `parentId` snaps to: its siblings and its parent (or nearby top-level layers). */
export function snapBoxes(ws, parentId, exclude) {
  const geo = ws.view.geo;
  const boxes = [];
  if (parentId == null) {
    for (const id of geo.rootIds()) if (!exclude.has(id)) boxes.push(geo.rootBox(id));
  } else {
    for (const e of childBoxes(ws, parentId, exclude)) boxes.push(e);
    const p = geo.get(parentId);
    if (p) boxes.push(p);
  }
  return boxes.filter(Boolean);
}

/** True when the layer is laid out by its parent's flex or grid layout. */
export function inFlow(model, id) {
  const n = model.nodes[id];
  if (!n || n.parent == null) return false;
  const lt = field(model.nodes[n.parent], "layout")?.type;
  return (lt === "flex" || lt === "grid") && field(n, "pos") === "flow";
}

export const stageRect = (cam, r) => {
  const p = toScreen(cam, r.x, r.y);
  return { x: p.x, y: p.y, w: r.w * cam.zoom, h: r.h * cam.zoom };
};

/** A small filled badge with white text centered at (x, y) in stage pixels. */
export function badge(ctx, x, y, text, color = GUIDE) {
  ctx.font = LABEL_FONT;
  const w = ctx.measureText(text).width + 8;
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x - w / 2), Math.round(y - 8), Math.round(w), 16);
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(text, Math.round(x), Math.round(y) + 0.5);
  ctx.textAlign = "start";
}

/** Snap guides ({ axis, v, from, to } in world units) as thin lines. */
export function drawGuides(ctx, cam, guides) {
  if (!guides?.length) return;
  ctx.strokeStyle = GUIDE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const g of guides) {
    if (g.mark) {
      markPath(ctx, cam, g.mark);
      continue;
    }
    if (g.axis === "x") {
      const a = toScreen(cam, g.v, g.from);
      const b = toScreen(cam, g.v, g.to);
      ctx.moveTo(Math.round(a.x) + 0.5, a.y);
      ctx.lineTo(Math.round(b.x) + 0.5, b.y);
    } else {
      const a = toScreen(cam, g.from, g.v);
      const b = toScreen(cam, g.to, g.v);
      ctx.moveTo(a.x, Math.round(a.y) + 0.5);
      ctx.lineTo(b.x, Math.round(b.y) + 0.5);
    }
  }
  ctx.stroke();
}

/** The path of an angled snap (engine/grid/grid.js result, world): the line or ring it lies on and a diamond. */
function markPath(ctx, cam, m) {
  const p = toScreen(cam, m.x, m.y);
  const f = m.feature;
  if (f?.type === "line") {
    const a = toScreen(cam, f.x, f.y);
    const R = 4000;
    ctx.moveTo(a.x - f.dx * R, a.y - f.dy * R);
    ctx.lineTo(a.x + f.dx * R, a.y + f.dy * R);
  } else if (f?.type === "circle") {
    const o = toScreen(cam, f.cx, f.cy);
    ctx.moveTo(o.x + f.r * cam.zoom, o.y);
    ctx.arc(o.x, o.y, f.r * cam.zoom, 0, Math.PI * 2);
  }
  ctx.moveTo(p.x, p.y - 4);
  ctx.lineTo(p.x + 4, p.y);
  ctx.lineTo(p.x, p.y + 4);
  ctx.lineTo(p.x - 4, p.y);
  ctx.closePath();
}

/**
 * Angled snapping (ruler angled guides and isometric, hexagonal, polar ... layout grids, proto/rulers.js ▸ snapPoint)
 * on top of an x/y snap result `s` of tools/snap.js: the rect's start corner (`only: "start"`) or its corners and center
 * snap in 2D when that is closer than the x/y snap. Returns `s` or { dx, dy, guides: [{ mark }] }.
 */
export function snapAngled(ws, rect, s, tol, only = null) {
  const fn = ws.rulers?.snapPoint;
  if (!fn) return s;
  let best = null;
  let bx = 0;
  let by = 0;
  const n = only === "start" ? 1 : 5;
  for (let i = 0; i < n; i++) {
    const px = i === 4 ? rect.x + rect.w / 2 : rect.x + (i & 1 ? rect.w : 0);
    const py = i === 4 ? rect.y + rect.h / 2 : rect.y + (i & 2 ? rect.h : 0);
    const f = fn(px, py, tol);
    const rank = (r) => (r.feature?.type === "point" ? 0 : 1);
    if (f && (!best || rank(f) < rank(best) || (rank(f) === rank(best) && f.d < best.d))) (best = f), (bx = px), (by = py);
  }
  if (!best) return s;
  // how far the x/y snap moved (0 when the rect already sits on an x/y target, Infinity when nothing snapped)
  const moved = [s.dx, s.dy].filter((v) => v !== 0).map(Math.abs);
  const axis = !s.guides?.length ? Infinity : moved.length ? Math.min(...moved) : 0;
  if (best.d >= axis) return s;
  return { dx: best.x - bx, dy: best.y - by, guides: [{ mark: best }] };
}

const fmtNum = (v) => String(Math.round(v * 100) / 100);

/** Distance lines with their values ({ x1, y1, x2, y2, value } in world units). */
export function drawDistances(ctx, cam, list) {
  if (!list?.length) return;
  ctx.strokeStyle = GUIDE;
  ctx.lineWidth = 1;
  for (const d of list) {
    const a = toScreen(cam, d.x1, d.y1);
    const b = toScreen(cam, d.x2, d.y2);
    if (Math.hypot(b.x - a.x, b.y - a.y) < 2) continue;
    ctx.beginPath();
    ctx.moveTo(Math.round(a.x) + 0.5, Math.round(a.y) + 0.5);
    ctx.lineTo(Math.round(b.x) + 0.5, Math.round(b.y) + 0.5);
    ctx.stroke();
    badge(ctx, (a.x + b.x) / 2, (a.y + b.y) / 2, fmtNum(d.value));
  }
}

/** Outlines a world rect (dashed when `dash`). */
export function outline(ctx, cam, r, color, { dash = false, width = 1 } = {}) {
  const s = stageRect(cam, r);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  if (dash) ctx.setLineDash([4, 3]);
  ctx.strokeRect(Math.round(s.x) + 0.5, Math.round(s.y) + 0.5, Math.round(s.w), Math.round(s.h));
  ctx.setLineDash([]);
}

export { fmtNum };

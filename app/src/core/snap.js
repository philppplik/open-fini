// Snapping: page edges, margins, guides, grid and the edges/centers of other objects. Square and rect grids without
// rotation snap as x/y lines like the guides; every other grid type (engine/grid/grid.js) and the angled guides
// (page.guides.a: [{ x, y, angle }]) snap a point in 2D and report the feature they snapped to (`mark`, page space).
import { localBounds, worldMatrix } from "./nodes.js";
import { rectTransform } from "./math.js";
// The grid types and angled guides (engine/grid/grid.js) load on first use, so start-up only carries the classic
// square grid; until they have loaded (a few milliseconds), only the x/y targets snap.
let gridEngine = null;
let gridLoading = null;
/** Loads the grid engine; resolves with it (also when it was already loaded). */
export function loadGridEngine() {
  return (gridLoading ||= import("../engine/grid/grid.js").then((m) => (gridEngine = m)));
}
/** The grid engine when it has loaded, else null (and starts loading it). */
export function gridEngineNow() {
  if (!gridEngine) loadGridEngine();
  return gridEngine;
}
const fin = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
/** True for a square or rect grid without rotation (x/y snap lines, no grid engine needed). */
export const isPlainGrid = (g) => (!g.type || g.type === "square" || g.type === "rect") && !(fin(g.rotation, 0) % 360);

const snapToFeatures = (x, y, o) => gridEngine?.snapToFeatures(x, y, o) || null;

/** Draws a snap `mark` (page coordinates of `page`) on the overlay; marks only exist once the grid engine is loaded. */
export function drawSnapMark(ctx, view, page, mark) {
  if (mark && gridEngine) gridEngine.drawSnapMark(ctx, view, page, mark);
}

/**
 * Collects snap lines (page space) for the active page.
 * @param {import('./doc.js').Doc} doc
 * @param {object} page
 * @param {{exclude?:Set<object>, area?:{x,y,w,h}, group?:object}} [o]
 */
export function collectTargets(doc, page, { exclude = new Set(), area = null, group = null } = {}) {
  const xs = [];
  const ys = [];
  const s = doc.settings;
  const out = { xs, ys, grid: null, guides: null };
  if (s.snap === false) return out;
  // page edges and center
  xs.push({ v: 0, k: "page" }, { v: page.w / 2, k: "page" }, { v: page.w, k: "page" });
  ys.push({ v: 0, k: "page" }, { v: page.h / 2, k: "page" }, { v: page.h, k: "page" });
  const m = page.margins;
  if (m && (m.left || m.right || m.top || m.bottom)) {
    xs.push({ v: m.left, k: "margin" }, { v: page.w - m.right, k: "margin" });
    ys.push({ v: m.top, k: "margin" }, { v: page.h - m.bottom, k: "margin" });
    if (page.columns > 1) {
      const inner = page.w - m.left - m.right;
      const colW = (inner - page.gutter * (page.columns - 1)) / page.columns;
      for (let i = 0; i < page.columns; i++) {
        const x0 = m.left + i * (colW + page.gutter);
        xs.push({ v: x0, k: "column" }, { v: x0 + colW, k: "column" });
      }
    }
  }
  for (const g of page.guides.v) xs.push({ v: g, k: "guide" });
  for (const g of page.guides.h) ys.push({ v: g, k: "guide" });
  if (page.guides.a?.length && gridEngineNow()) out.guides = page.guides.a;
  if (s.snapGrid && s.grid) {
    const g = s.grid;
    if (!isPlainGrid(g)) {
      const eng = gridEngineNow();
      if (eng) out.grid = eng.compileGrid(g);
    } else if (area) {
      const sub = Math.max(1, Math.round(fin(g.subdivisions, 1)));
      const size = Math.max(0.5, fin(g.size, 32));
      const sx = size / sub;
      const sy = (g.type === "rect" ? Math.max(0.5, fin(g.sizeY, size)) : size) / sub;
      const ox = fin(g.originX, 0);
      const oy = fin(g.originY, 0);
      // at most 2000 lines per axis (a fine grid far zoomed out snaps to nothing rather than stalling)
      if (area.w / sx < 2000) for (let x = Math.floor((area.x - ox) / sx) * sx + ox; x <= area.x + area.w; x += sx) xs.push({ v: x, k: "grid" });
      if (area.h / sy < 2000) for (let y = Math.floor((area.y - oy) / sy) * sy + oy; y <= area.y + area.h; y += sy) ys.push({ v: y, k: "grid" });
    }
  }
  if (s.snapObjects !== false) {
    const root = group || page.root;
    const pw = worldMatrix(root);
    let count = 0;
    for (const n of root.children) {
      if (!n.visible || exclude.has(n)) continue;
      const b = localBounds(n);
      if (!b) continue;
      const r = rectTransform(b, [pw[0] * n.m[0] + pw[2] * n.m[1], pw[1] * n.m[0] + pw[3] * n.m[1], pw[0] * n.m[2] + pw[2] * n.m[3], pw[1] * n.m[2] + pw[3] * n.m[3], pw[0] * n.m[4] + pw[2] * n.m[5] + pw[4], pw[1] * n.m[4] + pw[3] * n.m[5] + pw[5]]);
      if (area && (r.x > area.x + area.w || r.x + r.w < area.x || r.y > area.y + area.h || r.y + r.h < area.y)) continue;
      xs.push({ v: r.x, k: "object" }, { v: r.x + r.w / 2, k: "object" }, { v: r.x + r.w, k: "object" });
      ys.push({ v: r.y, k: "object" }, { v: r.y + r.h / 2, k: "object" }, { v: r.y + r.h, k: "object" });
      if (++count > 300) break;
    }
  }
  return out;
}

function best(values, targets, thr) {
  let bd = thr + 1e-9;
  let delta = 0;
  let line = null;
  for (const v of values) {
    for (const t of targets) {
      const d = t.v - v;
      if (Math.abs(d) < Math.abs(bd) - 1e-9 || (Math.abs(d) <= Math.abs(bd) && line === null)) {
        if (Math.abs(d) <= thr) {
          bd = d;
          delta = d;
          line = t;
        }
      }
    }
  }
  return line ? { delta, line } : null;
}

const POINT = new Set(["vertex", "center", "intersection"]);
const better = (a, b) => (POINT.has(a.kind) !== POINT.has(b.kind) ? POINT.has(a.kind) : a.d < b.d);

/** Snaps a rectangle's edges/center. Returns {dx, dy, lines:[{axis,v}], mark}. */
export function snapRect(rect, targets, thr) {
  const out = { dx: 0, dy: 0, lines: [], mark: null };
  const sx = best([rect.x, rect.x + rect.w / 2, rect.x + rect.w], targets.xs, thr);
  const sy = best([rect.y, rect.y + rect.h / 2, rect.y + rect.h], targets.ys, thr);
  if (sx) {
    out.dx = sx.delta;
    out.lines.push({ axis: "x", v: sx.line.v });
  }
  if (sy) {
    out.dy = sy.delta;
    out.lines.push({ axis: "y", v: sy.line.v });
  }
  if (targets.grid || targets.guides) {
    // the corners and the center of the rect against the angled grid and guides
    let f = null;
    let fx = 0;
    let fy = 0;
    for (let i = 0; i < 5; i++) {
      const px = i === 4 ? rect.x + rect.w / 2 : rect.x + (i & 1 ? rect.w : 0);
      const py = i === 4 ? rect.y + rect.h / 2 : rect.y + (i & 2 ? rect.h : 0);
      const s = snapToFeatures(px, py, { grid: targets.grid, guides: targets.guides, tol: thr });
      if (s && (!f || better(s, f))) (f = s), (fx = px), (fy = py);
    }
    if (f && f.d < axisDistance(sx, sy)) return { dx: f.x - fx, dy: f.y - fy, lines: [], mark: f };
  }
  return out;
}

const axisDistance = (sx, sy) => Math.min(sx ? Math.abs(sx.delta) : Infinity, sy ? Math.abs(sy.delta) : Infinity);

/** Snaps a single point. Returns {x, y, lines, mark} (`mark`: the angled grid or guide feature it snapped to). */
export function snapPoint(x, y, targets, thr) {
  const sx = best([x], targets.xs, thr);
  const sy = best([y], targets.ys, thr);
  const lines = [];
  if (sx) lines.push({ axis: "x", v: sx.line.v });
  if (sy) lines.push({ axis: "y", v: sy.line.v });
  if (targets.grid || targets.guides) {
    // a grid vertex beats a single x or y line; otherwise the nearer snap wins
    const f = snapToFeatures(x, y, { grid: targets.grid, guides: targets.guides, tol: thr });
    if (f && (f.d < axisDistance(sx, sy) || (POINT.has(f.kind) && !(sx && sy)))) return { x: f.x, y: f.y, lines: [], mark: f };
  }
  return { x: sx ? x + sx.delta : x, y: sy ? y + sy.delta : y, lines, mark: null };
}

// Rulers, guides and layout grids on the Proto canvas (docs/proto-studio.md ▸ Rulers, guides and layout grids). The
// rulers are drawn on the overlay along the top and left edges of the stage, in canvas pixels counted from the
// top-left corner of the selection's top-level frame (else the page origin), with the selection's range highlighted.
// Dragging out of a ruler creates a guide: dropped on a top-level frame it belongs to that frame (and moves with it),
// elsewhere to the page. Guides are dragged with the Move tool and removed by dropping them back on a ruler. Layout
// grids of frames are drawn under the guides. Moving and resizing layers snap to guides and layout grids
// (`snapTargets`). Every change is one operation (engine/proto/guides.js ▸ guideOp), so one undo step that
// collaboration shares. Which aids show is view state (`prj.view.proto`: rulers, guides, grids), never saved in the model.
//
//   createRulers(ws, state) → { draw(ctx, s), drawAids(ctx, s), down(c) → bool, move(c), up(c), hover(c) → bool,
//                               snapTargets(rect) → { xs, ys }, toggle(kind), shown(kind), clearGuides() }
import { t } from "../i18n/index.js";
import { toScreen, toWorld } from "./camera.js";
import { unionRect } from "./geometry.js";
import { field } from "../engine/proto/schema.js";
import { gridRects, gridLines, gridSnap, worldGuides, guideAt, guideOp, rulerTicks } from "../engine/proto/guides.js";

export const RULER = 20; // stage pixels
const GUIDE_COLOR = "#f24822";
const FONT = "10px Inter, system-ui, sans-serif";

export function createRulers(ws, state) {
  let drag = null; // { axis, owner, index, at (world), fresh }
  let hot = null; // the guide under the pointer
  let theme = null;

  const shown = (kind) => (kind === "rulers" ? state.rulers === true : state[kind] !== false);
  const model = () => ws.model();
  const cam = () => ws.view.camera;

  function readTheme() {
    const cs = getComputedStyle(ws.view.stage);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    return { bg: v("--of-bg-panel", "#f4f4f5"), text: v("--of-text-dim", "#71717a"), line: v("--of-border", "#d4d4d8"), accent: v("--of-accent", "#0d99ff") };
  }

  /** The top-level layer of the selection (the ruler origin) and the selection's bounds. */
  function origin() {
    const m = model();
    const id = ws.selection[0];
    let n = id ? m.nodes[id] : null;
    while (n && n.parent != null) n = m.nodes[n.parent];
    const b = n ? ws.box(n.id) : null;
    return { x: b ? b.x : 0, y: b ? b.y : 0, sel: ws.selection.length ? unionRect(ws.selection.map((x) => ws.box(x))) : null };
  }

  const guides = () => worldGuides(model(), ws.page, (id) => ws.box(id));

  /** Top-level frame under a world point (the owner of a new guide). */
  function frameAt(w) {
    const m = model();
    let best = null;
    for (const n of Object.values(m.nodes)) {
      if (n.page !== ws.page || n.parent != null || (n.type !== "frame" && n.type !== "component") || n.visible === false) continue;
      const b = ws.box(n.id);
      if (b && w.x >= b.x && w.x <= b.x + b.w && w.y >= b.y && w.y <= b.y + b.h) best = n.id; // later = in front
    }
    return best;
  }

  const inRuler = (p, axis) => shown("rulers") && (axis === "x" ? p.x < RULER && p.y > RULER : p.y < RULER && p.x > RULER);

  // ------------------------------------------------------------------------------------------- input
  function down({ e, stage: p, world: w }) {
    if (e.button !== 0) return false;
    if (shown("rulers") && (p.x < RULER || p.y < RULER)) {
      if (p.x < RULER && p.y < RULER) return true; // the corner: nothing to drag
      if (ws.readOnly) return true;
      // the top ruler makes horizontal guides (axis y), the left one vertical guides (axis x)
      drag = { axis: p.y < RULER ? "y" : "x", owner: null, index: null, at: p.y < RULER ? w.y : w.x, fresh: true };
      shownOn("guides");
      return true;
    }
    if (!shown("guides") || ws.readOnly || (ws.tool !== "move" && ws.tool !== "connect")) return false;
    const g = guideAt(guides(), w.x, w.y, 4 / cam().zoom);
    if (!g) return false;
    drag = { axis: g.axis, owner: g.owner, index: g.index, at: g.at, fresh: false };
    return true;
  }

  function move({ e, stage: p, world: w }) {
    if (!drag) return;
    let at = drag.axis === "x" ? w.x : w.y;
    // whole canvas pixels; Shift snaps to 8 px steps (from the owner's origin for frame guides)
    const owner = drag.owner && !model().pages[drag.owner] ? ws.box(drag.owner) : null;
    const base = owner ? (drag.axis === "x" ? owner.x : owner.y) : 0;
    at = base + (e.shiftKey ? Math.round((at - base) / 8) * 8 : Math.round(at - base));
    drag.at = at;
    drag.over = drag.axis === "x" ? p.x < RULER : p.y < RULER;
    ws.setCursor(drag.axis === "x" ? "col-resize" : "row-resize");
    ws.requestDraw();
  }

  function up({ world: w }) {
    const d = drag;
    drag = null;
    ws.setCursor("");
    ws.requestDraw();
    if (!d) return;
    const m = model();
    if (d.fresh) {
      if (d.over || d.at === undefined) return;
      const owner = frameAt(d.axis === "x" ? { x: d.at, y: w.y } : { x: w.x, y: d.at }) || ws.page;
      const b = m.pages[owner] ? null : ws.box(owner);
      const at = b ? d.at - (d.axis === "x" ? b.x : b.y) : d.at;
      ws.apply(guideOp(m, { owner, guide: { axis: d.axis, at } }), t("Add guide"));
      return;
    }
    const b = m.pages[d.owner] ? null : ws.box(d.owner);
    if (d.over) return void ws.apply(guideOp(m, { owner: d.owner, index: d.index }), t("Remove guide"));
    const at = b ? d.at - (d.axis === "x" ? b.x : b.y) : d.at;
    ws.apply(guideOp(m, { owner: d.owner, index: d.index, guide: { axis: d.axis, at } }), t("Move guide"));
  }

  /** Idle pointer: the cursor over a guide (Move tool) or a ruler. Returns true when it handled the pointer. */
  function hover({ stage: p, world: w }) {
    if (shown("rulers") && (p.x < RULER || p.y < RULER)) {
      ws.setCursor(p.x < RULER && p.y < RULER ? "" : p.y < RULER ? "row-resize" : "col-resize");
      if (hot) (hot = null), ws.requestDraw();
      return true;
    }
    if (!shown("guides") || ws.readOnly || (ws.tool !== "move" && ws.tool !== "connect")) return false;
    const g = guideAt(guides(), w.x, w.y, 4 / cam().zoom);
    const changed = (g?.owner ?? null) !== (hot?.owner ?? null) || (g?.index ?? null) !== (hot?.index ?? null) || (g?.axis ?? null) !== (hot?.axis ?? null);
    hot = g;
    if (changed) ws.requestDraw();
    if (!g) return false;
    ws.setCursor(g.axis === "x" ? "col-resize" : "row-resize");
    ws.setHover(null);
    return true;
  }

  // ------------------------------------------------------------------------------------------- snapping
  /** Guides and layout grid lines the rect `r` (world) may snap to, as tools/snap.js targets. */
  function snapTargets(r) {
    const xs = [];
    const ys = [];
    if (shown("guides"))
      for (const g of guides()) {
        const span = g.from !== undefined ? { from: g.from, to: g.to } : g.axis === "x" ? { from: r.y, to: r.y + r.h } : { from: r.x, to: r.x + r.w };
        if (g.axis === "x") xs.push({ v: g.at, box: { x: g.at, y: span.from, w: 0, h: span.to - span.from } });
        else ys.push({ v: g.at, box: { x: span.from, y: g.at, w: span.to - span.from, h: 0 } });
      }
    if (shown("grids")) {
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      for (const n of Object.values(model().nodes)) {
        if (n.page !== ws.page || !Array.isArray(n.grids) || !n.grids.length) continue;
        const b = ws.box(n.id);
        if (!b || cx < b.x || cx > b.x + b.w || cy < b.y || cy > b.y + b.h) continue;
        const s = gridSnap(n.grids, b);
        for (const v of s.xs) xs.push({ v, box: { x: v, y: b.y, w: 0, h: b.h } });
        for (const v of s.ys) ys.push({ v, box: { x: b.x, y: v, w: b.w, h: 0 } });
      }
    }
    return { xs, ys };
  }

  // ------------------------------------------------------------------------------------------- drawing
  /** Layout grids and guides (under the tools' handles). */
  function drawAids(ctx, s) {
    const c = s.cam;
    const W = ctx.canvas.width / (ctx.getTransform().a || 1);
    const H = ctx.canvas.height / (ctx.getTransform().d || 1);
    const m = model();
    if (shown("grids")) {
      for (const n of Object.values(m.nodes)) {
        if (n.page !== ws.page || !Array.isArray(n.grids) || !n.grids.length || n.visible === false) continue;
        const b = ws.box(n.id);
        if (!b) continue;
        const sb = { x: toScreen(c, b.x, b.y).x, y: toScreen(c, b.x, b.y).y, w: b.w * c.zoom, h: b.h * c.zoom };
        if (sb.x > W || sb.y > H || sb.x + sb.w < 0 || sb.y + sb.h < 0) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(sb.x, sb.y, sb.w, sb.h);
        ctx.clip();
        for (const g of n.grids) {
          if (!g || g.visible === false) continue;
          ctx.fillStyle = g.color || "#ff3b3b1a";
          ctx.strokeStyle = g.color || "#ff3b3b1a";
          if (g.type === "grid") {
            if ((g.size || 0) * c.zoom < 4) continue;
            const l = gridLines(g, b);
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (const x of l.xs) {
              const px = Math.round(toScreen(c, x, 0).x) + 0.5;
              ctx.moveTo(px, sb.y);
              ctx.lineTo(px, sb.y + sb.h);
            }
            for (const y of l.ys) {
              const py = Math.round(toScreen(c, 0, y).y) + 0.5;
              ctx.moveTo(sb.x, py);
              ctx.lineTo(sb.x + sb.w, py);
            }
            ctx.stroke();
          } else for (const r of gridRects(g, b)) ctx.fillRect(toScreen(c, r.x, r.y).x, toScreen(c, r.x, r.y).y, r.w * c.zoom, r.h * c.zoom);
        }
        ctx.restore();
      }
    }
    if (!shown("guides") && !drag) return;
    ctx.lineWidth = 1;
    const line = (axis, at, from, to, color, dash = false) => {
      ctx.strokeStyle = color;
      ctx.setLineDash(dash ? [4, 3] : []);
      ctx.beginPath();
      if (axis === "x") {
        const x = Math.round(toScreen(c, at, 0).x) + 0.5;
        ctx.moveTo(x, from === undefined ? 0 : toScreen(c, 0, from).y);
        ctx.lineTo(x, to === undefined ? H : toScreen(c, 0, to).y);
      } else {
        const y = Math.round(toScreen(c, 0, at).y) + 0.5;
        ctx.moveTo(from === undefined ? 0 : toScreen(c, from, 0).x, y);
        ctx.lineTo(to === undefined ? W : toScreen(c, to, 0).x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };
    if (shown("guides"))
      for (const g of guides()) {
        if (drag && !drag.fresh && drag.owner === g.owner && drag.index === g.index) continue;
        const isHot = hot && hot.owner === g.owner && hot.index === g.index && hot.axis === g.axis;
        line(g.axis, g.at, g.from, g.to, GUIDE_COLOR);
        if (isHot) line(g.axis, g.at + 0.5 / c.zoom, g.from, g.to, GUIDE_COLOR);
      }
    if (drag && drag.at !== undefined) {
      line(drag.axis, drag.at, undefined, undefined, drag.over ? "#a1a1aa" : GUIDE_COLOR, !!drag.over);
      // the position in the owner's (or the frame under the pointer's) coordinates
      const o = origin();
      const label = drag.over ? t("Remove") : String(Math.round(drag.at - (drag.axis === "x" ? o.x : o.y)));
      ctx.font = FONT;
      const tw = ctx.measureText(label).width + 8;
      const sp = toScreen(c, drag.axis === "x" ? drag.at : 0, drag.axis === "y" ? drag.at : 0);
      const bx = drag.axis === "x" ? sp.x + 6 : RULER + 6;
      const by = drag.axis === "x" ? RULER + 6 : sp.y + 6;
      ctx.fillStyle = GUIDE_COLOR;
      ctx.fillRect(bx, by, tw, 15);
      ctx.fillStyle = "#ffffff";
      ctx.textBaseline = "middle";
      ctx.fillText(label, bx + 4, by + 8);
    }
  }

  /** The rulers (on top of everything). */
  function draw(ctx, s) {
    if (!shown("rulers")) return;
    theme ||= readTheme();
    const c = s.cam;
    const W = ctx.canvas.width / (ctx.getTransform().a || 1);
    const H = ctx.canvas.height / (ctx.getTransform().d || 1);
    const o = origin();
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, W, RULER);
    ctx.fillRect(0, 0, RULER, H);
    // the selection's range
    if (o.sel) {
      const a = toScreen(c, o.sel.x, o.sel.y);
      ctx.fillStyle = theme.accent + "33";
      ctx.fillRect(Math.max(RULER, a.x), 0, Math.max(1, o.sel.w * c.zoom), RULER);
      ctx.fillRect(0, Math.max(RULER, a.y), RULER, Math.max(1, o.sel.h * c.zoom));
    }
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER - 0.5);
    ctx.lineTo(W, RULER - 0.5);
    ctx.moveTo(RULER - 0.5, 0);
    ctx.lineTo(RULER - 0.5, H);
    ctx.stroke();
    ctx.font = FONT;
    ctx.fillStyle = theme.text;
    ctx.strokeStyle = theme.text;
    const w0 = toWorld(c, RULER, RULER);
    const w1 = toWorld(c, W, H);
    // top ruler
    const tx = rulerTicks(w0.x - o.x, w1.x - o.x, c.zoom);
    ctx.beginPath();
    ctx.textBaseline = "top";
    for (const v of tx.ticks) {
      const x = Math.round(toScreen(c, v + o.x, 0).x) + 0.5;
      ctx.moveTo(x, 4);
      ctx.lineTo(x, RULER);
      ctx.fillText(String(v), x + 3, 2);
      if (tx.minor) for (let k = tx.minor; k < tx.step - 1e-9; k += tx.minor) {
        const mx = Math.round(toScreen(c, v + o.x + k, 0).x) + 0.5;
        ctx.moveTo(mx, RULER - 4);
        ctx.lineTo(mx, RULER);
      }
    }
    ctx.stroke();
    // left ruler: labels rotated
    const ty = rulerTicks(w0.y - o.y, w1.y - o.y, c.zoom);
    ctx.beginPath();
    for (const v of ty.ticks) {
      const y = Math.round(toScreen(c, 0, v + o.y).y) + 0.5;
      ctx.moveTo(4, y);
      ctx.lineTo(RULER, y);
      if (ty.minor) for (let k = ty.minor; k < ty.step - 1e-9; k += ty.minor) {
        const my = Math.round(toScreen(c, 0, v + o.y + k).y) + 0.5;
        ctx.moveTo(RULER - 4, my);
        ctx.lineTo(RULER, my);
      }
      ctx.save();
      ctx.translate(2, y - 3);
      ctx.rotate(-Math.PI / 2);
      ctx.textBaseline = "top";
      ctx.fillText(String(v), 0, 0);
      ctx.restore();
    }
    ctx.stroke();
    // the selection's start and end values
    if (o.sel) {
      const a = toScreen(c, o.sel.x, o.sel.y);
      ctx.fillStyle = theme.accent;
      ctx.textBaseline = "top";
      const lx = [Math.round(o.sel.x - o.x), Math.round(o.sel.x + o.sel.w - o.x)];
      const ly = [Math.round(o.sel.y - o.y), Math.round(o.sel.y + o.sel.h - o.y)];
      const sx = [a.x, a.x + o.sel.w * c.zoom];
      const sy = [a.y, a.y + o.sel.h * c.zoom];
      for (let i = 0; i < 2; i++) {
        if (sx[i] > RULER) {
          const label = String(lx[i]);
          const tw = ctx.measureText(label).width;
          const x = i === 0 ? sx[i] - tw - 3 : sx[i] + 3;
          ctx.fillStyle = theme.bg;
          ctx.fillRect(x - 2, 1, tw + 4, RULER - 3);
          ctx.fillStyle = theme.accent;
          ctx.fillText(label, x, 4);
        }
        if (sy[i] > RULER) {
          const label = String(ly[i]);
          const tw = ctx.measureText(label).width;
          const y = i === 0 ? sy[i] - 3 : sy[i] + tw + 3;
          ctx.save();
          ctx.translate(2, y);
          ctx.rotate(-Math.PI / 2);
          ctx.fillStyle = theme.bg;
          ctx.fillRect(-2, -1, tw + 4, RULER - 3);
          ctx.fillStyle = theme.accent;
          ctx.fillText(label, 0, 2);
          ctx.restore();
        }
      }
    }
    // the corner
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, RULER, RULER);
  }

  function shownOn(kind) {
    if (!shown(kind)) toggle(kind);
  }
  function toggle(kind) {
    state[kind] = !shown(kind);
    ws.view.stage.classList.toggle("has-rulers", shown("rulers"));
    ws.requestDraw();
    ws.app?.emit?.("commands");
  }

  ws.view.stage.classList.toggle("has-rulers", shown("rulers"));
  return {
    draw,
    drawAids,
    down,
    move,
    up,
    hover,
    snapTargets,
    toggle,
    shown,
    get busy() {
      return !!drag;
    },
    themeChanged() {
      theme = null;
    },
    inRuler,
    /** Removes the guides of the selected top-level frames, or of the page and its frames. */
    clearGuides() {
      const m = model();
      const ops = [];
      const sel = ws.selection.map((id) => m.nodes[id]).filter((n) => n && (field(n, "guides") || []).length);
      if (sel.length) for (const n of sel) ops.push({ op: "node.update", id: n.id, set: { guides: [] } });
      else {
        if ((m.pages[ws.page]?.guides || []).length) ops.push({ op: "page.update", id: ws.page, set: { guides: [] } });
        for (const n of Object.values(m.nodes)) if (n.page === ws.page && (n.guides || []).length) ops.push({ op: "node.update", id: n.id, set: { guides: [] } });
      }
      if (!ops.length) return null;
      return ws.apply(ops.length === 1 ? ops[0] : { op: "batch", ops }, t("Clear guides"));
    },
  };
}

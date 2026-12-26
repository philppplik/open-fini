// Moving what is selected on a pixel layer (loaded on demand by the Move tool): the selected pixels leave a hole and
// travel with their outline; Alt leaves a copy instead. As long as the move is the newest undo step the pixels keep
// floating, so a second move or an arrow key does not cut out what they happen to cover now.
import { t as tr } from "../../i18n/index.js";
import { createCanvas, ctx2d } from "../../core/doc.js";
import { paintTarget, layerSpaceMask, commitPixelEdit, setMask, getMask } from "../../core/pixel.js";

const floats = new WeakMap(); // document state → the float of the newest undo step

function lift(app, copy) {
  const target = paintTarget(app, { create: false });
  const sel = layerSpaceMask(app, target);
  const { width: W, height: H } = target.canvas;
  const cut = (operation) => {
    const c = createCanvas(W, H);
    const g = ctx2d(c);
    g.drawImage(target.canvas, 0, 0);
    if (operation) {
      g.globalCompositeOperation = operation;
      g.drawImage(sel, 0, 0);
    }
    return c;
  };
  // the selection's box in layer pixels
  const b = getMask(app).bounds(1);
  const v = target.inv;
  const xs = [], ys = [];
  for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
    xs.push(v[0] * x + v[2] * y + v[4]);
    ys.push(v[1] * x + v[3] * y + v[5]);
  }
  const box = { x: Math.floor(Math.min(...xs)) - 1, y: Math.floor(Math.min(...ys)) - 1, r: Math.ceil(Math.max(...xs)) + 1, b: Math.ceil(Math.max(...ys)) + 1 };
  return { node: target.node, target, rest: cut(copy ? null : "destination-out"), piece: cut("destination-in"), mask: getMask(app).clone(), box, at: [0, 0] };
}

/** Starts a move (`key`: with the arrow keys, quick presses are one undo step); null when the layer is locked (after a message). */
export function beginFloat(app, { copy = false, key = false } = {}) {
  const st = app.state;
  if (app.activeNode.locked) {
    app.toast(tr("This layer is locked."), "warning");
    return null;
  }
  const { history } = app.doc;
  const old = floats.get(st);
  const f = old && !copy && old.entry === history.entries[history.index - 1] && old.node === app.activeNode ? old : lift(app, copy);
  const { target: t, rest, piece, box } = f;
  const from = f.at;
  let to = from;
  const draw = ([x, y]) => {
    t.ctx.save();
    t.ctx.setTransform(1, 0, 0, 1, 0, 0);
    t.ctx.globalCompositeOperation = "copy";
    t.ctx.drawImage(rest, 0, 0);
    t.ctx.globalCompositeOperation = "source-over";
    t.ctx.drawImage(piece, x, y);
    t.ctx.restore();
    app.doc.touch(t.node);
    app.requestRender();
  };
  /** Whole layer pixels as page units: the outline goes exactly where the pixels go. */
  const page = ([x, y]) => [t.world[0] * x + t.world[2] * y, t.world[1] * x + t.world[3] * y];
  return {
    move(dx, dy) {
      to = [from[0] + Math.round(t.inv[0] * dx + t.inv[2] * dy), from[1] + Math.round(t.inv[1] * dx + t.inv[3] * dy)];
      const [a, b] = [page(to), page(from)];
      st.maskShift = [a[0] - b[0], a[1] - b[1]];
      draw(to);
      app.requestOverlay();
    },
    end() {
      st.maskShift = null;
      if (to[0] === from[0] && to[1] === from[1]) return app.requestOverlay();
      const { width: W, height: H } = t.canvas;
      const x = Math.max(0, box.x + Math.min(0, from[0], to[0])), y = Math.max(0, box.y + Math.min(0, from[1], to[1]));
      const w = Math.min(W, box.r + Math.max(0, from[0], to[0])) - x, h = Math.min(H, box.b + Math.max(0, from[1], to[1])) - y;
      app.doc.tx("Move Selected Pixels", () => {
        if (w > 0 && h > 0) {
          draw(from);
          // a fresh lift of a copy shows the untouched layer first
          const before = t.ctx.getImageData(x, y, w, h);
          draw(to);
          commitPixelEdit(app, t, { x, y, before, after: t.ctx.getImageData(x, y, w, h) });
        }
        const mask = f.mask.clone();
        const [dx, dy] = page(to);
        mask.translate(Math.round(dx), Math.round(dy));
        setMask(app, mask);
      }, key ? { coalesce: "float" } : {});
      f.at = to;
      f.entry = history.entries[history.index - 1];
      floats.set(st, f);
    },
    cancel() {
      st.maskShift = null;
      draw(from);
      app.requestOverlay();
    },
  };
}

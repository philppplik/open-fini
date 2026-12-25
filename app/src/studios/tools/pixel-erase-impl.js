// Magic Eraser: one click erases the pixels of the active pixel layer that are similar to the clicked color
// (contiguous or everywhere). One history step; respects the pixel selection and layer locks. Loaded on demand, see
// lazy-pixel-tool.js. Core logic: engine/pixel/selection.js magicWand().
import { t as tr } from "../../i18n/index.js";
import { paintTarget, toLayer, layerSpaceMask, commitPixelEdit } from "../../core/pixel.js";
import { ctx2d } from "../../core/doc.js";
import { magicWand } from "../../engine/pixel/index.js";
import { PixelToolImpl } from "./lazy-pixel-tool.js";

export class MagicEraserImpl extends PixelToolImpl {
  pointerDown(e) {
    const app = this.app;
    const t = paintTarget(app);
    if (!t) return app.toast("Select a pixel layer first.", "warning");
    if (t.locked) return app.toast(tr("This layer is locked."), "warning");
    const [lx, ly] = toLayer(t, e.x, e.y);
    const W = t.canvas.width, H = t.canvas.height;
    if (lx < 0 || ly < 0 || lx >= W || ly >= H) return;
    const before = t.ctx.getImageData(0, 0, W, H);
    const after = new ImageData(new Uint8ClampedArray(before.data), W, H);
    const mask = magicWand(after, Math.floor(lx), Math.floor(ly), { tolerance: this.opts.tolerance, contiguous: this.opts.contiguous, antialias: true });
    const sel = layerSpaceMask(app, t);
    const selData = sel ? ctx2d(sel).getImageData(0, 0, W, H).data : null;
    let changed = false;
    for (let i = 0; i < W * H; i++) {
      let m = mask.data[i] / 255;
      if (!m) continue;
      if (selData) m *= selData[i * 4 + 3] / 255;
      const a = after.data[i * 4 + 3];
      const n = Math.round(a * (1 - m * this.opts.opacity));
      if (n !== a) {
        after.data[i * 4 + 3] = n;
        changed = true;
      }
    }
    if (!changed) return;
    t.ctx.putImageData(after, 0, 0);
    commitPixelEdit(app, t, { x: 0, y: 0, before, after }, "Magic Eraser");
    app.doc.touch(t.node);
    app.requestRender();
  }
}

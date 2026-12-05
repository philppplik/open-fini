// Mesh Gradient tool shell: registration data only (eager, tiny). The interaction lives in mesh-impl.js and the
// rasterizer in engine/paint/mesh-gradient.js; both load on first activation (docs/studios.md ▸ Mesh gradients).
import { Tool } from "../../core/tool.js";

export class MeshGradientTool extends Tool {
  static id = "mesh-gradient";
  static label = "Mesh Gradient";
  static icon = "of:grad-mesh";
  static shortcut = "U";
  static studios = ["vector", "layout"];
  static group = "paint";
  cursor = "crosshair";
  impl = null;

  activate() {
    this.app.cv?.setCursor(this.cursor);
    import("./mesh-impl.js").then((m) => {
      if (this.app.tool !== this) return;
      this.impl = new m.VectorMeshImpl(this.app, this);
      this.app.emit("contextbar");
      this.app.requestOverlay();
    });
  }
  deactivate() {
    this.impl?.cancel();
    this.impl = null;
  }
  cancel() {
    this.impl?.cancel();
  }
  refresh() {
    this.impl?.refresh();
  }
  hover(e) {
    this.impl?.hover(e);
  }
  pointerDown(e) {
    this.impl?.pointerDown(e);
  }
  pointerMove(e) {
    this.impl?.pointerMove(e);
  }
  pointerUp(e) {
    this.impl?.pointerUp(e);
  }
  keyDown(e) {
    return this.impl?.keyDown(e) || false;
  }
  overlay(ctx) {
    this.impl?.overlay(ctx);
  }
  contextBar() {
    return this.impl?.contextBar() || null;
  }
}

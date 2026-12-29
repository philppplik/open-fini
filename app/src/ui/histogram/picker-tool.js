// A one-shot sampling tool used by the Levels / Curves eyedroppers: the next click on the canvas calls `cfg.onPick`.
import { N_, t as tr } from "../../i18n/index.js";
import { Tool } from "../../core/tool.js";

export class AdjustPickerTool extends Tool {
  static id = "adjust-picker";
  static label = N_("Sample Image");
  static icon = "eyedropper";
  static shortcut = "";
  static studios = ["pixel", "vector", "layout"];
  cursor = "crosshair";
  cfg = null;
  back = null;
  from = null; // where a drag began

  /** Starts sampling. cfg: { label, sample(e) → [r,g,b]|null, onPick(rgb, e), onDrag?(up, final), onEnd?() } */
  static begin(app, cfg) {
    const prev = app.tool?.id === AdjustPickerTool.id ? app.tool.back : app.tool?.id;
    app.setTool(AdjustPickerTool.id);
    const t = app.tool;
    t.cfg?.onEnd?.();
    t.cfg = cfg;
    t.back = prev || "move";
    app.status(tr("{label} — click the image (Esc to cancel)", { label: tr(cfg.label) }));
    app.cv?.setCursor("crosshair");
  }

  end() {
    const cfg = this.cfg;
    this.cfg = null;
    cfg?.onEnd?.();
    this.app.status("");
    if (this.app.tool === this) this.app.setTool(this.back || "move");
  }
  activate() {
    this.app.cv?.setCursor("crosshair");
  }
  pointerDown(e) {
    if (!this.cfg) return this.end();
    const rgb = this.cfg.sample(e);
    if (rgb) this.cfg.onPick(rgb, e);
    if (rgb && this.cfg.onDrag) this.from = e.sy;
    else this.end();
  }
  pointerMove(e) {
    if (this.from != null) this.cfg?.onDrag(this.from - e.sy, false);
  }
  pointerUp(e) {
    if (this.from == null) return;
    this.cfg?.onDrag(this.from - e.sy, true);
    this.from = null;
    this.end();
  }
  keyDown(ev) {
    if (ev.key !== "Escape") return false;
    this.end();
    return true;
  }
  cancel() {
    this.from = null;
    const cfg = this.cfg;
    this.cfg = null;
    cfg?.onEnd?.();
  }
}

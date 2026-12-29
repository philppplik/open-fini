// Liquify tool shell (the distortion itself is in pixel-liquify-impl.js, on demand); the Crop tool lives in pixel-crop.js.
import { N_ } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { button, withoutPill } from "../../ui/controls.js";
import { LazyPixelTool } from "./lazy-pixel-tool.js";
import { brushBar } from "./pixel-paint.js";
import { CropTool } from "./pixel-crop.js";

export class LiquifyTool extends LazyPixelTool {
  static impl = "LiquifyImpl";
  static keys = ["Enter", "Escape"];
  static id = "liquify";
  static label = "Liquify";
  static icon = "of:liquify";
  static shortcut = "Q";
  static options = [
    { key: "mode", label: "Mode", type: "select", default: "push", options: [{ value: "push", label: "Push" }, { value: "twirl-cw", label: N_("Twirl clockwise") }, { value: "twirl-ccw", label: N_("Twirl counter-clockwise") }, { value: "pinch", label: N_("Pinch") }, { value: "bloat", label: N_("Bloat") }, { value: "reconstruct", label: N_("Reconstruct") }] },
    { key: "strength", label: "Strength", type: "range", min: 0.05, max: 1, step: 0.01, default: 0.6 },
  ];
  cursor = "none";
  contextBar() {
    return h("div.of-row.of-inline", brushBar(this.app, { opacity: false, flow: false, hardness: false }), ...withoutPill(this.app, () => [button("Apply", () => this.impl?.commit(), { variant: "primary" }), button("Reset", () => this.impl?.reset())]));
  }
  pillState() {
    return this.impl?.pillState() || null;
  }
  pillAction(id) {
    this.impl?.pillAction(id);
  }
}

export const PIXEL_MISC_TOOLS = [CropTool, LiquifyTool];

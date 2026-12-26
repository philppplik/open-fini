// Pixel selection tools (shells: the selecting itself is in pixel-select-impl.js, on demand) and the marching-ants overlay.
import { N_ } from "../../i18n/index.js";
import { LazyPixelTool } from "./lazy-pixel-tool.js";

const MODE_OPTION = {
  key: "mode",
  label: "Mode",
  type: "select",
  default: "replace",
  options: [
    { value: "replace", label: N_("New selection") },
    { value: "add", label: N_("Add (Shift)") },
    { value: "subtract", label: N_("Subtract (Alt)") },
    { value: "intersect", label: N_("Intersect (Shift+Alt)") },
  ],
};
const FEATHER_OPTION = { key: "feather", label: "Feather", type: "range", min: 0, max: 100, step: 1, unit: "px", default: 0 };

class SelectTool extends LazyPixelTool {
  static group = "select";
  cursor = "crosshair";
}

class ShapeSelect extends SelectTool {
  static impl = "ShapeSelectImpl";
  static options = [MODE_OPTION, FEATHER_OPTION];
  ellipse = false;
}

export class MarqueeTool extends ShapeSelect {
  static id = "marquee";
  static label = "Rectangular Marquee";
  static icon = "of:marquee";
  static shortcut = "M";
}
export class EllipseMarqueeTool extends ShapeSelect {
  static id = "marquee-ellipse";
  static label = "Elliptical Marquee";
  static icon = "of:marquee-ellipse";
  static shortcut = "M";
  ellipse = true;
}

export class LassoTool extends SelectTool {
  static impl = "LassoImpl";
  static id = "lasso";
  static label = "Freehand Lasso";
  static icon = "of:lasso";
  static shortcut = "L";
  static options = [MODE_OPTION, FEATHER_OPTION];
}

export class PolyLassoTool extends SelectTool {
  static impl = "PolyLassoImpl";
  static sessionKeys = ["Enter", "Escape", "Backspace"];
  static id = "poly-lasso";
  static label = "Polygonal Lasso";
  static icon = "of:poly-lasso";
  static shortcut = "L";
  static options = [MODE_OPTION, FEATHER_OPTION];
}

export class WandTool extends SelectTool {
  static impl = "WandImpl";
  static id = "wand";
  static label = "Magic Wand";
  static icon = "of:wand";
  static shortcut = "W";
  static options = [
    MODE_OPTION,
    { key: "tolerance", label: "Tolerance", type: "int", min: 0, max: 255, step: 1, default: 32 },
    { key: "contiguous", label: "Contiguous", type: "bool", default: true },
    { key: "sample", label: N_("Sample"), type: "select", default: "layer", options: [{ value: "layer", label: N_("Active layer") }, { value: "merged", label: N_("All layers") }] },
    FEATHER_OPTION,
  ];
}

export class ColorRangeTool extends SelectTool {
  static impl = "ColorRangeImpl";
  static id = "color-range";
  static label = "Color Range";
  static icon = "of:color-range";
  static shortcut = "W";
  static options = [
    MODE_OPTION,
    { key: "tolerance", label: "Range", type: "int", min: 0, max: 255, step: 1, default: 40 },
    { key: "fuzziness", label: "Softness", type: "range", min: 0, max: 100, step: 1, unit: "%", default: 30 },
    { key: "size", label: N_("Sample Size"), type: "select", default: "1", options: [{ value: "1", label: "Point" }, { value: "3", label: N_("3 × 3 average") }, { value: "5", label: N_("5 × 5 average") }, { value: "11", label: N_("11 × 11 average") }] },
    { key: "sample", label: N_("Sample"), type: "select", default: "merged", options: [{ value: "merged", label: N_("All layers") }, { value: "layer", label: N_("Active layer") }] },
    { key: "invert", label: "Invert", type: "bool", default: false },
    FEATHER_OPTION,
  ];
}

// ------------------------------------------------------------------ marching ants

export function installAnts(app) {
  let timer = 0;
  const contoursFor = (st) => {
    if (st._ants && st._ants.rev === st.maskRev && st._ants.m === st.pixelMask) return st._ants.list;
    const list = st.pixelMask.toContours({ simplify: 0.6 });
    st._ants = { rev: st.maskRev, m: st.pixelMask, list };
    return list;
  };
  app.on("overlay-pixel", (ctx) => {
    const st = app.state;
    if (!st?.pixelMask) return;
    const view = st.view;
    const page = st.page;
    const list = contoursFor(st);
    const [mx, my] = st.maskShift || [0, 0]; // while the selection is being moved
    const off = (performance.now() / 70) % 8;
    ctx.save();
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const c of list) {
      const p = c.points;
      for (let i = 0; i < p.length; i += 2) {
        const [x, y] = view.toScreen(p[i] + page.x + mx, p[i + 1] + page.y + my);
        if (i) ctx.lineTo(Math.round(x) + 0.5, Math.round(y) + 0.5);
        else ctx.moveTo(Math.round(x) + 0.5, Math.round(y) + 0.5);
      }
      ctx.closePath();
    }
    ctx.strokeStyle = "#fff";
    ctx.setLineDash([]);
    ctx.stroke();
    ctx.strokeStyle = "#000";
    ctx.setLineDash([4, 4]);
    ctx.lineDashOffset = -off;
    ctx.stroke();
    ctx.restore();
  });
  const tick = () => {
    if (app.state?.pixelMask && app.studio === "pixel") app.requestOverlay();
  };
  timer = setInterval(tick, 110);
  return () => clearInterval(timer);
}

export const PIXEL_SELECT_TOOLS = [MarqueeTool, EllipseMarqueeTool, LassoTool, PolyLassoTool, WandTool, ColorRangeTool];

// Magic Eraser tool shell; the erasing itself is in pixel-erase-impl.js (on demand).
import { LazyPixelTool } from "./lazy-pixel-tool.js";
import { N_ } from "../../i18n/index.js";

export class MagicEraserTool extends LazyPixelTool {
  static impl = "MagicEraserImpl";
  static id = "magic-eraser";
  static label = "Magic Eraser";
  static icon = "eraser";
  static shortcut = "E";
  static options = [
    { key: "tolerance", label: N_("Tolerance"), type: "int", min: 0, max: 255, step: 1, default: 32 },
    { key: "contiguous", label: N_("Contiguous"), type: "bool", default: true },
    { key: "opacity", label: N_("Opacity"), type: "range", min: 0.05, max: 1, step: 0.01, default: 1 },
  ];
  cursor = "crosshair";
}

export const PIXEL_ERASE_TOOLS = [MagicEraserTool];

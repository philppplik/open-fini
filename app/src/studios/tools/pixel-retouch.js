// Retouching tools: Clone, Heal, Spot Heal, Red Eye, Smudge, Blur, Sharpen, Dodge, Burn and Sponge. Shells: the retouching
// itself is in pixel-retouch-impl.js (on demand).
import { t, N_ } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { LazyPixelTool } from "./lazy-pixel-tool.js";
import { brushBar } from "./pixel-paint.js";

class RetouchBase extends LazyPixelTool {
  cursor = "none";
  contextBar() {
    return brushBar(this.app, { opacity: false, flow: false });
  }
}

/** Clone and Heal share the "Alt-click to set a source" workflow. */
class SourceTool extends RetouchBase {
  static options = [{ key: "aligned", label: N_("Aligned"), type: "bool", default: true }, { key: "opacity", label: "Opacity", type: "range", min: 0.05, max: 1, step: 0.01, default: 1 }];
  contextBar() {
    return h("div.of-row.of-inline", super.contextBar(), h("span.of-hint", t("Alt-click to set the source")));
  }
}

export class CloneTool extends SourceTool {
  static impl = "CloneImpl";
  static id = "clone";
  static label = "Clone Stamp";
  static icon = "of:clone";
  static shortcut = "S";
  static group = "retouch";
}

export class HealTool extends SourceTool {
  static impl = "HealImpl";
  static id = "heal";
  static label = "Healing Brush";
  static icon = "bandaid";
  static shortcut = "S";
  static group = "retouch";
}

export class SpotHealTool extends RetouchBase {
  static impl = "SpotHealImpl";
  static id = "spot-heal";
  static label = "Spot Healing";
  static icon = "bandaid-fill";
  static shortcut = "J";
  static group = "retouch";
}

export class RedEyeTool extends RetouchBase {
  static impl = "RedEyeImpl";
  static id = "redeye";
  static label = N_("Red Eye Removal");
  static icon = "eye";
  static shortcut = "R";
  static group = "retouch";
  static options = [{ key: "threshold", label: N_("Sensitivity"), type: "int", min: 10, max: 150, step: 1, default: 50 }];
}

export class SmudgeTool extends RetouchBase {
  static impl = "SmudgeImpl";
  static id = "smudge";
  static label = "Smudge";
  static icon = "of:smudge";
  static shortcut = "O";
  static group = "blur";
  static options = [{ key: "strength", label: "Strength", type: "range", min: 0.05, max: 1, step: 0.01, default: 0.6 }];
}

export class BlurTool extends RetouchBase {
  static impl = "BlurImpl";
  static id = "blur";
  static label = "Blur";
  static icon = "droplet";
  static shortcut = "O";
  static group = "blur";
  static options = [{ key: "strength", label: "Strength", type: "range", min: 0.05, max: 1, step: 0.01, default: 0.5 }];
}

export class SharpenTool extends RetouchBase {
  static impl = "SharpenImpl";
  static id = "sharpen";
  static label = "Sharpen";
  static icon = "triangle";
  static shortcut = "O";
  static group = "blur";
  static options = [{ key: "strength", label: "Strength", type: "range", min: 0.05, max: 1, step: 0.01, default: 0.5 }];
}

const TONE_OPTIONS = [
  { key: "range", label: "Range", type: "select", default: "midtones", options: [{ value: "shadows", label: "Shadows" }, { value: "midtones", label: "Midtones" }, { value: "highlights", label: "Highlights" }] },
  { key: "exposure", label: "Exposure", type: "range", min: 0.02, max: 1, step: 0.01, default: 0.25 },
];

export class DodgeTool extends RetouchBase {
  static impl = "DodgeBurnImpl";
  static id = "dodge";
  static label = "Dodge";
  static icon = "sun";
  static shortcut = "D";
  static group = "tone";
  static options = TONE_OPTIONS;
}

export class BurnTool extends RetouchBase {
  static impl = "DodgeBurnImpl";
  static id = "burn";
  static label = "Burn";
  static icon = "moon";
  static shortcut = "D";
  static group = "tone";
  static options = TONE_OPTIONS;
}

export class SpongeTool extends RetouchBase {
  static impl = "SpongeImpl";
  static id = "sponge";
  static label = "Sponge";
  static icon = "droplet-half";
  static shortcut = "D";
  static group = "tone";
  static options = [
    { key: "mode", label: "Mode", type: "select", default: "desaturate", options: [{ value: "desaturate", label: N_("Desaturate") }, { value: "saturate", label: N_("Saturate") }] },
    { key: "flow", label: N_("Flow"), type: "range", min: 0.05, max: 1, step: 0.01, default: 0.4 },
  ];
}

export const PIXEL_RETOUCH_TOOLS = [CloneTool, HealTool, SpotHealTool, RedEyeTool, SmudgeTool, BlurTool, SharpenTool, DodgeTool, BurnTool, SpongeTool];

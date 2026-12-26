// Names of the easing presets (scene/keyframes.js ▸ EASING_PRESETS) as the inspector, the graph editor and the
// keyframe menus of every studio show them.
import { N_ } from "../i18n/index.js";

/** Curves of motion design beyond the presets, stored as Bezier values: [label, [x1, y1, x2, y2]]. */
export const EASE_CURVES = [
  [N_("Glide out"), [0.16, 1, 0.3, 1]],
  [N_("Soft out"), [0.33, 1, 0.68, 1]],
  [N_("Accelerate"), [0.7, 0, 0.84, 0]],
  [N_("Glide in and out"), [0.76, 0, 0.24, 1]],
  [N_("Sway"), [0.37, 0, 0.63, 1]],
  [N_("Snap"), [0.2, 1.3, 0.4, 1]],
  [N_("Overshoot strongly"), [0.34, 1.9, 0.5, 1]],
  [N_("Wind up"), [0.6, -0.4, 0.7, 0.2]],
];

export const EASE_LABEL = { linear: N_("Linear"), easyEase: N_("Easy ease"), easyEaseIn: N_("Easy ease in"), easyEaseOut: N_("Easy ease out"), ease: N_("Ease"), easeIn: N_("Ease in"), easeOut: N_("Ease out"), easeInOut: N_("Ease in and out"), back: N_("Overshoot"), bounce: N_("Bounce"), elastic: N_("Elastic"), hold: N_("Hold") };

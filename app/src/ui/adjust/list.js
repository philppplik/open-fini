// The adjustments and filters by task. The first ones of a task are always in sight, the others behind "All".
import { N_ } from "../../i18n/index.js";

export const TASKS = [
  { id: "light", label: N_("Light"), show: ["brightness-contrast", "levels", "curves", "shadows-highlights"], more: ["exposure", "tone-mapping", "develop"] },
  { id: "color", label: N_("Color"), show: ["white-balance", "hsl", "color-balance", "black-white"], more: ["vibrance", "selective-color", "channel-mixer", "photo-filter", "gradient-map", "recolor", "invert", "threshold", "posterize"] },
  { id: "detail", label: N_("Detail"), show: ["sharpen", "denoise", "gaussian-blur"], more: ["unsharp-mask", "clarity", "high-pass", "defocus", "motion-blur", "radial-blur", "zoom-blur", "box-blur", "tilt-shift", "median", "noise-add"] },
  { id: "effects", label: N_("Effects"), show: ["vignette"], more: ["bloom", "halftone", "pixelate", "oil-paint", "emboss", "edge-detect", "glitch"] },
];

const ICONS = {
  "brightness-contrast": "sun", levels: "bar-chart", curves: "graph-up", "shadows-highlights": "circle-half", exposure: "sunrise", "tone-mapping": "image-alt", develop: "sliders",
  "white-balance": "sunset", hsl: "palette", "color-balance": "intersect", "black-white": "circle-half", vibrance: "droplet-half", "selective-color": "eyedropper", invert: "circle-half",
  sharpen: "triangle", denoise: "grid-3x3-gap", "gaussian-blur": "droplet", vignette: "record",
};
const BY_TASK = { light: "sun", color: "palette", detail: "triangle", effects: "stars" };
export const iconOf = (id) => ICONS[id] || BY_TASK[TASKS.find((k) => k.more.includes(id))?.id] || "stars";

const SHORT = { hsl: N_("Hue / Saturation") };
/** The name in the panel: long ones would be cut off. */
export const shortName = (eff) => SHORT[eff.id] || eff.label;

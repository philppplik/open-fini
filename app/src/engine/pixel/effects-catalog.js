// Ids and names of the pixel effects for the menus, which are built synchronously and must not load the engine.
// The effects themselves are in adjustments.js, filters.js and develop.js; tests/pixel/registry.test.js keeps both equal.
const LIST = {
  adjustment: {
    Tone: { "brightness-contrast": "Brightness / Contrast", levels: "Levels", curves: "Curves", exposure: "Exposure", "shadows-highlights": "Shadows / Highlights" },
    Color: {
      hsl: "Hue / Saturation / Lightness", vibrance: "Vibrance", "white-balance": "White Balance", "color-balance": "Color Balance", "black-white": "Black & White",
      "channel-mixer": "Channel Mixer", invert: "Invert", threshold: "Threshold", posterize: "Posterize", "gradient-map": "Gradient Map",
      "photo-filter": "Photo Filter", "selective-color": "Selective Color", recolor: "Recolor",
    },
  },
  filter: {
    Blur: {
      "gaussian-blur": "Gaussian Blur", "box-blur": "Box Blur", "motion-blur": "Motion Blur", "radial-blur": "Radial Blur", "zoom-blur": "Zoom Blur",
      defocus: "Lens Blur (Defocus)", "tilt-shift": "Tilt-Shift",
    },
    Sharpen: { "unsharp-mask": "Unsharp Mask", sharpen: "Sharpen", clarity: "Clarity", "high-pass": "High Pass" },
    Noise: { median: "Median", "noise-add": "Add Noise", denoise: "Reduce Noise" },
    Stylize: { pixelate: "Pixelate", emboss: "Emboss", "edge-detect": "Find Edges", "oil-paint": "Oil Paint", halftone: "Halftone" },
    Light: { vignette: "Vignette", bloom: "Bloom" },
    Distort: { glitch: "Glitch" },
  },
  develop: { Develop: { develop: "Develop", "tone-mapping": "Tone Mapping" } },
};

/** Effects of one kind grouped by category, in menu order: Map(category → { kind, id, label }[]). */
export function effectMenu(kind) {
  return new Map(Object.entries(LIST[kind]).map(([category, list]) => [category, Object.entries(list).map(([id, label]) => ({ kind, id, label }))]));
}

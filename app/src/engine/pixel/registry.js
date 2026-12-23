// On-demand access to the pixel engine. The engine (engine/pixel/index.js: adjustments, live filters, develop,
// selections, retouching) is about 40 KiB gzip and is not start-up code: it loads when a document contains
// adjustment layers (core/ofini.js awaits it before the document opens), with the first Pixel tool, before an export
// and otherwise when the app is idle after start (main.js). Renderers look effects up here because they are synchronous.
//
// The engine registers itself when it is evaluated, so code that imports engine/pixel/index.js directly (panels, the
// assistant's tools) makes its effects available to the renderer too.

let lookup = null;
let engine = null;
let loading = null;

/** Called by engine/pixel/index.js. */
export function registerEffects(getEffect) {
  lookup = getEffect;
}

/** True once `getEffect` can answer; until then a display list with adjustments must not be painted. */
export const effectsReady = () => !!lookup;

/** The effect module for `kind` and `id`; null when it is unknown or the engine is not loaded yet. */
export const getEffect = (kind, id) => (lookup ? lookup(kind, id) : null);

/** Loads the pixel engine; resolves with the module. A failed load can be tried again. */
export function loadPixelEngine() {
  return (loading ||= import("./index.js").then(
    (m) => (engine = m),
    (err) => {
      loading = null;
      throw err;
    },
  ));
}

/** The loaded engine module or null (synchronous callers fall back to `loadPixelEngine`). */
export const pixelEngineNow = () => engine;

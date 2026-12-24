// Depth clears that every graphics driver carries out (docs/world-studio.md ▸ When something goes wrong).
//
// The fault this prevents: on WebGL 2 over Direct3D 11 with a Qualcomm Adreno graphics unit, a clear of a whole depth
// buffer can leave the driver's coarse depth (one value per 8 × 8 pixels) as it was. The next drawing is then tested
// against the picture before it and loses blocks of pixels: a few at edges, half of the picture after a camera cut.
// Once a page is in that state it stays there. three.js and the page issue the right calls; a clear that covers only
// part of the buffer is drawn like geometry and brings the coarse depth up to date, so the buffer is cleared in two
// parts. A `gl.flush()` between passes, `gl.finish()` around the quads and full uniform uploads do not help.
//
//   needsDrawnClears(gl) → boolean      `gl`: the WebGL 2 facts of probe() (backend.js)
//   drawnDepthClears(gl, on)            → true when this changed something; `on` can change at any time
const contexts = new WeakMap(); // gl → { on, scissor, box }
const ALL = 32767; // wider than any render target

export const needsDrawnClears = (gl) => /adreno|qualcomm/i.test(`${gl?.renderer} ${gl?.vendor}`) && /direct3d ?11|d3d11/i.test(`${gl?.renderer}`);

export function drawnDepthClears(gl, on = true) {
  const known = contexts.get(gl);
  if (known) {
    const changed = known.on !== on;
    Object.assign(known, { on, scissor: false, box: null }); // also after a restored context
    return changed;
  }
  const self = { on, scissor: false, box: null };
  contexts.set(gl, self);
  const own = (name, make) => (gl[name] = make(gl[name].bind(gl)));
  own("enable", (f) => (cap) => (cap === gl.SCISSOR_TEST && (self.scissor = true), f(cap)));
  own("disable", (f) => (cap) => (cap === gl.SCISSOR_TEST && (self.scissor = false), f(cap)));
  own("scissor", (f) => (...b) => ((self.box = b), f(...b)));
  const inParts = (clear) => {
    if (!self.on || self.scissor) return clear();
    const before = self.box;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, ALL);
    clear();
    gl.scissor(1, 0, ALL, ALL);
    clear();
    gl.disable(gl.SCISSOR_TEST);
    if (before) gl.scissor(...before);
  };
  own("clear", (f) => (mask) => {
    const depth = mask & (gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    if (mask & ~depth || !depth) f(mask & ~depth);
    if (depth) inParts(() => f(depth));
  });
  own("clearBufferfv", (f) => (...a) => (a[0] === gl.DEPTH ? inParts(() => f(...a)) : f(...a)));
  own("clearBufferfi", (f) => (...a) => inParts(() => f(...a)));
  return on;
}

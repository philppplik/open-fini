// Browser side of resilience.test.js: runs one case (?case=…&backend=…) with the real renderer and a fault made on
// purpose, and reports through window.__result.
import { starterModel } from "../../../app/src/world/template.js";
import { apply } from "../../../app/src/engine/world/ops.js";
import { createOffline } from "../../../app/src/world/render/offline.js";
import { drawnDepthClears } from "../../../app/src/world/render/depth-clear.js";

const q = new URLSearchParams(location.search);
const preference = q.get("backend") || "webgl2";
const W = 320;
const H = 180;

// every WebGL 2 context of the page, to break them on purpose
const contexts = [];
const getContext = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
  const gl = getContext.call(this, type, ...rest);
  if (type === "webgl2" && gl && !contexts.includes(gl)) contexts.push(gl);
  return gl;
};

/** A turning box, moving shadows and a camera cut at two seconds. */
export function film() {
  let k = 0;
  const m = starterModel({ starter: "studio", random: () => (++k * 0.618034) % 1 });
  const scene = Object.keys(m.scenes)[0];
  const box = Object.values(m.nodes).find((n) => n.type === "mesh" && /box/i.test(n.name));
  return apply(m, { op: "batch", ops: [
    { op: "node.create", id: "ncam2", type: "camera", scene, fields: { name: "Camera 2", xf: { p: [-3, 1.5, 3], r: [-14, -45, 0], s: [1, 1, 1], ro: "YXZ" } } },
    { op: "node.update", id: box.id, set: { anim: { "xf.r.1": { kf: [{ t: 0, v: 0, e: "linear" }, { t: 4, v: 360 }] }, "xf.p.1": { kf: [{ t: 0, v: 0.5 }, { t: 2, v: 1.2 }, { t: 4, v: 0.5 }] } } } },
    { op: "timeline.update", set: { start: 0, end: 4, fps: 30, markers: [{ id: "k1", t: 2, name: "cut", camera: "ncam2" }] } },
  ] }).model;
}

/** How many values differ by more than one step of 255. */
export function off(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1) n++;
  return n;
}

/** The fault of the graphics driver (depth-clear.js) at will: whole depth clears do nothing while it is on. */
let deaf = false;
{
  const P = WebGL2RenderingContext.prototype;
  const { clear, clearBufferfv, clearBufferfi } = P;
  const lost = (gl) => deaf && !gl.isEnabled(gl.SCISSOR_TEST);
  P.clear = function (mask) {
    return clear.call(this, lost(this) ? mask & ~this.DEPTH_BUFFER_BIT : mask);
  };
  P.clearBufferfv = function (...a) {
    return a[0] === this.DEPTH && lost(this) ? undefined : clearBufferfv.apply(this, a);
  };
  P.clearBufferfi = function (...a) {
    return lost(this) ? undefined : clearBufferfi.apply(this, a);
  };
}

const MOMENTS = [0, 3.9, 0.5, 2, 1.9, 0, 3];
const cases = {
  /** Frames after a cut with and without the sure clears, while whole depth clears do nothing. */
  async depth() {
    const model = film();
    const r = await createOffline({ preference });
    const shot = async (t) => (await r.frame({ model, t, width: W, height: H, samples: 4 })).data;
    const right = [];
    for (const t of MOMENTS) right.push(await shot(t));
    const wrong = async () => {
      const out = [];
      for (const [i, t] of MOMENTS.entries()) out.push(off(await shot(t), right[i]));
      return out;
    };
    const clears = (on) => contexts.filter((gl) => !gl.isContextLost()).forEach((gl) => drawnDepthClears(gl, on));
    deaf = true;
    clears(false);
    const without = await wrong();
    clears(true);
    await shot(0);
    const withFix = await wrong();
    return { without, withFix };
  },
};

cases[q.get("case")]().then(
  (r) => (window.__result = r),
  (err) => (window.__result = { error: String(err?.code || err?.stack || err) }),
);

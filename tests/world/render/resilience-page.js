// Browser side of resilience.test.js: runs one case (?case=…&backend=…) with the real renderer and a fault made on
// purpose, and reports through window.__result.
import { starterModel } from "../../../app/src/world/template.js";
import { apply } from "../../../app/src/engine/world/ops.js";
import { createOffline } from "../../../app/src/world/render/offline.js";
import { createSteady } from "../../../app/src/world/render/steady.js";
import { renderVideo } from "../../../app/src/world/render-out.js";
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

// the same for WebGPU: every device, and faults for the ones that come
const devices = [];
const gpu = { memory: Infinity, badShader: false };
if (globalThis.GPUAdapter) {
  const { requestDevice } = GPUAdapter.prototype;
  GPUAdapter.prototype.requestDevice = async function (...a) {
    const d = await requestDevice.apply(this, a);
    devices.push(d);
    const { createTexture, createShaderModule } = d;
    d.createTexture = (o) => {
      if (o.size?.width === gpu.memory) queueMicrotask(() => d.onuncapturederror?.({ error: new GPUOutOfMemoryError("made on purpose") }));
      return createTexture.call(d, o);
    };
    d.createShaderModule = (o) => createShaderModule.call(d, gpu.badShader && /fn main/.test(o.code) ? { ...o, code: `${o.code}\n this is no shader` } : o);
    return d;
  };
}
/** Takes the graphics device away from everything on the page. */
function lose() {
  for (const gl of contexts) if (!gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
  for (const d of devices.splice(0)) d.destroy();
}
let glMemory = Infinity;
{
  const P = WebGL2RenderingContext.prototype;
  const { texStorage2D, getError } = P;
  const full = new WeakSet();
  P.texStorage2D = function (...a) {
    if (a[3] === glMemory) full.add(this);
    return texStorage2D.apply(this, a);
  };
  P.getError = function () {
    return full.delete(this) ? this.OUT_OF_MEMORY : getError.call(this);
  };
}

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
export function off(a, b, step = 1) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > step) n++;
  return n;
}

/** The fault of the graphics driver (depth-clear.js) at will: whole depth clears do nothing while it is on, or only
 * for the first sample of a picture ("first"), so the depth of the picture before is left in it. */
let deaf = false;
let fresh = false;
{
  const P = WebGL2RenderingContext.prototype;
  const { clear, clearBufferfv, clearBufferfi, readPixels, drawArrays } = P;
  const lost = (gl) => (deaf === "first" ? fresh : deaf) && !gl.isEnabled(gl.SCISSOR_TEST);
  P.readPixels = function (...a) {
    fresh = true;
    return readPixels.apply(this, a);
  };
  P.drawArrays = function (...a) {
    fresh = false; // the sample is added up
    return drawArrays.apply(this, a);
  };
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

/** Decodes a finished stream: the times of the frames that come out. */
async function decodeAll(video) {
  const out = [];
  const errors = [];
  const d = new VideoDecoder({ output: (f) => (out.push(f.timestamp), f.close()), error: (e) => errors.push(e.message) });
  d.configure({ codec: video.codec, codedWidth: video.width, codedHeight: video.height, ...(video.description ? { description: video.description } : {}) });
  for (const s of video.samples) d.decode(new EncodedVideoChunk({ type: s.key ? "key" : "delta", timestamp: s.ts, duration: s.dur, data: s.data }));
  await d.flush();
  return { n: out.length, ordered: out.every((v, i) => !i || v > out[i - 1]), errors };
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

  /** A picture in tiles has the pixels of the whole picture. */
  async tiles() {
    const model = film();
    const r = await createOffline({ preference });
    const shot = async (t, parts) => (await r.frame({ model, t, width: W, height: H, samples: 4, parts })).data;
    const out = [];
    for (const t of [0, 3]) {
      const whole = await shot(t, 1);
      for (const parts of [2, 3, 4]) {
        const px = await shot(t, parts);
        out.push([parts, off(px, whole), whole.length, off(px, whole, 24)]);
      }
    }
    return { backend: r.info().backend.backend, out };
  },

  /** The device goes while frames are drawn: before, during and right after the drawing. */
  async lost() {
    const model = film();
    const r = await createSteady({ preference });
    const shot = async (t) => (await r.frame({ model, t, width: W, height: H, samples: 8 })).data;
    const right = [];
    for (const t of MOMENTS) right.push(await shot(t));
    const kind = r.info().backend.backend;
    const wrong = [];
    for (const [i, t] of [0, 3.9].entries()) {
      const p = shot(t);
      if (i) setTimeout(lose, 5);
      else lose();
      wrong.push(off(await p, right[i]));
    }
    return { kind, wrong, steps: r.info().steps, after: r.info().backend.backend, notes: r.notes() };
  },

  /** The card has no room for a target as wide as the picture. */
  async memory() {
    const model = film();
    const free = await createSteady({ preference });
    const o = { model, t: 1, width: 1000, height: 500, samples: 4 };
    const right = (await free.frame(o)).data;
    free.dispose();
    gpu.memory = glMemory = 1000;
    const r = await createSteady({ preference });
    const px = (await r.frame(o)).data;
    return { wrong: off(px, right), size: px.length, parts: r.info().parts, steps: r.info().steps, backend: r.info().backend.backend };
  },

  /** WebGPU refuses every shader: WebGL 2 draws instead. */
  async shader() {
    const model = film();
    const o = { model, t: 1, width: W, height: H, samples: 4 };
    const right = (await (await createSteady({ preference: "webgl2" })).frame(o)).data;
    gpu.badShader = true;
    const r = await createSteady({ preference: "webgpu" });
    if (r.info().backend.backend !== "webgpu") return { webgpu: false };
    const px = (await r.frame(o)).data;
    return { wrong: off(px, right), webgpu: true, steps: r.info().steps, notes: r.notes() };
  },

  /** The driver fault begins in the middle of a film, on a card nobody knew about. */
  async look() {
    const model = film();
    const r = await createSteady({ preference: "webgl2" });
    const shot = async (t) => (await r.frame({ model, t, width: W, height: H, samples: 4 })).data;
    const right = [];
    for (const t of MOMENTS) right.push(await shot(t));
    contexts.forEach((gl) => !gl.isContextLost() && drawnDepthClears(gl, false));
    deaf = "first";
    const wrong = [];
    for (let i = 0; i < 100; i++) wrong.push([off(await shot(MOMENTS[i % MOMENTS.length]), right[i % MOMENTS.length]), r.info().repaired]);
    return { before: wrong.filter(([n, ok]) => n && !ok).length, after: wrong.filter(([n, ok]) => n && ok).length, info: { ...r.info(), backend: null }, notes: r.notes() };
  },

  /** A long export stops for good in the middle; the same job goes on later. */
  async resume() {
    const model = film();
    const format = q.get("format");
    const o = { width: W, height: H, samples: 1, preference, format, fps: 30, from: 0, to: 2 };
    const reference = {};
    const whole = await renderVideo(model, { ...o, job: reference });
    const job = {};
    let blocked = false;
    // no renderer starts while this is on, and the one at work goes
    const { getContext: get2 } = HTMLCanvasElement.prototype;
    HTMLCanvasElement.prototype.getContext = function (type, ...a) {
      return blocked && /webg/.test(type) ? null : get2.call(this, type, ...a);
    };
    if (globalThis.GPU) {
      const { requestAdapter } = GPU.prototype;
      GPU.prototype.requestAdapter = async function (...a) {
        return blocked ? null : requestAdapter.apply(this, a);
      };
    }
    let failed = null;
    try {
      await renderVideo(model, { ...o, job, onProgress: (p) => p > 0.4 && !blocked && ((blocked = true), lose()) });
    } catch (err) {
      failed = { code: String(err.code), message: err.message };
    }
    const done = job.done;
    blocked = false;
    const kept = format === "frames" ? { ...job.files } : [...(job.video?.samples || [])];
    let first = null;
    const res = await renderVideo(model, { ...o, job, onProgress: (p) => (first ??= p) });
    const same = format === "frames" ? Object.keys(kept).every((k) => job.files[k] === kept[k]) : kept.every((x, i) => job.video.samples[i] === x);
    const out = { failed, done, total: job.total, first, same, bytes: res.bytes.length, whole: whole.bytes.length, frames: res.frames };
    if (format === "frames") out.equal = Object.entries(reference.files).every(([k, [a]]) => a.length === job.files[k][0].length && a.every((v, i) => v === job.files[k][0][i]));
    else out.decoded = await decodeAll(job.video);
    return out;
  },

  /** The encoder stops once in the middle: a new one goes on from its last key frame. */
  async encoder() {
    const { encode } = VideoEncoder.prototype;
    let n = 0;
    VideoEncoder.prototype.encode = function (...a) {
      if (++n === 75) throw new DOMException("made on purpose", "OperationError");
      return encode.apply(this, a);
    };
    const job = {};
    const res = await renderVideo(film(), { width: W, height: H, samples: 1, preference, format: q.get("format"), fps: 30, from: 0, to: 3, job });
    return { bytes: res.bytes.length, encoded: n, decoded: await decodeAll(job.video) };
  },
};

const run = new Map(Object.entries(cases)).get(q.get("case"));
if (typeof run !== "function") throw new Error("Unknown case");
run().then(
  (r) => (window.__result = r),
  (err) => (window.__result = { error: String(err?.code || err?.stack || err) }),
);

// Final frames that arrive although the graphics card fails (docs/world-studio.md ▸ When something goes wrong): the
// offline renderer with everything that can be done before a person is asked. Nothing here lowers the quality: whichever
// way a frame was drawn, it is the same but for rounding (single pixels at edges, a few steps of 255).
//
// When a frame fails, the next of these steps that has not been tried is taken, and it stays for the frames after it:
//   again    a new renderer of the same kind (a lost device, no answer), at most AGAIN times per renderer kind
//   parts    the picture in 2 × 2, then 4 × 4 tiles (less memory at once, shorter work for a driver with a time limit)
//   simple   WebGL 2 instead of WebGPU, also when WebGPU does not start
//   accept   a scene the card refuses in part ("invalid"): without that part, and a note says so
// then the frame fails with the code of the last fault: "lost", "memory", "timeout" or what the renderer said. The next
// call starts from the beginning, so "Continue" in an export has a fresh chance.
//
// Second look: on WebGL 2 a frame is drawn a second time now and then, preferably right after a camera cut, and
// compared. Two drawings of one moment are equal unless something of the frame before is left in them (depth-clear.js).
// Then depth buffers are cleared the sure way and the frame is drawn until two in a row agree. It costs at most LOOK of
// the work.
//
// Public API
//   createSteady({ preference, open = createOffline, answer }) → Promise<Steady>     fails when no renderer starts
//     Steady.frame(o) / Steady.passes(o)      as in offline.js
//     Steady.info() → { …offline.info(), parts, steps: [{ step, code }], looks, repaired }
//     Steady.notes() → string[]               what a person should know about the frames so far (English, for t())
//     Steady.dispose()
import { activeCamera } from "../../engine/world/evaluate.js";
import { createOffline } from "./offline.js";

const N_ = (s) => s;
const AGAIN = 2;
const ANSWER = 90000; // ms without a sign of life
export const LOOK = 0.025;
const PARTS = [1, 2, 4];
export const STEP_NOTES = {
  simple: N_("The faster graphics mode stopped, so the compatible one was used."),
  accept: N_("The graphics card could not draw a part of the scene; it is missing in the picture."),
  repaired: N_("A fault of the graphics driver was found and avoided. Look at the first frames; if one has holes, render again."),
};

/** The promise, or a "timeout" when `alive` was not called for `ms`. */
function answered(start, ms) {
  let timer = 0;
  let stop;
  const silent = new Promise((_, reject) => (stop = reject));
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop(Object.assign(new Error("The graphics card does not answer."), { code: "timeout" })), ms);
  };
  alive();
  return Promise.race([start(alive), silent]).finally(() => clearTimeout(timer));
}

/** True when two drawings of the same moment differ by more than rounding. */
export function differ(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 2 && ++n > 3) return true;
  return false;
}

export async function createSteady({ preference = "auto", open = createOffline, answer = ANSWER } = {}) {
  let r = null;
  let simple = preference === "webgl2";
  let again = 0;
  let parts = 0; // index into PARTS
  let accepted = false;
  let disposed = false;
  const steps = [];
  const used = new Set();
  let looks = 0;
  let repaired = false;
  let work = 0; // pixels × samples drawn, and the share of the second looks
  let looked = 0;
  let lastCamera;
  let sinceLook = 0;

  const drop = () => {
    const old = r;
    r = null;
    try {
      old?.dispose();
    } catch {
      /* a lost device may fail to release */
    }
  };
  async function renderer() {
    if (disposed) throw new Error("The renderer was closed.");
    if (r) return r;
    try {
      r = await open({ preference: simple ? "webgl2" : preference });
    } catch (err) {
      if (simple || err?.code === "no-gpu") throw err;
      simple = true;
      steps.push({ step: "simple", code: err.code || "start" }); // no note: nothing stopped, this device draws this way
      r = await open({ preference: "webgl2" });
    }
    if (r.info().backend?.backend === "webgl2" || r.info().backend === "webgl2") simple = true;
    if (accepted) r.accept?.();
    if (repaired) r.careful?.();
    return r;
  }
  const note = (step, code) => {
    steps.push({ step, code });
    used.add(step);
  };

  /** Takes the next step after a fault; false when there is none left. */
  function next(code) {
    const go = (step) => (note(step, code), step === "accept" ? r?.accept?.() : drop(), true);
    if (code === "invalid") {
      if (!simple) return (simple = true), go("simple");
      if (!accepted) return (accepted = true), go("accept");
      return false;
    }
    if (code !== "memory" && again < AGAIN) return again++, go("again");
    if ((code === "memory" || code === "lost" || code === "timeout") && parts < PARTS.length - 1) return parts++, (again = Math.min(again, AGAIN - 1)), go("parts");
    if (!simple) return (simple = true), (again = 0), go("simple");
    return false;
  }

  /** A person continues later: from the beginning, with what is known to be needed. */
  function fresh() {
    drop();
    again = 0;
    simple = preference === "webgl2";
    parts = Math.max(0, parts - 1);
  }

  async function steadily(o, run) {
    for (;;) {
      if (o.signal?.aborted) throw new DOMException("Rendering cancelled.", "AbortError");
      try {
        const now = await answered(() => renderer(), answer);
        return await answered((onAlive) => run(now, onAlive), answer);
      } catch (err) {
        if (err?.name === "AbortError" || err?.code === "no-gpu" || disposed) throw err;
        console.warn("World render:", err?.message || err);
        if (!next(err?.code || "error")) {
          fresh();
          throw err;
        }
      }
    }
  }

  const drawn = (o) => steadily(o, (now, onAlive) => now.frame({ ...o, parts: PARTS[parts], onAlive }));
  const cameraOf = (o) => o.camera || activeCamera(o.model, o.model?.scenes?.[o.scene] ? o.scene : Object.keys(o.model?.scenes || {})[0], o.t || 0);

  async function frame(o) {
    const size = (o.width || 1) * (o.height || 1) * (o.samples || 8);
    let px = await drawn(o);
    work += size;
    sinceLook++;
    const camera = cameraOf(o);
    const cut = lastCamera !== undefined && camera !== lastCamera;
    lastCamera = camera;
    if (!simple || !(cut || sinceLook > 50) || looked + size > work * LOOK) return px;
    sinceLook = 0;
    looks++;
    looked += size;
    let second = await drawn(o);
    if (!differ(px.data, second.data)) return px;
    repaired = true;
    used.add("repaired");
    r?.careful?.();
    for (let i = 0; i < 4; i++) {
      px = second;
      second = await drawn(o);
      if (!differ(px.data, second.data)) break;
      if (i === 1) drop(); // a new context is a new state of the driver
    }
    return second;
  }

  let chain = Promise.resolve();
  const queued = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };
  await answered(() => renderer(), answer);
  return {
    frame: (o) => queued(() => frame(o)),
    passes: (o) => queued(() => steadily(o, (now, onAlive) => now.passes({ ...o, onProgress: (p) => (onAlive(), o.onProgress?.(p)) }))),
    info: () => ({ ...(r?.info() || {}), parts: PARTS[parts], steps: [...steps], looks, repaired, look: work ? looked / work : 0 }),
    notes: () => Object.keys(STEP_NOTES).filter((k) => used.has(k)).map((k) => STEP_NOTES[k]),
    dispose() {
      disposed = true;
      drop();
    },
  };
}

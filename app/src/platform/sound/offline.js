// Exports in a worker, so the page stays free. Without workers the page does the work.
import { createFeeder } from "./feeder.js";
import { renderPlan } from "./render.js";

export async function renderOffline(code, plan, { from, to, files, decode, missing, onProgress, signal }) {
  signal?.throwIfAborted();
  const feeder = createFeeder({ post: () => {}, files, decode, missing });
  feeder.setPlan(plan);
  const pcm = (id, index) => feeder.read(id, index);
  let worker;
  try {
    worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module", name: "openfini-sound-export" });
  } catch {
    const { rate, channels } = await renderPlan(code, plan, { from, to, pcm, onProgress, signal });
    return { rate, channels };
  }
  const stop = () => worker.postMessage({ t: "abort" });
  try {
    return await new Promise((done, fail) => {
      signal?.addEventListener("abort", stop);
      worker.onerror = (e) => fail(new Error(e.message || "The export stopped."));
      worker.onmessage = async ({ data: m }) => {
        if (m.t === "need") {
          const data = await pcm(m.id, m.index);
          worker.postMessage({ t: "pcm", key: m.key, data }, data ? [data.buffer] : []);
        } else if (m.t === "progress") onProgress?.(m.part);
        else if (m.t === "rendered") done({ rate: m.rate, channels: m.channels });
        else if (m.t === "failed") fail(signal?.aborted ? signal.reason : new Error(m.message));
      };
      worker.postMessage({ t: "render", code, plan, from, to });
    });
  } finally {
    signal?.removeEventListener("abort", stop);
    worker.terminate();
  }
}

// A video template plays on its card while the pointer rests on it (not with reduced motion or in low-power mode).
import { buildTemplate, TEMPLATE_LIST } from "../../scene/templates/index.js";
import { createCompositor } from "../../scene/render.js";
import { duration, normalizeScene } from "../../scene/model.js";
import { h } from "../../core/util.js";
import { locale } from "../../i18n/index.js";

const WAIT = 220; // ms: crossing the cards on the way to somewhere else starts nothing
let now = null;

export async function play(app, card, pic, entry) {
  now?.();
  if (document.documentElement.classList.contains("of-reduce-motion") || app.perf?.low) return;
  let on = true;
  let canvas = null;
  const stop = () => {
    on = false;
    canvas?.remove();
    card.removeEventListener("pointerleave", stop);
    if (now === stop) now = null;
  };
  now = stop;
  card.addEventListener("pointerleave", stop);
  await new Promise((r) => setTimeout(r, WAIT));
  if (!on) return;
  const comp = await buildTemplate(entry.template, { w: 1920, h: 1080, lang: String(locale() || "en").startsWith("de") ? "de" : "en" }).catch(() => null);
  if (!on || !comp) return;
  const overlay = TEMPLATE_LIST.find((x) => x.id === entry.template)?.overlay;
  const model = normalizeScene({ width: comp.width, height: comp.height, fps: 30, background: overlay ? "#3a4150" : "#000000", tracks: comp.tracks, clips: comp.clips });
  const total = Math.max(0.5, duration(model));
  const draw = createCompositor({ provider: { source: () => null } });
  const k = 480 / model.width;
  canvas = h("canvas", { width: 480, height: Math.round(model.height * k) });
  const ctx = canvas.getContext("2d");
  const t0 = performance.now();
  let last = 0;
  const frame = (at) => {
    if (!on || !card.isConnected) return stop();
    requestAnimationFrame(frame);
    if (at - last < 32) return;
    last = at;
    try {
      draw.render(ctx, model, ((at - t0) / 1000) % total, { scale: k, frame: 60 });
    } catch {
      return stop();
    }
    if (!canvas.isConnected) pic.append(canvas);
  };
  requestAnimationFrame(frame);
}

// Pictures of materials (engine/world/material/ball.js), drawn in the worker pool so that the panel never waits.
//
//   ballCanvas(size) → { el, draw(material, model) }     the newest request wins; older ones are skipped
//   presetBall(preset, size) → canvas                    a starter material, cached for the session
import { h } from "../../core/util.js";
import { runJob } from "../../core/workers/index.js";
import { imagesFor } from "./images.js";

const paint = (el, img) => el.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);

export function ballCanvas(size) {
  const px = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  const el = h("canvas.of-world-ball", { width: px, height: px, "aria-hidden": "true", style: { width: `${size}px`, height: `${size}px` } });
  let busy = false;
  let next = null;
  let shown = null;
  async function draw(material, model) {
    if (material === shown) return;
    if (busy) return void (next = [material, model]);
    busy = true;
    shown = material;
    try {
      const images = await imagesFor(model, material);
      paint(el, await runJob("world.ball", { material, size: px, images }));
    } catch {
      /* the picture stays as it is */
    }
    busy = false;
    const n = next;
    next = null;
    if (n) draw(...n);
  }
  return { el, draw };
}

const presets = new Map();
export function presetBall(preset, size) {
  const px = Math.round(size * Math.min(2, window.devicePixelRatio || 1));
  const el = h("canvas.of-world-ball", { width: px, height: px, "aria-hidden": "true" });
  const key = `${preset.id}|${px}`;
  // drawn when it comes into view: a gallery is long, and most of it is never seen
  const seen = new IntersectionObserver((list) => {
    if (!list.some((x) => x.isIntersecting)) return;
    seen.disconnect();
    if (!presets.has(key)) presets.set(key, runJob("world.ball", { material: preset.material, size: px, images: {} }).catch(() => (presets.delete(key), null)));
    presets.get(key).then((img) => img && paint(el, img));
  }, { rootMargin: "100px" });
  seen.observe(el);
  return el;
}

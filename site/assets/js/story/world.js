// The World page: scrolling moves the camera around Aurora Isle, and on the way the display mode changes from lines to
// light. The pictures are numbered frames from World Studio; where two modes overlap, the new one wipes over the old.
import { canvas2d, clamp, motion, onView, ramp, scene } from "./scroll.js";

const el = document.querySelector("[data-turn]");
const open = document.querySelector(".isle--open");
if (el && motion) {
  const { frames, looks, base } = JSON.parse(el.dataset.turn);
  const small = navigator.connection?.saveData || innerWidth * Math.min(2, devicePixelRatio) < 900;
  const cache = new Map(); // "look-07" → image, once it is decoded
  const wanted = new Set();
  const load = (look, i) => {
    const key = `${look}-${String(i).padStart(2, "0")}`;
    if (wanted.has(key)) return Promise.resolve();
    wanted.add(key);
    const img = new Image();
    img.src = `${base}${small ? "s/" : ""}${key}.webp`;
    return img.decode().then(() => cache.set(`${look}-${i}`, img), () => {});
  };
  /** The nearest frame of a mode that has arrived. */
  const near = (look, i, a, b) => {
    for (let d = 0; d < frames; d++) {
      for (const k of [i - d, i + d]) if (k >= a && k <= b && cache.has(`${look}-${k}`)) return cache.get(`${look}-${k}`);
    }
    return null;
  };
  const paint = (c, f) => {
    const { g, w, h } = c;
    const i = clamp(Math.round(f), 0, frames - 1);
    const here = looks.filter(([, a, b]) => i >= a && i <= b);
    const cover = (img, clip) => {
      const k = Math.max(w / 960, h / 540);
      g.save();
      if (clip < w) {
        g.beginPath();
        g.rect(0, 0, clip, h);
        g.clip();
      }
      g.drawImage(img, (w - 960 * k) / 2, (h - 540 * k) / 2, 960 * k, 540 * k);
      g.restore();
    };
    let last = w;
    here.forEach(([look, a, b], n) => {
      const img = near(look, i, a, b);
      if (!img) return;
      last = n === 0 ? w : w * ramp(f, a, looks.find(([l]) => l === here[n - 1][0])[2]);
      cover(img, last);
      if (n && last > 1 && last < w - 1) {
        g.fillStyle = "#ffffff";
        g.fillRect(last - 1, 0, 2, h);
      }
    });
    return here.length;
  };

  // frames wait until the page itself has loaded
  const loaded = document.readyState === "complete" ? Promise.resolve() : new Promise((r) => { addEventListener("load", r, { once: true }); });

  // the first screen: the island begins to turn, and the scene below goes on from there
  const START = 8;
  if (open) {
    const c = canvas2d(open.querySelector("canvas"));
    let at = 0;
    c.changed = () => paint(c, at);
    loaded.then(() => Promise.all(Array.from({ length: START + 1 }, (_, i) => load(looks[0][0], i)))).then(() => {
      let t0 = 0;
      const run = (ms) => {
        t0 ||= ms;
        const u = clamp((ms - t0) / 2600);
        at = START * (1 - (1 - u) ** 3);
        paint(c, at);
        if (u < 1) requestAnimationFrame(run);
      };
      requestAnimationFrame(run);
    });
  }

  const c = canvas2d(el.querySelector(".scene__stage canvas"));
  let f = START;
  c.changed = () => paint(c, f);
  onView(el, async () => {
    await loaded;
    // a rough set first, so that fast scrolling has something to show, then the frames between
    for (const step of [6, 3, 1]) {
      const jobs = [];
      for (const [look, a, b] of looks) for (let i = a; i <= b; i++) if (i % step === 0 || i === a || i === b) jobs.push([look, i]);
      const worker = async () => { while (jobs.length) { const [look, i] = jobs.shift(); await load(look, i); paint(c, f); } };
      await Promise.all([worker(), worker(), worker(), worker()]);
    }
  }, "0px 0px -25% 0px");
  scene(el, { smooth: 0.01, draw(p) {
    f = START + p * (frames - 1 - START);
    paint(c, f);
  } });
}

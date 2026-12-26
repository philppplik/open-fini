// The AI page: requests from four sides reach one document. Each one slides in, and the next state of the design wipes
// over the last from the side the request came from. Scrolling back takes the steps back, as undo does.
import { clamp, ease, lift, motion, ramp, scene } from "./scroll.js";

const el = document.querySelector("[data-relay]");
if (el && motion) {
  const figs = lift(el, el.querySelector(".relay__view")).map((f) => ({ f, ask: f.querySelector(".relay__ask"), doc: f.querySelector(".phone") }));
  const log = [...el.querySelectorAll(".relay__log li")];
  const done = [1, 2, 2, 3, 4, 3]; // how many steps the file has at each stop
  scene(el, {
    draw(p, z) {
      figs.forEach(({ f, ask, doc }, i) => {
        const inn = i === 0 ? 1 : ramp(z, i - 1, i); // 0..1 while this request arrives
        const out = i === figs.length - 1 ? 0 : ramp(z, i, i + 1);
        const on = inn > 0 && out < 1;
        f.style.visibility = on ? "visible" : "hidden";
        if (!on) return;
        const a = ease(clamp(inn * 2)) * (1 - ease(clamp(out * 2.5)));
        ask.style.opacity = a.toFixed(3);
        ask.style.transform = `translateX(${((1 - ease(clamp(inn * 2))) * -48 + ease(clamp(out * 2.5)) * 64).toFixed(1)}px)`;
        // the last stop is an undo: it comes back from the other side
        const w = ((1 - ease(ramp(inn, 0.35, 1))) * 100).toFixed(2);
        doc.style.clipPath = i === figs.length - 1 ? `inset(0 0 0 ${w}% round 22px)` : `inset(0 ${w}% 0 0 round 22px)`;
      });
      const n = done[Math.round(z)];
      log.forEach((li, i) => li.classList.toggle("is-done", i < n));
    },
  });
}

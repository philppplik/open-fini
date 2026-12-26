// The extensions page: each panel floats in over the window, straightens and docks; the next one takes its place.
import { clamp, ease, motion, scene } from "./scroll.js";

const el = document.querySelector("[data-dock]");
if (el && motion) {
  const panels = [...el.querySelectorAll(".dock__p")];
  scene(el, { smooth: 0.012, draw(p, z) {
    panels.forEach((n, i) => {
      const inn = i === 0 ? 1 : clamp(z - (i - 1)); // 0 outside, 1 docked
      const gone = i < panels.length - 1 && z >= i + 1;
      n.style.visibility = inn > 0.01 && !gone ? "visible" : "hidden";
      const u = 1 - ease(clamp(inn * 1.05));
      n.style.setProperty("--up", u.toFixed(3));
      n.style.opacity = clamp(inn * 5).toFixed(3);
      n.style.transform = `translate(${(-115 * u).toFixed(2)}%, ${(-34 * u * (2 - u)).toFixed(2)}%) rotate(${(-6 * Math.sin(u * Math.PI)).toFixed(2)}deg) scale(${(1 + 0.12 * Math.sin(u * Math.PI)).toFixed(4)})`;
    });
  } });
}

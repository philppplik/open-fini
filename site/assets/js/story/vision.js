// The vision page: one project, zoomed out piece by piece. Every picture lies inside the next one, so the whole scene
// is one continuous zoom; the places come from site/data/cafe.json through data-rect.
import { clamp, ease, lift, mix, motion, ramp, scene } from "./scroll.js";

// the first screen: the sentence has drawn the cup, scrolling pours the color in from below
const dawn = document.querySelector("[data-dawn]");
if (dawn && motion) scene(dawn, { smooth: 0.02, draw: (p, z, i, x, y) => dawn.style.setProperty("--f", ramp(y, 0, innerHeight * 0.4).toFixed(3)) });

const zoom = document.querySelector("[data-zoom]");
if (zoom && motion) {
  const stage = zoom.querySelector(".zoom__view");
  const out = zoom.querySelector("[data-zoom-out]");
  const layers = lift(zoom, stage).map((el) => {
    const [ax, ay] = el.dataset.aspect.split("/").map(Number);
    return { el, a: ax / ay, rect: el.dataset.rect?.split(",").map(Number) ?? null, fit: 1, z: 0 };
  });
  let w = 0;
  let h = 0;
  const measure = () => {
    w = stage.clientWidth;
    h = stage.clientHeight;
    const pad = w < 700 ? 0.94 : 0.84;
    for (const l of layers) {
      l.fit = Math.min(w * pad, h * (w < 700 ? 0.9 : 0.82) * l.a);
      l.el.style.width = `${l.fit}px`;
    }
  };
  measure();
  new ResizeObserver(measure).observe(stage);
  const put = (l, width, x, y, opacity) => {
    const on = opacity > 0.004 && width > 1.5;
    l.el.style.visibility = on ? "visible" : "hidden";
    if (!on) return;
    l.el.style.opacity = opacity.toFixed(3);
    l.el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(width / l.fit).toFixed(5)})`;
  };
  const number = new Intl.NumberFormat(document.documentElement.lang, { style: "percent", maximumSignificantDigits: 2 });
  scene(zoom, {
    draw(p, z) {
      const k = Math.min(layers.length - 2, Math.floor(z));
      const u = z - k;
      const a = layers[k];
      const b = layers[k + 1];
      const [rx, ry, rw, rh] = a.rect;
      const end = b.fit * rw;
      const width = Math.exp(mix(Math.log(a.fit), Math.log(end), u));
      // the point that stands still while zooming follows from where both ends are centered
      const go = Math.abs(end - a.fit) < 1 ? u : (width - a.fit) / (end - a.fit);
      const x = (rx + rw / 2 - 0.5) * b.fit * go;
      const y = ((ry + rh / 2 - 0.5) * b.fit * go) / b.a;
      const outer = width / rw;
      layers.forEach((l, i) => {
        if (i === k) put(l, width, x, y, 1 - ramp(u, 0.82, 0.98));
        else if (i === k + 1) put(l, outer, x - (rx + rw / 2 - 0.5) * outer, y - ((ry + rh / 2 - 0.5) * outer) / b.a, ease(ramp(u, 0.02, 0.4)));
        else put(l, 0, 0, 0, 0);
      });
      if (out) {
        let total = width / a.fit;
        for (let i = 0; i < k; i++) total *= (layers[i + 1].fit * layers[i].rect[2]) / layers[i].fit;
        out.textContent = number.format(clamp(total, 0, 1));
      }
    },
  });
}

const hand = document.querySelector("[data-hand]");
if (hand && motion) {
  const stage = hand.querySelector(".scene__stage");
  // from top to bottom, one part per step: steam, cup, lettering
  const parts = [0, 0.38, 0.69, 1];
  scene(hand, { smooth: 0.02, draw(p, z) {
    const k = Math.min(2, Math.floor(z));
    stage.style.setProperty("--p", clamp(mix(parts[k], parts[k + 1], z - k)).toFixed(4));
  } });
}

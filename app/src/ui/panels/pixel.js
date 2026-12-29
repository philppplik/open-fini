// The Brush panel. Adjust is in ui/adjust/, Histogram and Info in ui/histogram/.
import { t, N_ } from "../../i18n/index.js";
import { h, debounce } from "../../core/util.js";
import { section, sliderField, switchField } from "../controls.js";
import { StrokeEngine } from "../../engine/brush.js";
import { createCanvas } from "../../core/doc.js";

// ------------------------------------------------------------------ brush

const PRESETS = [
  { name: "Hard Round", size: 24, hardness: 1, opacity: 1, flow: 1, spacing: 0.08, smoothing: 0.2 },
  { name: "Soft Round", size: 60, hardness: 0.25, opacity: 1, flow: 1, spacing: 0.1, smoothing: 0.3 },
  { name: "Airbrush", size: 90, hardness: 0, opacity: 1, flow: 0.18, spacing: 0.05, smoothing: 0.35 },
  { name: "Marker", size: 30, hardness: 0.85, opacity: 0.7, flow: 1, spacing: 0.06, smoothing: 0.4 },
  { name: "Fine Liner", size: 4, hardness: 1, opacity: 1, flow: 1, spacing: 0.05, smoothing: 0.5 },
];

export function createBrushPanel(app) {
  const b = app.brush;
  const preview = h("canvas.of-brushpreview", { width: 560, height: 120 });
  const fields = {};
  const set = (key, v) => {
    b[key] = v;
    drawPreview();
    app.emit("brush");
  };
  const mk = (key, label, min, max, step, scale = 1, unit = "") => {
    const f = sliderField({ label, value: b[key], min, max, step, scale, unit, onInput: (v) => set(key, v), onChange: (v) => set(key, v) });
    fields[key] = f;
    return f.el;
  };
  const presets = h("div.of-presetrow", PRESETS.map((p) => {
    const btn = h("button.of-chipbtn2", { type: "button", title: t("{name} — size {n}px", { name: t(p.name), n: p.size }) }, t(p.name));
    btn.addEventListener("click", () => {
      Object.assign(b, { size: p.size, hardness: p.hardness, opacity: p.opacity, flow: p.flow, spacing: p.spacing, smoothing: p.smoothing });
      for (const k of Object.keys(fields)) fields[k].set(b[k]);
      drawPreview();
      app.emit("brush");
    });
    return btn;
  }));
  const press = switchField({ label: t("Pressure controls size"), value: b.pressureSize, onChange: (v) => (b.pressureSize = v) });
  const pressO = switchField({ label: t("Pressure controls flow"), value: b.pressureOpacity, onChange: (v) => (b.pressureOpacity = v) });
  const el = h(
    "div.of-panel",
    section("Brush", h("div.of-form", presets, preview, mk("size", "Size", 1, 800, 1, 1, "px"), mk("hardness", "Hardness", 0, 1, 0.01, 100, "%"), mk("opacity", "Opacity", 0.01, 1, 0.01, 100, "%"), mk("flow", N_("Flow"), 0.01, 1, 0.01, 100, "%"), mk("spacing", "Spacing", 0.02, 1, 0.01, 100, "%"), mk("smoothing", "Stabilizer", 0, 0.9, 0.01, 100, "%"))),
    section(t("Pen & touch"), h("div.of-form", press.el, pressO.el)),
  );

  function drawPreview() {
    const W = preview.width;
    const H = preview.height;
    const c = createCanvas(W, H);
    const k = Math.min(1, 44 / Math.max(1, b.size));
    const eng = new StrokeEngine(c, { size: Math.max(2, b.size * k), hardness: b.hardness, opacity: b.opacity, flow: b.flow, spacing: b.spacing, color: app.style.primary, pressureSize: true });
    const pts = [];
    for (let i = 0; i <= 60; i++) {
      const t = i / 60;
      pts.push([30 + t * (W - 60), H / 2 + Math.sin(t * Math.PI * 2) * (H * 0.28), Math.sin(t * Math.PI) * 0.9 + 0.1]);
    }
    eng.begin(...pts[0]);
    for (const p of pts.slice(1)) eng.move(...p);
    eng.end();
    const ctx = preview.getContext("2d");
    ctx.fillStyle = "#d9dae0";
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(c, 0, 0);
  }
  for (const ev of ["colors", "brush"]) app.on(ev, debounce(drawPreview, 60));
  requestAnimationFrame(drawPreview);
  return { el, show: drawPreview };
}

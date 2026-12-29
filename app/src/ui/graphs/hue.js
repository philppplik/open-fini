// Hue / Saturation as a graph over the colors: one point per color range, dragged up or down (see parts.js for the host).
import { t, N_ } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { segmented, sliderField } from "../controls.js";
import { HUE_BANDS, rgbToHsl, HSL_OUT } from "../../engine/pixel/color.js";
import { fitCanvas, onResize } from "../histogram/draw.js";
import { dropper } from "./parts.js";
import { dress } from "./sliders.js";

const KEYS = [["hue", "Hue", 180, "°"], ["saturation", "Saturation", 100, ""], ["lightness", N_("Lightness"), 100, ""]];
const NAMES = { red: "Red", orange: N_("Orange"), yellow: "Yellow", green: "Green", aqua: N_("Aqua"), blue: "Blue", purple: N_("Purple"), magenta: "Magenta" };
const PX = 12; // height of the color bar

/** @param {import("./parts.js").GraphHost} host */
export function createHueGraph(host, { params, set }) {
  let cur = { ...params };
  let mode = 1; // index in KEYS
  let band = null; // selected color range; null = the whole picture
  let drag = null;
  const of = (name, k = mode) => (name ? cur.ranges?.[name]?.[k] || 0 : cur[KEYS[k][0]] || 0);
  const put = (name, k, v, final) => {
    const max = KEYS[k][2];
    v = Math.round(Math.max(-max, Math.min(max, v)));
    let patch = { [KEYS[k][0]]: v };
    if (name) {
      const one = [0, 1, 2].map((i) => (i === k ? v : of(name, i)));
      const ranges = { ...cur.ranges, [name]: one };
      if (one.every((x) => !x)) delete ranges[name];
      patch = { ranges: Object.keys(ranges).length ? ranges : null };
    }
    cur = { ...cur, ...patch };
    set(patch, final);
    refresh();
  };
  const choose = (name) => ((band = name), refresh());

  const tabs = segmented(KEYS.map(([k, label]) => ({ value: k, label })), KEYS[mode][0], (v) => ((mode = KEYS.findIndex((x) => x[0] === v)), refresh()), { cls: "of-graphtabs" });
  const cv = h("canvas.of-hue__canvas", { tabindex: 0, role: "application", "aria-label": t("Color graph. Left and right arrow choose a color range, up and down change it, Delete resets it.") });
  const readout = h("div.of-hint.of-cv__readout", { "aria-live": "polite" });
  const swatches = [null, ...HUE_BANDS.map((b) => b[0])].map((name) => {
    const label = name ? t(NAMES[name]) : t("All colors");
    const b = h("button.of-hue__sw", { type: "button", "aria-label": label, "data-tip": label, style: { "--of-sw": name ? `hsl(${HUE_BANDS.find((x) => x[0] === name)[1]} 85% 52%)` : "conic-gradient(red,#ff0,#0f0,#0ff,#00f,#f0f,red)" } });
    b.addEventListener("click", () => choose(name));
    return { name, b };
  });
  const sliders = KEYS.map(([key, label, max, unit], k) => {
    const f = sliderField({ label, value: 0, min: -max, max, step: 1, unit, onInput: (v) => put(band, k, v, false), onChange: (v) => put(band, k, v, true) });
    return { ...f, mark: dress(f.el, { key, label, min: -max, max, default: 0 }, () => put(band, k, 0, true)) };
  });
  const pickBand = dropper(host, null, t("Choose the color range by a click in the picture, drag up or down to change it"), ([r, g, b]) => {
    rgbToHsl(r, g, b);
    const dist = (x) => Math.min(Math.abs(x - HSL_OUT[0]), 360 - Math.abs(x - HSL_OUT[0]));
    choose(HUE_BANDS.reduce((a, x) => (dist(x[1]) < dist(a[1]) ? x : a))[0]);
    drag = { from: of(band) };
  }, (up, final) => {
    if (drag && (up || drag.moved)) (drag.moved = true), put(band, mode, drag.from + up / 2, final);
    if (final) drag = null;
  });

  const toY = (v, H) => H / 2 - (v / KEYS[mode][2]) * (H / 2) * 0.92;
  const at = (e) => {
    const r = cv.getBoundingClientRect();
    return { hue: ((e.clientX - r.left) / r.width) * 360, v: ((r.height - PX) / 2 - (e.clientY - r.top)) / ((r.height - PX) * 0.46) * KEYS[mode][2] };
  };
  cv.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    cv.focus();
    cv.setPointerCapture(e.pointerId);
    const p = at(e);
    const dist = (x) => Math.min(Math.abs(x - p.hue), 360 - Math.abs(x - p.hue));
    choose(HUE_BANDS.reduce((a, x) => (dist(x[1]) < dist(a[1]) ? x : a))[0]);
    drag = { from: of(band), v: p.v };
  });
  cv.addEventListener("pointermove", (e) => {
    if (drag) put(band, mode, drag.from + at(e).v - drag.v, false);
  });
  cv.addEventListener("pointerup", () => {
    if (drag) put(band, mode, of(band), true);
    drag = null;
  });
  cv.addEventListener("dblclick", () => band && put(band, mode, 0, true));
  cv.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 10 : 1;
    const i = HUE_BANDS.findIndex((b) => b[0] === band);
    if (e.key === "ArrowLeft") choose(HUE_BANDS[(Math.max(i, 0) + HUE_BANDS.length - 1) % HUE_BANDS.length][0]);
    else if (e.key === "ArrowRight") choose(HUE_BANDS[(i + 1) % HUE_BANDS.length][0]);
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") put(band, mode, of(band) + (e.key === "ArrowUp" ? step : -step), true);
    else if (e.key === "Delete" || e.key === "Backspace") put(band, mode, 0, true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  function paint() {
    const { W, H, dpr, css } = fitCanvas(cv, 160);
    const g = cv.getContext("2d");
    const c = (n) => css.getPropertyValue(n).trim();
    const h1 = H - PX * dpr;
    g.fillStyle = c("--of-bg-input");
    g.fillRect(0, 0, W, H);
    const bar = g.createLinearGradient(0, 0, W, 0);
    for (let i = 0; i <= 12; i++) bar.addColorStop(i / 12, `hsl(${i * 30} 85% 52%)`);
    g.fillStyle = bar;
    g.fillRect(0, h1, W, H - h1);
    g.strokeStyle = c("--of-border");
    g.lineWidth = dpr;
    g.beginPath();
    for (const y of [h1 / 4, h1 / 2, (h1 * 3) / 4]) g.moveTo(0, Math.round(y) + 0.5), g.lineTo(W, Math.round(y) + 0.5);
    g.stroke();
    const all = of(null);
    const pts = [...HUE_BANDS, ["red", 360]].map(([n, hue]) => [(hue / 360) * W, toY(Math.max(-KEYS[mode][2], Math.min(KEYS[mode][2], of(n) + all)), h1), n, hue]);
    g.strokeStyle = c("--of-text");
    g.lineWidth = 2 * dpr;
    g.beginPath();
    pts.forEach(([x, y], i) => g[i ? "lineTo" : "moveTo"](x, y));
    g.stroke();
    for (const [x, y, n, hue] of pts) {
      g.beginPath();
      g.arc(Math.max(8 * dpr, Math.min(W - 8 * dpr, x)), y, (n === band ? 7 : 5) * dpr, 0, 7);
      g.fillStyle = `hsl(${hue} 85% 52%)`;
      g.fill();
      g.lineWidth = (n === band ? 3 : 1.5) * dpr;
      g.strokeStyle = n === band ? c("--of-accent") : c("--of-text");
      g.stroke();
    }
  }
  function refresh() {
    tabs.set(KEYS[mode][0]);
    for (const s of swatches) s.b.setAttribute("aria-pressed", String(s.name === band));
    sliders.forEach((f, k) => (f.set(of(band, k)), f.mark(of(band, k))));
    readout.textContent = `${band ? t(NAMES[band]) : t("All colors")}: ${t(KEYS[mode][1])} ${of(band) > 0 ? "+" : ""}${of(band)}`;
    paint();
  }
  const el = h("div.of-hue", tabs.el, cv, readout, h("div.of-row.of-hue__sws", swatches.map((s) => s.b), pickBand), sliders.map((f) => f.el));
  onResize(cv, () => el.isConnected && paint());
  requestAnimationFrame(refresh);
  return {
    el,
    update(p) {
      cur = { ...p };
      refresh();
    },
    refreshInput() {},
  };
}

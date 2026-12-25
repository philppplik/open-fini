// The controls of a mixing desk: fader, knob and level meter. Each works with mouse, touch, pen and keyboard, tells a
// screen reader its value, and goes back to its normal value on a double click.
//
//   place(dB) → 0 … 1       levelAt(0 … 1) → dB       the scale of fader and meter: fine around 0 dB, coarse at the bottom
//   formatDb(dB) → "−6.0"   parseDb(text) → dB | null
//   makeFader({ label, onInput }) → { el, set(dB) }
//   makeKnob({ label, value, min, max, reset, step, format, onInput, log? }) → { el, set(value), label(text) }
//   makeMeter({ onReset }) → { el, draw(peaks, now), clear(), idle() }        peaks: [L, R] in dB
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";

const LAW = [[-144, 0], [-60, 0.03], [-40, 0.13], [-30, 0.23], [-20, 0.37], [-10, 0.56], [0, 0.78], [12, 1]];
export const MAX_DB = 12;
const along = (x, a, b) => {
  if (!(x > LAW[0][a])) return LAW[0][b];
  for (let i = 1; i < LAW.length; i++) if (x <= LAW[i][a]) return LAW[i - 1][b] + ((x - LAW[i - 1][a]) / (LAW[i][a] - LAW[i - 1][a])) * (LAW[i][b] - LAW[i - 1][b]);
  return LAW.at(-1)[b];
};
export const place = (dB) => along(dB, 0, 1);
export const levelAt = (x) => (x <= 0.004 ? -144 : along(x, 1, 0));
export const formatDb = (dB) => (dB <= -100 || dB === -Infinity ? "−∞" : `${dB < -0.05 ? "−" : dB > 0.05 ? "+" : ""}${Math.abs(dB).toFixed(1)}`);
export function parseDb(text) {
  const s = String(text).trim().replace(/db$/i, "").trim().replace(/[−–]/g, "-").replace(",", ".");
  if (/^-?\s*(∞|inf\w*)$/i.test(s)) return -144;
  const v = s === "" ? NaN : Number(s);
  return Number.isFinite(v) ? Math.max(-144, Math.min(MAX_DB, v)) : null;
}
const round = (x, step) => Math.round(x / step) * step;

/** Drags of a control: calls `move(dx, dy, event)`; a second click soon after the first calls `reset`. */
function dragging(el, { start, move, reset, end }) {
  let last = 0;
  el.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    if (e.timeStamp - last < 350) return (last = 0), reset();
    last = e.timeStamp;
    let [x, y] = [e.clientX, e.clientY];
    start?.(e);
    el.setPointerCapture(e.pointerId);
    const go = (ev) => {
      if (Math.abs(ev.clientX - x) + Math.abs(ev.clientY - y) > 3) last = 0;
      move(ev.clientX - x, ev.clientY - y, ev);
      [x, y] = [ev.clientX, ev.clientY];
    };
    const stop = () => {
      el.removeEventListener("pointermove", go);
      el.removeEventListener("pointerup", stop);
      el.removeEventListener("pointercancel", stop);
      end?.();
    };
    el.addEventListener("pointermove", go);
    el.addEventListener("pointerup", stop);
    el.addEventListener("pointercancel", stop);
  });
}

/** Keys of a slider. Returns true when the key was one. */
function sliderKey(e, { by, page, min, max, reset }) {
  const n = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (n) by(n, e.shiftKey);
  else if (e.key === "PageUp") page(1);
  else if (e.key === "PageDown") page(-1);
  else if (e.key === "Home") min();
  else if (e.key === "End") max();
  else if (e.key === "Delete" || e.key === "Backspace") reset();
  else return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}

export function makeFader({ label, onInput }) {
  let value = 0;
  let pos = 0;
  const cap = h("span.of-fader__cap");
  const el = h("div.of-fader", { role: "slider", tabIndex: 0, "aria-orientation": "vertical", "aria-label": label, "aria-valuemin": "-144", "aria-valuemax": String(MAX_DB) }, h("span.of-fader__track"), cap);
  const show = () => {
    el.style.setProperty("--at", String(place(value)));
    el.setAttribute("aria-valuenow", value.toFixed(1));
    el.setAttribute("aria-valuetext", t("{value} decibels", { value: formatDb(value) }));
  };
  const put = (dB) => {
    const v = Math.max(-144, Math.min(MAX_DB, round(dB, 0.1)));
    if (Math.abs(v - value) < 1e-9) return;
    value = Number(v.toFixed(1));
    show();
    onInput(value);
  };
  const by = (n) => put(value < -60 ? (n > 0 ? -60 : -144) : value + n < -60 ? -144 : value + n);
  dragging(el, {
    start: () => (pos = place(value)),
    move(dx, dy, e) {
      pos -= (dy / Math.max(1, el.clientHeight - cap.offsetHeight)) * (e.shiftKey ? 0.2 : 1);
      const dB = levelAt(Math.max(0, Math.min(1, pos)));
      put(Math.abs(dB) < 0.25 && !e.shiftKey ? 0 : dB); // 0 dB is easy to hit
    },
    reset: () => put(0),
  });
  el.addEventListener("keydown", (e) => sliderKey(e, { by: (n, fine) => by(n * (fine ? 0.1 : 0.5)), page: (n) => by(n * 3), min: () => put(-144), max: () => put(MAX_DB), reset: () => put(0) }));
  show();
  return { el, set: (dB) => dB !== value && ((value = dB), show()) };
}

export function makeKnob({ label, value = 0, min, max, reset, step = 0.01, format = String, onInput, log = false, cls = "" }) {
  const toX = (v) => (log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min));
  const toV = (x) => (log ? min * (max / min) ** x : min + x * (max - min));
  const middle = min < 0 && max > 0 ? toX(0) : 0; // the arc begins at zero
  let x = 0;
  const bubble = h("output.of-knob__value", { "aria-hidden": "true" });
  const el = h("div.of-knob", { class: cls, role: "slider", tabIndex: 0, "aria-label": label, "aria-valuemin": String(min), "aria-valuemax": String(max), "data-tip": label }, h("span.of-knob__dial"), bubble);
  const show = () => {
    const at = Math.max(0, Math.min(1, toX(value)));
    el.style.setProperty("--from", String(Math.min(at, middle)));
    el.style.setProperty("--to", String(Math.max(at, middle)));
    el.style.setProperty("--at", String(at));
    el.setAttribute("aria-valuenow", String(Number(value.toFixed(3))));
    el.setAttribute("aria-valuetext", format(value));
    bubble.textContent = format(value);
  };
  const put = (v) => {
    const next = Number(Math.max(min, Math.min(max, log ? Number(v.toPrecision(3)) : round(v, step))).toFixed(6));
    if (next === value) return;
    value = next;
    show();
    onInput(value);
  };
  const by = (n, fine) => put(log ? toV(Math.max(0, Math.min(1, toX(value) + n * (fine ? 0.005 : 0.02)))) : value + n * step * (fine ? 1 : Math.max(1, Math.round((max - min) / step / 50))));
  dragging(el, {
    start: () => ((x = toX(value)), el.classList.add("is-held")),
    move(dx, dy, e) {
      x = Math.max(0, Math.min(1, x + (dx - dy) / (e.shiftKey ? 900 : 180)));
      put(toV(x));
    },
    end: () => el.classList.remove("is-held"),
    reset: () => put(reset),
  });
  el.addEventListener("keydown", (e) => sliderKey(e, { by, page: (n) => by(n * 5), min: () => put(min), max: () => put(max), reset: () => put(reset) }));
  show();
  return { el, set: (v) => v !== value && ((value = v), show()), label: (text) => (el.setAttribute("aria-label", text), (el.dataset.tip = text)) };
}

const HOLD = 1500; // ms a peak stays
const FALL = 26; // dB a second
export function makeMeter({ onReset } = {}) {
  const canvas = h("canvas.of-meter__levels", { "aria-hidden": "true" });
  const clip = h("button.of-meter__clip", { type: "button", tabIndex: -1, "aria-label": t("Too loud: click to clear"), "data-tip": t("Too loud: click to clear"), hidden: true });
  const el = h("div.of-meter", clip, canvas);
  const shown = [-144, -144];
  const hold = [[-144, 0], [-144, 0]];
  let then = 0;
  let colors = null;
  clip.addEventListener("click", () => ((clip.hidden = true), onReset?.()));
  function draw(peaks, now, still = false) {
    const dt = Math.min(0.1, (now - then) / 1000);
    then = now;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const [w, height] = [canvas.clientWidth, canvas.clientHeight];
    if (!w || !height) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(height * dpr)) [canvas.width, canvas.height] = [Math.round(w * dpr), Math.round(height * dpr)];
    const ctx = canvas.getContext("2d");
    colors ||= readColors(el);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    const bar = (w - 1) / 2;
    for (const i of [0, 1]) {
      const p = peaks[i] ?? -Infinity;
      shown[i] = still ? Math.max(-144, p) : Math.max(p, shown[i] - FALL * dt, -144);
      if (p >= hold[i][0] || now - hold[i][1] > HOLD) hold[i] = p >= hold[i][0] ? [p, now] : [Math.max(shown[i], hold[i][0] - FALL * dt), hold[i][1]];
      if (p > 0) clip.hidden = false;
      const x = i * (bar + 1);
      ctx.fillStyle = colors.back;
      ctx.fillRect(x, 0, bar, height);
      for (const [from, to, color] of [[-144, -12, colors.low], [-12, -3, colors.mid], [-3, 12, colors.high]]) {
        if (shown[i] <= from) break;
        const [a, b] = [place(from) * height, place(Math.min(to, shown[i])) * height];
        ctx.fillStyle = color;
        ctx.fillRect(x, height - b, bar, b - a);
      }
      if (hold[i][0] > -60 && !still) {
        ctx.fillStyle = hold[i][0] > -3 ? colors.high : colors.hold;
        ctx.fillRect(x, height - place(hold[i][0]) * height, bar, 1.5);
      }
    }
  }
  return {
    el,
    draw,
    clear: () => (clip.hidden = true),
    recolor: () => (colors = null),
    /** Nothing left to fall: the picture can rest. */
    idle: () => shown.every((x) => x <= -143) && hold.every(([x]) => x <= -60),
  };
}
const readColors = (el) => {
  const s = getComputedStyle(el);
  const v = (name) => s.getPropertyValue(name).trim();
  return { back: v("--of-bg-input"), low: v("--of-ok"), mid: "#e0a526", high: v("--of-danger"), hold: v("--of-text") };
};

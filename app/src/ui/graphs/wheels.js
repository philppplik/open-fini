// Color balance as three wheels: shadows, midtones and highlights (see parts.js for the host).
import { t, N_ } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { numField, switchField } from "../controls.js";
import { wheelPoint, wheelValues } from "../../engine/pixel/tone-tools.js";

const ZONES = [["shadows", N_("Shadows")], ["midtones", N_("Midtones")], ["highlights", N_("Highlights")]];
const PARTS = [["CyanRed", N_("Cyan / Red"), "#e5484d"], ["MagentaGreen", N_("Magenta / Green"), "#30a46c"], ["YellowBlue", N_("Yellow / Blue"), "#3e63dd"]];

/** @param {import("./parts.js").GraphHost} host */
export function createWheels(host, { params, set }) {
  let cur = { ...params };
  let zone = "midtones";
  const values = (z) => PARTS.map(([k]) => cur[z + k] || 0);
  const put = (z, rgb, final) => {
    const patch = Object.fromEntries(PARTS.map(([k], i) => [z + k, rgb[i]]));
    cur = { ...cur, ...patch };
    set(patch, final);
    refresh();
  };

  const wheels = ZONES.map(([z, label]) => {
    const dot = h("span.of-wheel__dot");
    const el = h("div.of-wheel__disc", { tabindex: 0, role: "slider", "aria-label": t("{zone}: color wheel. Arrow keys move the point, Delete resets it.", { zone: t(label) }), "aria-valuemin": 0, "aria-valuemax": 100 }, dot);
    let grab = null;
    const point = (e) => {
      const r = el.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2];
    };
    el.addEventListener("focus", () => ((zone = z), refresh()));
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.focus();
      el.setPointerCapture(e.pointerId);
      const [x, y] = point(e), at = wheelPoint(values(z));
      grab = Math.hypot(x - at[0], y - at[1]) < 0.3 ? [at[0] - x, at[1] - y] : [0, 0]; // near the point: no jump
      put(z, wheelValues([x + grab[0], y + grab[1]], values(z)), false);
    });
    el.addEventListener("pointermove", (e) => {
      if (!grab) return;
      const [x, y] = point(e);
      put(z, wheelValues([x + grab[0], y + grab[1]], values(z)), false);
    });
    const end = () => {
      if (grab) put(z, values(z), true);
      grab = null;
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("dblclick", () => put(z, [0, 0, 0], true));
    el.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      const reset = e.key === "Delete" || e.key === "Backspace";
      if (!d && !reset) return;
      e.preventDefault();
      e.stopPropagation();
      const k = e.shiftKey ? 0.1 : 0.02, p = wheelPoint(values(z));
      put(z, reset ? [0, 0, 0] : wheelValues([p[0] + d[0] * k, p[1] + d[1] * k], values(z)), true);
    });
    const name = h("button.of-wheel__name", { type: "button" }, t(label));
    name.addEventListener("click", () => ((zone = z), refresh()));
    return { z, el: h("div.of-wheel", el, name), disc: el, dot, name };
  });
  // the numbers of the wheel that was used last
  const nums = PARTS.map(([, label, color], i) => {
    const f = numField({ label: label.split(" / ")[1], title: t(label), value: 0, min: -100, max: 100, precision: 0, onChange: (v) => put(zone, values(zone).map((x, k) => (k === i ? v : x)), true) });
    f.el.style.setProperty("--of-dot", color);
    return f;
  });
  const keep = switchField({ label: t("Preserve Luminosity"), value: !!cur.preserveLuminosity, onChange: (v) => set({ preserveLuminosity: v }, true) });

  function refresh() {
    for (const w of wheels) {
      const v = values(w.z), p = wheelPoint(v), k = Math.max(1, Math.hypot(...p));
      w.dot.style.left = `${50 + (p[0] / k) * 50}%`;
      w.dot.style.top = `${50 - (p[1] / k) * 50}%`;
      w.disc.setAttribute("aria-valuenow", String(Math.round(Math.min(1, Math.hypot(...p)) * 100)));
      w.disc.setAttribute("aria-valuetext", PARTS.map(([, label], i) => `${t(label)} ${v[i]}`).join(", "));
      w.name.setAttribute("aria-pressed", String(w.z === zone));
    }
    values(zone).forEach((v, i) => nums[i].set(v));
    keep.set(!!cur.preserveLuminosity);
  }
  refresh();
  return {
    el: h("div.of-wheels", h("div.of-wheels__row", wheels.map((w) => w.el)), h("div.of-row.of-wheels__nums", nums.map((f) => f.el)), keep.el),
    update(p) {
      cur = { ...p };
      refresh();
    },
    refreshInput() {},
  };
}

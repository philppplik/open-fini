// Sliders for tone and color: filled from zero, with their colors on the track and a way back for each.
import { t } from "../../i18n/index.js";
import { h } from "../../core/util.js";

const G = "#8b8d96";
const line = (...c) => `linear-gradient(90deg, ${c.join(", ")})`;
export const SWATCH = { Reds: "#e5383b", Yellows: "#f2c200", Greens: "#2fa84f", Cyans: "#17b3c4", Blues: "#2f5fe0", Magentas: "#d33bb5", Whites: "#fff", Neutrals: "#888", Blacks: "#000", Red: "#e5383b", Orange: "#f28a1c", Yellow: "#f2c200", Green: "#2fa84f", Aqua: "#17b3c4", Blue: "#2f5fe0", Purple: "#7a45d6", Magenta: "#d33bb5" };
const HUES = line("#f33", "#fe3", "#3d3", "#3dd", "#36f", "#e3e", "#f33");
const TRACKS = [
  [/^temperature$/, line("#3b82f6", "#ddd", "#f59e0b")],
  [/^tint$/, line("#22a34a", "#ddd", "#d33bb5")],
  [/^hue$/, HUES],
  [/^(saturation|vibrance)$/, line(G, "#d98a8a", "#e5383b")],
  [/CyanRed$/, line("#17b3c4", "#ddd", "#e5383b")],
  [/MagentaGreen$/, line("#d33bb5", "#ddd", "#2fa84f")],
  [/YellowBlue$/, line("#f2c200", "#ddd", "#2f5fe0")],
  [/^(brightness|exposure|lightness)$/, line("#111", G, "#fff")],
  [/[a-z]Cyan$/, line("#e5383b", "#ddd", "#17b3c4")],
  [/[a-z]Magenta$/, line("#2fa84f", "#ddd", "#d33bb5")],
  [/[a-z]Yellow$/, line("#2f5fe0", "#ddd", "#f2c200")],
  [/[a-z]Black$/, line("#fff", G, "#000")],
  [/^(reds|yellows|greens|cyans|blues|magentas)$/, (k) => line("#111", SWATCH[k[0].toUpperCase() + k.slice(1)], "#fff")],
  [/^hsl(\w+)Hue$/, (k) => { const c = SWATCH[/^hsl(\w+)Hue$/.exec(k)[1]]; return line(`hsl(from ${c} calc(h - 30) s l)`, c, `hsl(from ${c} calc(h + 30) s l)`); }],
  [/^hsl(\w+)Sat$/, (k) => line(G, SWATCH[/^hsl(\w+)Sat$/.exec(k)[1]])],
  [/^hsl(\w+)Lum$/, (k) => line("#111", SWATCH[/^hsl(\w+)Lum$/.exec(k)[1]], "#fff")],
];

/** Slider extras: filled from zero, the colors on the track, a button (and a double click on the name) for the way back. */
export function dress(el, c, set) {
  const range = el.querySelector("sl-range");
  if (!range) return () => {};
  if (c.min < 0 && c.max > 0) range.style.setProperty("--track-active-offset", `${(-c.min / (c.max - c.min)) * 100}%`);
  const track = TRACKS.find(([re]) => re.test(c.key))?.[1];
  if (track) {
    el.classList.add("of-slider--color");
    range.style.setProperty("--of-track", typeof track === "function" ? track(c.key) : track);
  }
  const back = h("button.of-slider__back", { type: "button", "aria-label": t("Reset {name}", { name: t(c.label) }), "data-tip": t("Reset {name}", { name: t(c.label) }) }, h("sl-icon", { name: "arrow-counterclockwise" }));
  back.addEventListener("click", () => set(c.key, c.default));
  el.querySelector(".of-slider__label").addEventListener("dblclick", () => set(c.key, c.default));
  el.append(back);
  return (v) => (back.style.visibility = Math.abs(v - c.default) > 1e-6 ? "" : "hidden");
}

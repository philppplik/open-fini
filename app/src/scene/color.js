// Scene Studio color arithmetic for template controls and charts. Pure; tested in tests/scene/controls.test.js.
/** #rrggbb of any hex color; opacity is dropped. */
export const six = (c) => {
  const s = String(c || "").toLowerCase();
  return /^#[0-9a-f]{3,4}$/.test(s) ? `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}` : s.slice(0, 7);
};
const channels = (c) => [1, 3, 5].map((i) => parseInt(six(c).slice(i, i + 2), 16) || 0);
const toHex = (a) => `#${a.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
/** Color a moved towards b by k (0..1). */
export const mixColor = (a, b, k) => toHex(channels(a).map((v, i) => v + (channels(b)[i] - v) * k));
/** Relative luminance (WCAG). */
export function luminance(c) {
  const [r, g, b] = channels(c).map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Ink that reads on a color: near-black or white. */
export const inkOn = (c) => (luminance(c) > 0.36 ? "#101014" : "#ffffff");

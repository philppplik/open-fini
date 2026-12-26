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
/** Contrast ratio of two colors (WCAG), 1 to 21. */
export const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** How different two colors look (distance in OKLab): below about 0.13 they are easily taken for each other. */
export function colorDistance(a, b) {
  const lab = (c) => {
    const [r, g, bl] = channels(c).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
  };
  const [p, q] = [lab(a), lab(b)];
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

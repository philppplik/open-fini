// How people with a color vision deficiency see a design, which colors they mix up, and colors that work for everybody.
import { N_, tr } from "../../_shared/text.js";
import { parseColor, toHex } from "../../_shared/color.js";
import { canvas, pageBitmap } from "../../_shared/picture.js";
import {} from "../../_shared/tools.js";

/**
 * Simulation matrices for linear RGB at full severity, from G. M. Machado, M. M. Oliveira and L. A. F. Fernandes, "A
 * Physiologically-based Model for Simulation of Color Vision Deficiency", IEEE TVCG 15 (2009).
 */
export const TYPES = {
  protan: { label: N_("Red weak or blind"), share: N_("about 1 in 50 men"), m: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998] },
  deutan: { label: N_("Green weak or blind"), share: N_("about 1 in 16 men"), m: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881] },
  tritan: { label: N_("Blue blind"), share: N_("very rare"), m: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039] },
  gray: { label: N_("Without color (also a gray printout)"), share: "", m: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722] },
};

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

/** [r, g, b] (0-255) as somebody with this deficiency sees it. */
export function simulate(rgb, type) {
  const { m } = TYPES[type];
  const [r, g, b] = rgb.map((v) => toLinear(v / 255));
  return [0, 3, 6].map((i) => Math.round(255 * toSrgb(clamp01(m[i] * r + m[i + 1] * g + m[i + 2] * b))));
}

/** OKLab of an sRGB color (B. Ottosson, public domain formulas). */
export function oklab(rgb) {
  const [r, g, b] = rgb.map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
export function fromOklab([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.round(255 * toSrgb(clamp01(v))));
}
const distance = (a, b) => Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]));

const DIFFERENT = 0.13; // clearly another color for people with full color vision
const SAME = 0.07; // hard to tell apart

/** Colors of the layers with the layers that use them: [{ color, ids, names }], most used first. */
export function colorsOf(layers) {
  const found = new Map();
  const add = (value, l) => {
    const rgb = typeof value === "string" && /^#|^rgb/.test(value) ? parseColor(value) : null;
    if (!rgb) return;
    const color = toHex(rgb);
    if (!found.has(color)) found.set(color, { color, ids: [], names: [] });
    found.get(color).ids.push(l.id);
    found.get(color).names.push(l.name || l.type);
  };
  const walk = (list) => list.forEach((l) => (l.visible !== false && add(l.fill, l), walk(l.children || [])));
  walk(layers);
  return [...found.values()].sort((a, b) => b.ids.length - a.ids.length);
}

/** Pairs people mix up: [{ a, b, types }]. */
export function mixUps(colors, types = ["protan", "deutan", "tritan"]) {
  const out = [];
  for (let i = 0; i < colors.length; i++) for (let j = i + 1; j < colors.length; j++) {
    const [a, b] = [parseColor(colors[i]), parseColor(colors[j])];
    if (distance(a, b) < DIFFERENT) continue;
    const bad = types.filter((t) => distance(simulate(a, t), simulate(b, t)) < SAME);
    if (bad.length) out.push({ a: colors[i], b: colors[j], types: bad });
  }
  return out;
}

/** The color nearest to `color` (only lighter or darker) that nobody mixes up with the others. Null when there is none. */
export function betterColor(color, others) {
  const [L, a, b] = oklab(parseColor(color));
  for (let step = 0.02; step < 0.7; step += 0.02) for (const dir of L > 0.6 ? [1, -1] : [-1, 1]) {
    const l = L + dir * step;
    if (l < 0.15 || l > 0.97) continue;
    const hex = toHex(fromOklab([l, a, b]));
    if (others.every((o) => ["protan", "deutan", "tritan"].every((t) => distance(simulate(parseColor(hex), t), simulate(parseColor(o), t)) >= SAME + 0.03))) return hex;
  }
  return null;
}

export async function check(v, api) {
  const { layers } = await api.document.readLayers({ depth: 6 });
  const colors = colorsOf(layers).slice(0, 24);
  const pairs = mixUps(colors.map((c) => c.color), v.type === "all" || v.type === "gray" ? undefined : [v.type]).map((p) => {
    const change = betterColor(p.b, colors.map((c) => c.color).filter((c) => c !== p.b));
    return { ...p, change, ids: colors.find((c) => c.color === p.b).ids };
  });
  const notes = pairs.length ? [{ kind: "warning", text: tr("{n, plural, one {# pair of colors looks} other {# pairs of colors look}} almost the same to some people.", { n: pairs.length }) }] : [{ kind: "ok", text: colors.length < 2 ? tr("There are not enough colors to compare.") : tr("Everybody can tell the {n} colors of your layers apart.", { n: colors.length }) }];
  return { colors, pairs, notes };
}

/** Gives the layers of the second color of each pair the better one. */
export async function fix(api, pairs) {
  let n = 0;
  const done = new Set();
  for (const p of pairs) {
    if (!p.change || done.has(p.b)) continue;
    done.add(p.b);
    await api.document.callTool("set_style", { ids: p.ids, fill: p.change });
    n += p.ids.length;
  }
  return n;
}

export async function run(v, api) {
  const r = await check(v, api);
  const changed = v.fix && r.pairs.length ? await fix(api, r.pairs) : 0;
  return { notes: changed ? [...r.notes, { kind: "ok", text: tr("{n, plural, one {# layer} other {# layers}} changed.", { n: changed }) }] : r.notes, data: { colors: r.colors.map((c) => c.color), mixedUp: r.pairs.map(({ a, b, types, change }) => ({ a, b, types, better: change })), changed } };
}

/** The page as somebody with the chosen deficiency sees it. */
export async function view(v, api) {
  const type = v.type === "all" ? "deutan" : v.type;
  const { bitmap } = await pageBitmap(api, 480);
  const { c, x } = canvas(bitmap.width, bitmap.height);
  x.drawImage(bitmap, 0, 0);
  const img = x.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const lin = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
  const srgb = Uint8Array.from({ length: 4097 }, (_, i) => Math.round(255 * toSrgb(i / 4096)));
  const { m } = TYPES[type];
  for (let i = 0; i < d.length; i += 4) {
    const [r, g, b] = [lin[d[i]], lin[d[i + 1]], lin[d[i + 2]]];
    for (let k = 0; k < 3; k++) d[i + k] = srgb[Math.round(4096 * clamp01(m[k * 3] * r + m[k * 3 + 1] * g + m[k * 3 + 2] * b))];
  }
  x.putImageData(img, 0, 0);
  return { c, type };
}

export const CONTROLS = [
  { name: "type", label: "Look at it with", type: "select", default: "deutan", options: Object.entries(TYPES).map(([value, t]) => ({ value, label: t.label })), about: "protan, deutan, tritan or gray" },
  { name: "fix", label: "Change the colors", type: "switch", default: false, panel: false, about: "Also change the second color of each pair to a better one" },
];
export const TOOLS = { check: { description: "Finds colors of the open page that people with a color vision deficiency mix up, suggests the nearest better color, and changes the layers when `fix` is true.", controls: CONTROLS, app: true, run } };

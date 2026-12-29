// What an explanation claims is computed here before it is written: axes of symmetry, lengths, areas, and every equation
// that consists of numbers only. Pure.
import { compileExpr } from "../objects.js";

/**
 * Axes of symmetry of a polygon: [{ through: [x, y], angle }] with the angle in degrees (0 = horizontal, 90 = vertical).
 * Every axis goes through the center and through a corner or the middle of a side, so those are the ones to try.
 */
export function symmetryAxes(corners) {
  const n = corners.length;
  const c = centroid(corners);
  const size = Math.max(...corners.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
  const found = [];
  for (const q of corners.flatMap((p, i) => [p, mid(p, corners[(i + 1) % n])])) {
    const a = Math.atan2(q[1] - c[1], q[0] - c[0]);
    const mirror = ([x, y]) => {
      const [dx, dy] = [x - c[0], y - c[1]];
      return [c[0] + dx * Math.cos(2 * a) + dy * Math.sin(2 * a), c[1] + dx * Math.sin(2 * a) - dy * Math.cos(2 * a)];
    };
    const same = corners.every((p) => {
      const m = mirror(p);
      return corners.some((o) => Math.hypot(o[0] - m[0], o[1] - m[1]) < size * 1e-6);
    });
    const angle = Math.round((((a * 180) / Math.PI + 360) % 180) * 1e4) / 1e4 % 180;
    if (same && !found.some((f) => Math.abs(f.angle - angle) < 0.01)) found.push({ through: c, angle });
  }
  return found.sort((x, y) => x.angle - y.angle);
}
export const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
/** Mean of the corners; every axis of symmetry goes through it. */
export const centroid = (corners) => corners.reduce((s, p) => [s[0] + p[0] / corners.length, s[1] + p[1] / corners.length], [0, 0]);
export const area = (corners) => Math.abs(corners.reduce((s, p, i) => s + p[0] * corners[(i + 1) % corners.length][1] - corners[(i + 1) % corners.length][0] * p[1], 0)) / 2;
export const lengths = (corners) => corners.map((p, i) => Math.hypot(corners[(i + 1) % corners.length][0] - p[0], corners[(i + 1) % corners.length][1] - p[1]));

const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** TeX or typed arithmetic → text for compileExpr. */
function plain(src) {
  let s = String(src).replace(/\\left|\\right|\\,|\\;|\\!|\\ /g, "").replace(/\\[dt]?frac/g, "\\frac").replace(/\\(cdot|times)/g, "*").replace(/\\div/g, "/").replace(/\\pi/g, "pi");
  for (let i = 0; i < 20 && /\\(frac|sqrt)/.test(s); i++) {
    s = s.replace(/\\frac\s*(\{[^{}]*\}|\d)\s*(\{[^{}]*\}|\d)/g, (_, a, b) => `((${a.replace(/[{}]/g, "")})/(${b.replace(/[{}]/g, "")}))`).replace(/\\sqrt\s*\{([^{}]*)\}/g, "sqrt($1)").replace(/\^\s*\{([^{}]*)\}/g, "^($1)");
  }
  return s.replace(/\^\s*\{([^{}]*)\}/g, "^($1)").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => `^${[...m].map((c) => SUP.indexOf(c)).join("")}`).replace(/√\s*(\d+(?:\.\d+)?)/g, "sqrt($1)").replace(/√\s*\(/g, "sqrt(").replace(/[:÷]/g, "/").replace(/[–−]/g, "-").replace(/[{}]/g, (c) => (c === "{" ? "(" : ")"));
}
const comma = (s) => String(s).replace(/(\d),(\d)/g, "$1.$2");

/** The value of an expression of numbers, or null when it holds a variable, a unit or is incomplete. */
export function valueOf(src) {
  try {
    const f = compileExpr(plain(comma(src)), []);
    const v = f(0);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

const REL = /(<=|>=|!=|\\(?:approx|leq?|geq?|neq?|lt|gt)(?![a-z])|[=≈≤≥≠<>])/;
const NAMES = { "\\approx": "≈", "\\le": "≤", "\\leq": "≤", "\\ge": "≥", "\\geq": "≥", "\\ne": "≠", "\\neq": "≠", "\\lt": "<", "\\gt": ">", "<=": "≤", ">=": "≥", "!=": "≠" };
function holds(a, rel, b, bText) {
  const eps = Math.max(1, Math.abs(a), Math.abs(b)) * 1e-9;
  if (rel === "=") return Math.abs(a - b) <= eps;
  if (rel === "≈") {
    // right when it is the value rounded to the digits that are written
    const digits = /\.(\d+)\s*$/.exec(comma(bText))?.[1].length || 0;
    return Math.abs(a - b) <= 0.5 * 10 ** -digits + eps;
  }
  return { "≠": Math.abs(a - b) > eps, "<": a < b, ">": a > b, "≤": a <= b + eps, "≥": a >= b - eps }[rel];
}

/**
 * Checks a formula such as "3^2 + 4^2 = 5^2" or "\\frac12 + \\frac14 = \\frac34".
 * → { state: "right" | "wrong" | "open", text } ("open": letters in it, code cannot tell)
 */
export function checkFormula(src) {
  const parts = String(src).split(REL);
  if (parts.length < 3) return { state: "open", text: src };
  let checked = 0;
  for (let i = 1; i < parts.length; i += 2) {
    const [a, b] = [valueOf(parts[i - 1]), valueOf(parts[i + 1])];
    if (a === null || b === null) continue;
    if (!holds(a, NAMES[parts[i]] || parts[i], b, parts[i + 1])) return { state: "wrong", text: `${parts[i - 1].trim()} ${NAMES[parts[i]] || parts[i]} ${parts[i + 1].trim()}`, left: a, right: b };
    checked++;
  }
  return { state: checked === (parts.length - 1) / 2 ? "right" : "open", text: src };
}

/** The equations of numbers inside a sentence, checked. Those with units, letters or a percent sign are left alone. */
export function checkSentence(text) {
  const out = [];
  const re = /[\d(√][\d\s.,()+\-–−·×*/:^√⁰¹²³⁴⁵⁶⁷⁸⁹]*(?:[=≈≠<>≤≥]\s*[\d(√][\d\s.,()+\-–−·×*/:^√⁰¹²³⁴⁵⁶⁷⁸⁹]*)+/g;
  for (const m of String(text).matchAll(re)) {
    const lead = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length).slice(0, 1);
    if (/\p{L}$/u.test(lead) || /[%°€$+\-–−·×*/^]\s*$/.test(lead) || /[\p{L}%°€$]/u.test(after)) continue;
    out.push(checkFormula(m[0].replace(/[\s.,:]+$/, "")));
  }
  return out;
}

const WORDS = {
  de: ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf"],
  en: ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"],
};
export const numberText = (v, lang) => String(Math.round(v * 100) / 100).replace(".", lang === "de" ? "," : ".");

/**
 * Fills in what code knows: {axes(r)}, {area(r)}, {perimeter(r)}, {side(r, 2)}, {3 * 4}; with "in words" the number is
 * spelled out. `figure(id)` → { corners, scale } (px per unit).
 */
export function fill(text, figure, lang = "en") {
  return String(text).replace(/\{([^{}]+)\}/g, (_, inner) => {
    const words = /\s+in words$/.test(inner);
    const src = inner.replace(/\s+in words$/, "").trim();
    const m = /^(axes|area|perimeter|side)\(\s*([\w-]+)\s*(?:,\s*(\d+)\s*)?\)$/.exec(src);
    let v;
    if (m) {
      const { corners, scale = 1, round } = figure(m[2]);
      if (round) v = { axes: NaN, area: (Math.PI * round ** 2) / scale ** 2, perimeter: (2 * Math.PI * round) / scale, side: NaN }[m[1]];
      else if (!corners) v = NaN;
      else v = m[1] === "axes" ? symmetryAxes(corners).length : m[1] === "area" ? area(corners) / scale ** 2 : m[1] === "perimeter" ? lengths(corners).reduce((a, b) => a + b, 0) / scale : lengths(corners)[Number(m[3] || 1) - 1] / scale;
    } else v = valueOf(src) ?? NaN;
    if (!Number.isFinite(v)) throw new Error(`{${inner}} cannot be computed. Use {axes(id)}, {area(id)}, {perimeter(id)}, {side(id, 1)} or numbers.`);
    return words && WORDS[lang === "de" ? "de" : "en"][v] ? WORDS[lang === "de" ? "de" : "en"][v] : numberText(v, lang);
  });
}

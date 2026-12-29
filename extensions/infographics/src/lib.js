// Pictures for numbers that the chart tool does not draw: people, waffle, treemap, funnel, pyramid and time plan.
import { tr } from "../../_shared/text.js";
import { circle, contrast, f, group, line, path, poly, rect, svg, text } from "../../_shared/svg.js";
import {} from "../../_shared/tools.js";

export const PALETTES = {
  calm: ["#2f5d8a", "#4f9d9d", "#e0a458", "#c8553d", "#7a6c9d", "#8aa662"],
  warm: ["#c8553d", "#e07a5f", "#e9a23b", "#8f5e3b", "#a63d57", "#d9c16f"],
  fresh: ["#12806a", "#46a6d8", "#f2b134", "#ed553b", "#5b5ea6", "#97b83e"],
  gray: ["#2b2f36", "#565d68", "#8a919c", "#b3b8c0", "#6f7682", "#d3d6db"],
};

/** "Label: 12" lines (also tabs, semicolons and equals signs) → [{ label, value }]. */
export function parseData(input) {
  const rows = String(input).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = /^(.*?)\s*[:;=\t|]\s*(-?[\d.,\s]+?)\s*%?\s*$/.exec(l);
    const raw = m?.[2].replace(/\s/g, "");
    if (!m || !m[1]) throw new Error(tr("This line needs a name and a number, for example “Apples: 12”: {line}", { line: l.slice(0, 40) }));
    // 1.234,5 and 1,234.5 and 12,5
    const comma = raw.lastIndexOf(",") > raw.lastIndexOf(".") && !/^-?\d{1,3}(,\d{3})+$/.test(raw);
    const value = Number(comma ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(/,/g, ""));
    if (!Number.isFinite(value) || value < 0) throw new Error(tr("This is not a number of zero or more: {line}", { line: l.slice(0, 40) }));
    return { label: m[1], value };
  });
  if (!rows.length) throw new Error(tr("Enter one line for each item, for example “Apples: 12”."));
  if (rows.length > 40) throw new Error(tr("At most {n} lines fit into one picture.", { n: 40 }));
  return rows;
}

const day = (s) => {
  const t = Date.parse(`${s}T00:00:00Z`);
  return Number.isNaN(t) ? null : t / 864e5;
};
/** "Task: 2027-01-04 to 2027-01-15" or "Task: 1-3" → [{ label, from, to }], and whether the numbers are days. */
export function parsePlan(input) {
  let dates = null;
  const rows = String(input).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const d = /^(.+?)\s*[:;\t]\s*(\d{4}-\d\d-\d\d)(?:\s*(?:to|bis|–|-|\s)\s*(\d{4}-\d\d-\d\d))?$/.exec(l);
    const n = !d && /^(.+?)\s*[:;\t]\s*(\d+(?:\.\d+)?)(?:\s*(?:to|bis|–|-)\s*(\d+(?:\.\d+)?))?$/.exec(l);
    const m = d || n;
    if (!m) throw new Error(tr("This line needs a start and an end, for example “Design: 2027-01-04 to 2027-01-15” or “Design: 1-3”: {line}", { line: l.slice(0, 40) }));
    if (dates !== null && dates !== !!d) throw new Error(tr("Use either dates or numbers in all lines, not both."));
    dates = !!d;
    const from = d ? day(m[2]) : Number(m[2]);
    const to = m[3] ? (d ? day(m[3]) : Number(m[3])) : from;
    if (from === null || to === null) throw new Error(tr("This date does not exist: {line}", { line: l.slice(0, 40) }));
    if (to < from) throw new Error(tr("The end is before the start: {line}", { line: l.slice(0, 40) }));
    return { label: m[1], from, to: to + 1 }; // the last day or number counts too
  });
  if (!rows.length) throw new Error(tr("Enter one line for each task, for example “Design: 1-3”."));
  if (rows.length > 40) throw new Error(tr("At most {n} lines fit into one picture.", { n: 40 }));
  return { rows, dates };
}

/** Whole numbers that add up to `total` and keep the shares (largest remainder). */
export function shares(values, total) {
  const sum = values.reduce((a, b) => a + b, 0);
  if (!sum) throw new Error(tr("All numbers are zero."));
  const exact = values.map((v) => (v / sum) * total);
  const out = exact.map(Math.floor);
  const rest = exact.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let i = 0, n = total - out.reduce((a, b) => a + b, 0); i < n; i++) out[rest[i][1]]++;
  return out;
}

/** Squarified treemap: rectangles with areas like the values, as square as possible. */
export function treemap(values, x, y, w, h) {
  const sum = values.reduce((a, b) => a + b, 0);
  const items = values.map((v, i) => ({ i, a: (v / sum) * w * h })).filter((it) => it.a > 0).sort((p, q) => q.a - p.a);
  const out = [];
  let box = { x, y, w, h };
  const worst = (row, side) => {
    const s = row.reduce((n, it) => n + it.a, 0);
    return Math.max(...row.map((it) => Math.max((side * side * it.a) / (s * s), (s * s) / (side * side * it.a))));
  };
  const lay = (row) => {
    const s = row.reduce((n, it) => n + it.a, 0);
    const wide = box.w >= box.h;
    const t = s / (wide ? box.h : box.w);
    let at = wide ? box.y : box.x;
    for (const it of row) {
      const len = it.a / t;
      out[it.i] = wide ? { x: box.x, y: at, w: t, h: len } : { x: at, y: box.y, w: len, h: t };
      at += len;
    }
    box = wide ? { x: box.x + t, y: box.y, w: box.w - t, h: box.h } : { x: box.x, y: box.y + t, w: box.w, h: box.h - t };
  };
  let row = [];
  for (const it of items) {
    const side = Math.min(box.w, box.h);
    if (row.length && worst([...row, it], side) > worst(row, side)) lay(row), (row = []);
    row.push(it);
  }
  if (row.length) lay(row);
  return out;
}

const number = (n) => (typeof Intl === "undefined" ? String(n) : new Intl.NumberFormat(globalThis.openfini?.i18n?.locale || "en-US", { maximumFractionDigits: 2 }).format(n));
const on = (color) => (contrast("#ffffff", color).ratio >= 3.5 ? "#ffffff" : "#1b1f24");
/** Text cut to a width; letters are about 0.56 of the font size wide. */
const cut = (s, size, width) => {
  const n = Math.floor(width / (size * 0.56));
  return s.length <= n ? s : n < 3 ? "" : `${s.slice(0, n - 1).trimEnd()}…`;
};
const person = (x, y, s) => circle(x + s / 2, y + s * 0.17, s * 0.14) + `M${f(x + s * 0.3)} ${f(y + s * 0.36)}h${f(s * 0.4)}a${f(s * 0.08)} ${f(s * 0.08)} 0 0 1 ${f(s * 0.08)} ${f(s * 0.08)}v${f(s * 0.24)}h${f(-s * 0.1)}v${f(s * 0.28)}h${f(-s * 0.36)}v${f(-s * 0.28)}h${f(-s * 0.1)}v${f(-s * 0.24)}a${f(s * 0.08)} ${f(s * 0.08)} 0 0 1 ${f(s * 0.08)} ${f(-s * 0.08)}z`;

/** Legend with one line for each row; returns its layers. */
function legend(v, rows, colors, x, y, w, note) {
  const fs = Math.max(11, Math.min(16, v.height / 22));
  return rows.map((r, i) => path(rect(x, y + i * fs * 1.7, fs, fs), { fill: colors[i], id: `Color ${r.label}` }) + text(x + fs * 1.6, y + i * fs * 1.7 + fs * 0.86, cut(`${r.label}  ${note(r, i)}`, fs, w - fs * 1.6), { "font-size": fs, fill: v.ink })).join("");
}

function units(v, rows, colors, w, draw) {
  const count = shares(rows.map((r) => r.value), 100);
  const side = Math.min(v.height - v.top, w * 0.6);
  const s = side / 10;
  const of = count.flatMap((n, i) => Array(n).fill(i));
  let body = "";
  colors.slice(0, rows.length).forEach((c, k) => {
    const d = of.map((i, n) => (i === k ? draw((n % 10) * s, v.top + Math.floor(n / 10) * s, s) : "")).join("");
    body += path(d, { fill: c, id: rows[k].label });
  });
  return body + group("Legend", legend(v, rows, colors, side + 24, v.top + 4, w - side - 24, (_, i) => `${count[i]} %`));
}

const DRAW = {
  people: (v, rows, colors) => units(v, rows, colors, v.width, (x, y, s) => person(x + s * 0.05, y + s * 0.03, s * 0.94)),
  waffle: (v, rows, colors) => units(v, rows, colors, v.width, (x, y, s) => rect(x + s * 0.06, y + s * 0.06, s * 0.88, s * 0.88)),
  treemap(v, rows, colors) {
    return treemap(rows.map((r) => r.value), 0, v.top, v.width, v.height - v.top).map((b, i) => {
      if (!b) return "";
      const fs = Math.max(9, Math.min(26, Math.sqrt(b.w * b.h) / 8));
      const label = cut(rows[i].label, fs, b.w - fs);
      const fill = on(colors[i]);
      const words = b.h > fs * 1.6 && label ? text(b.x + fs * 0.6, b.y + fs * 1.3, label, { "font-size": fs, "font-weight": 600, fill }) + (b.h > fs * 2.9 ? text(b.x + fs * 0.6, b.y + fs * 2.5, cut(number(rows[i].value), fs, b.w - fs), { "font-size": fs * 0.85, fill }) : "") : "";
      return group(rows[i].label, path(rect(b.x + 1, b.y + 1, Math.max(0.5, b.w - 2), Math.max(0.5, b.h - 2)), { fill: colors[i] }) + words);
    }).join("");
  },
  funnel(v, rows, colors) {
    const max = Math.max(...rows.map((r) => r.value)) || 1;
    const h = (v.height - v.top) / rows.length;
    const w = v.width * 0.62;
    const half = (r) => Math.max(2, ((r.value / max) * w) / 2);
    const fs = Math.max(9, Math.min(18, h * 0.32));
    return rows.map((r, i) => {
      const y = v.top + i * h;
      const next = rows[i + 1] || r;
      const part = i && rows[0].value ? `  ·  ${Math.round((r.value / rows[0].value) * 100)} %` : "";
      return group(r.label, path(poly([[w / 2 - half(r), y + 1], [w / 2 + half(r), y + 1], [w / 2 + half(next), y + h - 1], [w / 2 - half(next), y + h - 1]]), { fill: colors[i] }) + text(w + 16, y + h / 2 - fs * 0.1, cut(r.label, fs, v.width - w - 16), { "font-size": fs, "font-weight": 600, fill: v.ink }) + text(w + 16, y + h / 2 + fs * 1.1, cut(number(r.value) + part, fs * 0.9, v.width - w - 16), { "font-size": fs * 0.9, fill: v.ink }));
    }).join("");
  },
  pyramid(v, rows, colors) {
    const H = v.height - v.top;
    const w = Math.min(v.width * 0.62, H * 1.2);
    const h = H / rows.length;
    const fs = Math.max(9, Math.min(18, h * 0.34));
    const x = (y) => ((y / H) * w) / 2;
    return rows.map((r, i) => group(r.label, path(poly([[w / 2 - x(i * h), v.top + i * h + 1], [w / 2 + x(i * h), v.top + i * h + 1], [w / 2 + x((i + 1) * h), v.top + (i + 1) * h - 1], [w / 2 - x((i + 1) * h), v.top + (i + 1) * h - 1]]), { fill: colors[i] }) + text(w + 16, v.top + (i + 0.5) * h + fs * 0.35, cut(`${r.label}  ${number(r.value)}`, fs, v.width - w - 16), { "font-size": fs, fill: v.ink }))).join("");
  },
  plan(v, rows, colors, dates) {
    const from = Math.min(...rows.map((r) => r.from));
    const to = Math.max(...rows.map((r) => r.to));
    const left = Math.min(v.width * 0.32, Math.max(...rows.map((r) => r.label.length)) * 8 + 16);
    const W = v.width - left;
    const x = (n) => left + ((n - from) / (to - from)) * W;
    const h = Math.min(44, (v.height - v.top - 24) / rows.length);
    const fs = Math.max(8, Math.min(14, h * 0.42));
    const every = [1, 2, 5, 7, 14, 28, 56, 91, 182, 365, 730].find((s) => ((to - from) / s) * 54 <= W) || Math.ceil((to - from) / 8);
    const name = (n) => !dates ? String(n) : typeof Intl === "undefined" ? new Date(n * 864e5).toISOString().slice(5, 10) : new Intl.DateTimeFormat(globalThis.openfini?.i18n?.locale || "en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(n * 864e5);
    let grid = "";
    let ticks = "";
    for (let n = from; n < to; n += every) (grid += line(x(n), v.top + 18, x(n), v.top + 24 + rows.length * h)), (ticks += text(x(n) + 3, v.top + 13, name(n), { "font-size": 10.5, fill: v.ink }));
    return group("Grid", path(grid, { fill: "none", stroke: v.ink, "stroke-width": 0.6, opacity: 0.3 })) + group("Scale", ticks) + rows.map((r, i) => {
      const y = v.top + 24 + i * h;
      return group(r.label, path(rect(x(r.from) + 1, y + h * 0.16, Math.max(2, x(r.to) - x(r.from) - 2), h * 0.68), { fill: colors[i] }) + text(0, y + h / 2 + fs * 0.35, cut(r.label, fs, left - 8), { "font-size": fs, fill: v.ink }));
    }).join("");
  },
};

export function make(v) {
  const plan = v.kind === "plan";
  const { rows, dates } = plan ? parsePlan(v.plan) : { rows: parseData(v.data) };
  const pal = v.palette === "own" ? null : PALETTES[v.palette];
  // more rows than colors: the palette repeats a little lighter each time, so neighbors stay apart
  const mix = (c, k) => `#${[1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * (1 - k) + 255 * k).toString(16).padStart(2, "0")).join("")}`;
  const colors = rows.map((_, i) => (pal ? mix(pal[i % pal.length], Math.min(0.6, Math.floor(i / pal.length) * 0.25)) : mix(v.color, Math.min(0.75, (i / rows.length) * 0.8))));
  const fs = Math.max(14, v.height / 16);
  const top = v.title ? fs * 1.9 : 0;
  const body = DRAW[v.kind]({ ...v, top }, rows, colors, dates);
  const notes = [];
  if (["people", "waffle"].includes(v.kind)) {
    if (rows.length > 6) notes.push({ kind: "warning", text: tr("More than six groups are hard to tell apart here. Put the small ones together.") });
    else notes.push({ kind: "ok", text: tr("Each symbol stands for one percent.") });
  }
  if (v.kind === "funnel" && rows.some((r, i) => i && r.value > rows[i - 1].value)) notes.push({ kind: "warning", text: tr("A funnel should get narrower: one step is larger than the one before.") });
  return { svg: svg(v.width, v.height, (v.title ? text(0, fs * 1.05, v.title, { "font-size": fs, "font-weight": 700, fill: v.ink, id: "Title" }) : "") + body), name: "Infographic", title: v.title || tr("Infographic"), width: v.width, height: v.height, notes };
}

export const CONTROLS = [
  { name: "kind", label: "Kind of picture", type: "select", default: "people", options: [{ value: "people", label: "People: how many out of 100" }, { value: "waffle", label: "Squares: how many out of 100" }, { value: "treemap", label: "Areas of different size (treemap)" }, { value: "funnel", label: "Funnel: how many are left" }, { value: "pyramid", label: "Pyramid: levels" }, { value: "plan", label: "Time plan" }], about: "people and waffle: shares of 100; treemap; funnel; pyramid; plan: a time plan (Gantt)" },
  { name: "data", label: "Your numbers", type: "textarea", rows: 5, default: "By train: 46\nBy bike: 31\nBy car: 23", when: (v) => v.kind !== "plan", hint: "One line for each item: name, colon, number.", about: "Lines like “Apples: 12” (all kinds but plan)" },
  { name: "plan", label: "Your tasks", type: "textarea", rows: 5, default: "Idea: 1-2\nDesign: 2-5\nBuild: 4-9\nTest: 8-10", when: (v) => v.kind === "plan", hint: "Name, colon, start and end: numbers or dates like 2027-01-04 to 2027-01-15.", about: "For plan: lines like “Design: 2027-01-04 to 2027-01-15” or “Design: 1-3”" },
  { name: "title", label: "Title", type: "text", default: "" },
  { name: "palette", label: "Colors", type: "select", default: "calm", options: [{ value: "calm", label: "Calm" }, { value: "warm", label: "Warm" }, { value: "fresh", label: "Fresh" }, { value: "gray", label: "Gray" }, { value: "own", label: "Shades of my color" }] },
  { name: "color", label: "My color", type: "color", default: "#2f5d8a", when: (v) => v.palette === "own" },
  { name: "ink", label: "Text color", type: "color", default: "#1f2a37", more: true },
  { name: "width", label: "Width", type: "number", min: 200, max: 4000, default: 640, unit: "px", more: true },
  { name: "height", label: "Height", type: "number", min: 120, max: 4000, default: 360, unit: "px", more: true },
];
export const TOOLS = { make: { description: "Draws infographics that charts cannot: people or squares out of 100, treemap, funnel, pyramid and a time plan (Gantt), from simple lines of text. Placed as editable shapes. For bars, lines and pies use add_chart.", controls: CONTROLS, run: make } };

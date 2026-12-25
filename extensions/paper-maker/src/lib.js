// Paper to print: ruled, squared, dotted, isometric and music paper, calendars, weekly plans and habit trackers, exact in millimeters.
import { N_, tr } from "../../_shared/text.js";
import { circle, f, group, line, path, rect, svg, text } from "../../_shared/svg.js";
import {} from "../../_shared/tools.js";

export const PAPERS = { a3: [297, 420], a4: [210, 297], a5: [148, 210], a6: [105, 148], letter: [215.9, 279.4], legal: [215.9, 355.6], tabloid: [279.4, 431.8] };
const locale = () => globalThis.openfini?.i18n?.locale || "en-US";
const ENGLISH = { month: "January February March April May June July August September October November December".split(" "), weekday: "Sun Mon Tue Wed Thu Fri Sat".split(" ") };
// the installed command line has no Intl
const names = (part, list) => list.map((d) => typeof Intl === "undefined" ? ENGLISH[part][part === "month" ? d.getUTCMonth() : d.getUTCDay()] : new Intl.DateTimeFormat(locale(), { [part]: part === "month" ? "long" : "short", timeZone: "UTC" }).format(d));
/** Short names of the days, starting with Monday or Sunday. */
export const dayNames = (monday) => names("weekday", Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, (monday ? 1 : 7) + i))));

/** ISO week number of a date. */
export function isoWeek(y, m, d) {
  const t = new Date(Date.UTC(y, m, d));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}

/** Weeks of a month as rows of 7 days (0 = outside the month). */
export function weeks(year, month, monday) {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  const lead = monday ? (first + 6) % 7 : first;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells = [...Array(lead).fill(0), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(0);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}

const steps = (from, to, by) => Array.from({ length: Math.floor((to - from) / by + 1e-6) + 1 }, (_, i) => from + i * by);

const KINDS = {
  lines: (v, b) => [{ name: "Lines", d: steps(b.y + v.spacing, b.y + b.h, v.spacing).map((y) => line(b.x, y, b.x + b.w, y)).join("") }, v.edge && { name: "Margin", d: line(b.x + 25, b.y, b.x + 25, b.y + b.h), color: "#d9534f" }],
  grid: (v, b) => {
    const [w, h] = [Math.floor(b.w / v.spacing + 1e-6) * v.spacing, Math.floor(b.h / v.spacing + 1e-6) * v.spacing];
    const [x, y] = [b.x + (b.w - w) / 2, b.y + (b.h - h) / 2];
    const d = (by) => steps(x, x + w, by).map((q) => line(q, y, q, y + h)).join("") + steps(y, y + h, by).map((q) => line(x, q, x + w, q)).join("");
    return [{ name: "Grid", d: d(v.spacing) }, v.bold > 0 && { name: "Strong lines", d: d(v.spacing * v.bold), width: v.thickness * 2.5 }];
  },
  dots: (v, b) => [{ name: "Dots", fill: true, d: steps(b.y, b.y + b.h, v.spacing).map((y) => steps(b.x, b.x + b.w, v.spacing).map((x) => circle(x, y, Math.max(0.15, v.thickness))).join("")).join("") }],
  isometric: (v, b) => {
    const dx = v.spacing * Math.cos(Math.PI / 6);
    let d = steps(b.x, b.x + b.w, dx).map((x) => line(x, b.y, x, b.y + b.h)).join("");
    const k = Math.tan(Math.PI / 6);
    const rise = b.w * k;
    // lines y = c ± k·x, cut at the top and the bottom of the area
    for (let c = -Math.ceil(rise / v.spacing) * v.spacing; c <= b.h + rise; c += v.spacing) for (const s of [1, -1]) {
      const at = (y) => (s * (y - c)) / k;
      const lo = Math.max(0, Math.min(at(0), at(b.h)));
      const hi = Math.min(b.w, Math.max(at(0), at(b.h)));
      if (hi - lo > 0.01) d += line(b.x + lo, b.y + c + s * k * lo, b.x + hi, b.y + c + s * k * hi);
    }
    return [{ name: "Lines", d }];
  },
  music: (v, b) => {
    const gap = 2;
    const staff = gap * 4;
    const n = Math.floor((b.h + v.spacing) / (staff + v.spacing));
    const pad = n > 1 ? (b.h - n * staff) / (n - 1) : 0;
    return [{ name: "Staves", d: steps(0, n - 1, 1).map((i) => [0, 1, 2, 3, 4].map((l) => line(b.x, b.y + i * (staff + pad) + l * gap, b.x + b.w, b.y + i * (staff + pad) + l * gap)).join("")).join("") }];
  },
  cornell: (v, b) => [{ name: "Lines", d: steps(b.y + 18, b.y + b.h - 50, v.spacing).map((y) => line(b.x + 60, y, b.x + b.w, y)).join("") }, { name: "Areas", d: line(b.x, b.y + 12, b.x + b.w, b.y + 12) + line(b.x + 55, b.y + 12, b.x + 55, b.y + b.h - 48) + line(b.x, b.y + b.h - 48, b.x + b.w, b.y + b.h - 48), width: v.thickness * 2.5 }],
};

function calendar(v, b) {
  const monday = v.start === "monday";
  const m = Number(v.month) - 1;
  const rows = weeks(v.year, m, monday);
  const side = v.weeknumbers ? 8 : 0;
  const head = 24;
  const [cw, ch] = [(b.w - side) / 7, (b.h - head) / rows.length];
  const fs = Math.min(cw * 0.22, 5.5);
  const ink = { fill: v.ink };
  const title = text(b.x, b.y + 11, `${names("month", [new Date(Date.UTC(v.year, m, 1))])[0]} ${v.year}`, { "font-size": Math.min(11, b.w * 0.07), "font-weight": 700, ...ink });
  const dn = dayNames(monday).map((d, i) => text(b.x + side + (i + 0.5) * cw, b.y + 20, d, { "font-size": fs * 0.8, "text-anchor": "middle", ...ink })).join("");
  let nums = "";
  let wk = "";
  let sun = "";
  rows.forEach((r, j) => {
    r.forEach((d, i) => {
      const x = b.x + side + i * cw;
      const y = b.y + head + j * ch;
      const weekend = monday ? i > 4 : i === 0 || i === 6;
      if (weekend) sun += rect(x, y, cw, ch);
      if (d) nums += text(x + 1.8, y + fs + 0.8, d, { "font-size": fs, "font-weight": weekend ? 700 : 400, ...ink });
    });
    const day = r.find(Boolean);
    if (v.weeknumbers) wk += text(b.x + 3, b.y + head + j * ch + fs + 0.8, isoWeek(v.year, m, day), { "font-size": fs * 0.65, "text-anchor": "middle", fill: v.color });
  });
  const lines = [...Array(8)].map((_, i) => line(b.x + side + i * cw, b.y + head, b.x + side + i * cw, b.y + b.h)).join("") + [...Array(rows.length + 1)].map((_, j) => line(b.x + side, b.y + head + j * ch, b.x + b.w, b.y + head + j * ch)).join("");
  return group("Weekends", path(sun, { fill: v.color, opacity: 0.12 })) + group("Lines", path(lines, { fill: "none", stroke: v.color, "stroke-width": v.thickness })) + group("Title", title) + group("Days", dn) + group("Dates", nums) + group("Week numbers", wk);
}

function week(v, b) {
  const dn = names("weekday", Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2024, 0, (v.start === "monday" ? 1 : 7) + i))));
  const [cols, rows] = b.w > b.h ? [4, 2] : [2, 4];
  const g = 4;
  const [cw, ch] = [(b.w - g * (cols - 1)) / cols, (b.h - g * (rows - 1)) / rows];
  let boxes = "";
  let inner = "";
  let t = "";
  [...dn, tr("Notes")].forEach((name, i) => {
    const x = b.x + (i % cols) * (cw + g);
    const y = b.y + Math.floor(i / cols) * (ch + g);
    boxes += rect(x, y, cw, ch);
    t += text(x + 3, y + 6, name, { "font-size": 4.2, "font-weight": 700, fill: v.ink });
    inner += steps(y + 9 + v.spacing, y + ch - 3, v.spacing).map((q) => line(x + 3, q, x + cw - 3, q)).join("");
  });
  return group("Lines", path(inner, { fill: "none", stroke: v.color, "stroke-width": v.thickness })) + group("Boxes", path(boxes, { fill: "none", stroke: v.color, "stroke-width": v.thickness * 2 })) + group("Days", t);
}

function habits(v, b) {
  const days = new Date(Date.UTC(v.year, Number(v.month), 0)).getUTCDate();
  const label = Math.min(45, b.w * 0.25);
  const c = (b.w - label) / days;
  const rh = Math.max(6, Math.min(10, c * 1.4));
  const rows = Math.floor((b.h - 24) / rh);
  const top = b.y + 20;
  const lines = [...Array(days + 1)].map((_, i) => line(b.x + label + i * c, top, b.x + label + i * c, top + rows * rh)).join("") + [...Array(rows + 1)].map((_, j) => line(b.x, top + j * rh, b.x + b.w, top + j * rh)).join("");
  const nums = [...Array(days)].map((_, i) => text(b.x + label + (i + 0.5) * c, top - 1.5, i + 1, { "font-size": Math.min(3, c * 0.6), "text-anchor": "middle", fill: v.ink })).join("");
  return group("Grid", path(lines, { fill: "none", stroke: v.color, "stroke-width": v.thickness })) + group("Days", nums) + group("Title", text(b.x, b.y + 9, `${names("month", [new Date(Date.UTC(v.year, Number(v.month) - 1, 1))])[0]} ${v.year}`, { "font-size": 8, "font-weight": 700, fill: v.ink }));
}

export function make(v) {
  const [pw, ph] = PAPERS[v.paper];
  const [w, h] = v.landscape ? [ph, pw] : [pw, ph];
  const b = { x: v.margin, y: v.margin, w: w - 2 * v.margin, h: h - 2 * v.margin };
  if (b.w < 40 || b.h < 40) throw new Error(tr("The margins leave no room. Make them smaller."));
  const drawn = { calendar, week, habits }[v.kind]?.(v, b) ?? KINDS[v.kind](v, b).filter(Boolean).map((l) => group(l.name, path(l.d, l.fill ? { fill: v.color } : { fill: "none", stroke: l.color || v.color, "stroke-width": l.width || v.thickness }))).join("");
  const notes = [{ kind: "ok", text: tr("{w} × {h} mm, exact when you print at 100 %.", { w: f(w), h: f(h) }) }];
  if (v.margin < 4) notes.push({ kind: "warning", text: tr("Most printers cannot print the outer 4 mm of the paper.") });
  return { svg: svg(w, h, path(rect(0, 0, w, h), { fill: "#ffffff", id: "Paper" }) + drawn), name: "Paper", title: tr("Paper"), width: w, height: h, unit: "mm", notes };
}

const date = (v) => ["calendar", "habits"].includes(v.kind);
const now = new Date();
export const CONTROLS = [
  { name: "kind", label: "What to print", type: "select", default: "calendar", options: [
    { value: "calendar", label: "Month calendar", group: "Plan" }, { value: "week", label: "Weekly plan", group: "Plan" }, { value: "habits", label: "Habit tracker", group: "Plan" },
    { value: "lines", label: "Ruled paper", group: "Write" }, { value: "cornell", label: "Lecture notes (keywords, notes, summary)", group: "Write" }, { value: "dots", label: "Dotted paper", group: "Write" }, { value: "grid", label: "Squared paper", group: "Write" },
    { value: "isometric", label: "Isometric paper", group: "Draw and play" }, { value: "music", label: "Music paper", group: "Draw and play" }] },
  { name: "month", label: "Month", type: "select", default: String(now.getMonth() + 1), when: date, options: Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: String(i + 1).padStart(2, "0") })), about: "Month 1-12 for calendar and habits (default: now)" },
  { name: "year", label: "Year", type: "number", min: 1900, max: 2200, default: now.getFullYear(), when: date, about: "Year for calendar and habits (default: now)" },
  { name: "paper", label: "Paper", type: "select", default: "a4", options: [{ value: "a4", label: "A4" }, { value: "a5", label: "A5" }, { value: "a6", label: "A6" }, { value: "a3", label: "A3" }, { value: "letter", label: "US Letter" }, { value: "legal", label: "US Legal" }, { value: "tabloid", label: "US Tabloid" }] },
  { name: "landscape", label: "Landscape", type: "switch", default: false },
  { name: "spacing", label: "Distance", type: "range", min: 2, max: 30, step: 0.5, default: 5, auto: (v) => ({ lines: 8, cornell: 7, music: 10, week: 8 })[v.kind] ?? 5, unit: "mm", when: (v) => !date(v), about: "Distance of the lines or dots in mm" },
  { name: "start", label: "The week starts on", type: "segmented", options: [{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }], when: (v) => ["calendar", "week"].includes(v.kind), more: true },
  { name: "weeknumbers", label: "Week numbers", type: "switch", default: false, when: (v) => v.kind === "calendar", more: true },
  { name: "bold", label: "Stronger line every", type: "number", min: 0, max: 20, default: 0, when: (v) => v.kind === "grid", more: true, hint: "Number of squares; 0 for none." },
  { name: "edge", label: "Red margin line", type: "switch", default: false, when: (v) => v.kind === "lines", more: true },
  { name: "margin", label: "Margin", type: "range", min: 0, max: 40, default: 12, unit: "mm", more: true },
  { name: "thickness", label: "Line width", type: "range", min: 0.05, max: 1, step: 0.05, default: 0.15, unit: "mm", more: true },
  { name: "color", label: "Line color", type: "color", default: "#8fa3b8", more: true },
  { name: "ink", label: "Text color", type: "color", default: "#1f2a37", when: (v) => ["calendar", "week", "habits"].includes(v.kind), more: true },
];
export const TOOLS = { make: { description: "Draws paper to print, exact in millimeters: month calendar, weekly plan, habit tracker, ruled, squared, dotted, isometric, music and lecture-note paper. Placed as shapes and text on a page of that size.", controls: CONTROLS, run: make } };

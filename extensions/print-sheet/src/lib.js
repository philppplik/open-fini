// Many copies of a card, label or badge on one sheet, with crop marks. The cards are pages of the open design.
import { N_, tr } from "../../_shared/text.js";
import { esc, f, group, line, path, rect, svg, text } from "../../_shared/svg.js";
import {} from "../../_shared/tools.js";

export const SHEETS = { a4: [210, 297], a3: [297, 420], letter: [215.9, 279.4], tabloid: [279.4, 431.8], sra3: [320, 450] };

/** Where the cards go: the turn of the sheet that holds more, centered. Lengths in mm; the card size includes the bleed. */
export function arrange(v, card) {
  const [a, b] = SHEETS[v.paper];
  const trim = { w: card.w - 2 * v.bleed, h: card.h - 2 * v.bleed };
  if (trim.w < 5 || trim.h < 5) throw new Error(tr("The cards are smaller than their cutting allowance. Set it to 0 if your design has none."));
  const mark = v.marks ? 7 : 0; // room for the crop marks at the edge
  const fit = ([w, h]) => {
    const gap = Math.max(v.gap, 0);
    const n = (room, size) => Math.max(0, Math.floor((room - 2 * Math.max(v.margin, mark) + gap + 1e-6) / (size + gap)));
    const cols = n(w, card.w);
    const rows = n(h, card.h);
    const [uw, uh] = [cols * card.w + (cols - 1) * gap, rows * card.h + (rows - 1) * gap];
    return { w, h, cols, rows, count: cols * rows, x: (w - uw) / 2, y: (h - uh) / 2, gap };
  };
  const plans = v.turn === "portrait" ? [fit([a, b])] : v.turn === "landscape" ? [fit([b, a])] : [fit([a, b]), fit([b, a])];
  const best = plans.sort((x, y) => y.count - x.count)[0];
  const isPaper = Object.values(SHEETS).some(([w, h]) => Math.abs(Math.min(card.w, card.h) - w) < 1 && Math.abs(Math.max(card.w, card.h) - h) < 1);
  if (!best.count && isPaper) throw new Error(tr("This page is a whole sheet of paper already. Open the design of one card."));
  if (!best.count) throw new Error(tr("One card of {w} × {h} mm does not fit on this paper. Choose larger paper or a smaller margin.", { w: f(card.w), h: f(card.h) }));
  const cells = [];
  for (let j = 0; j < best.rows; j++) for (let i = 0; i < best.cols; i++) cells.push({ x: best.x + i * (card.w + best.gap), y: best.y + j * (card.h + best.gap) });
  return { ...best, cells, trim, card };
}

/** Crop marks outside the block of cards: they show every cut and are cut off with the waste. */
export function cropMarks(p, bleed) {
  const [x0, y0] = [p.cells[0].x, p.cells[0].y];
  const last = p.cells.at(-1);
  const [x1, y1] = [last.x + p.card.w, last.y + p.card.h];
  const edges = (axis, size) => [...new Set(p.cells.flatMap((c) => [c[axis] + bleed, c[axis] + size - bleed]).map((n) => +n.toFixed(3)))].sort((a, b) => a - b);
  const [near, far] = [2, 6];
  return edges("x", p.card.w).map((x) => line(x, y0 - far, x, y0 - near) + line(x, y1 + near, x, y1 + far)).join("") + edges("y", p.card.h).map((y) => line(x0 - far, y, x0 - near, y) + line(x1 + near, y, x1 + far, y)).join("");
}

/** Page number (0-based) for each place on the sheet, -1 for an empty one. */
export function assign(v, count, info) {
  if (v.what === "same") return Array(count).fill(info.index);
  const start = (Math.min(v.sheet, Math.ceil(info.count / count)) - 1) * count;
  return Array.from({ length: count }, (_, i) => (start + i < info.count ? start + i : -1));
}

const mmOf = (info) => ({ w: (info.width / info.dpi) * 25.4, h: (info.height / info.dpi) * 25.4 });
const base64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

async function plan(v, api) {
  const info = await api?.document.pageInfo();
  if (!info || info.kind !== "design") throw new Error(tr("Open the design of your card first. Each of its pages is one card."));
  const p = arrange(v, mmOf(info));
  const pages = assign(v, p.count, info);
  const notes = [{ kind: "ok", text: tr("{n, plural, one {# card} other {# cards}} of {w} × {h} mm on one sheet.", { n: pages.filter((x) => x >= 0).length, w: f(p.trim.w), h: f(p.trim.h) }) }];
  const sheets = v.what === "each" ? Math.ceil(info.count / p.count) : 1;
  if (sheets > 1) notes.push({ kind: "warning", text: tr("Your {n} pages need {sheets} sheets. Choose the number of the sheet and insert one after the other.", { n: info.count, sheets }) });
  if (!v.bleed) notes.push({ kind: "warning", text: tr("No cutting allowance: if a color reaches the edge of your card, a white line can remain after cutting. Make the design 3 mm larger on each side and enter 3 here.") });
  else if (v.gap < 1 && v.marks) notes.push({ kind: "ok", text: tr("The allowance of neighboring cards touches; cut twice between them.") });
  return { info, p, pages, notes };
}

const sheetSvg = (v, p, body) => svg(p.w, p.h, path(rect(0, 0, p.w, p.h), { fill: "#ffffff", id: "Paper" }) + body + (v.marks ? group("Crop marks", path(cropMarks(p, v.bleed), { fill: "none", stroke: "#000000", "stroke-width": 0.1 })) : ""));
const result = (v, p, body, notes) => ({ svg: sheetSvg(v, p, body), name: "Print Sheet", title: tr("Print Sheet"), width: p.w, height: p.h, unit: "mm", fresh: true, notes, data: { perSheet: p.count } });

/** The real sheet: every page used is drawn once as a picture with the resolution asked for. */
export async function make(v, api) {
  const { info, p, pages, notes } = await plan(v, api);
  const used = [...new Set(pages.filter((x) => x >= 0))];
  const pictures = new Map();
  let size = 0;
  for (const page of used) {
    const scale = Math.min(8, (v.dpi * p.card.w) / 25.4 / info.width);
    let r = await api.document.export({ format: "png", scale, page });
    if (r.data.length * used.length > 1_800_000) r = await api.document.export({ format: "jpg", quality: 0.92, scale, page });
    size += r.data.length;
    if (size > 2_400_000) throw new Error(tr("The pictures are too large for one sheet. Choose a lower print quality."));
    pictures.set(page, `data:${r.mime};base64,${base64(r.data)}`);
  }
  let body = "";
  const first = new Map();
  p.cells.forEach((c, i) => {
    const page = pages[i];
    if (page < 0) return;
    if (!first.has(page)) {
      first.set(page, c);
      body += `<image id="card${page + 1}" x="${f(c.x)}" y="${f(c.y)}" width="${f(p.card.w)}" height="${f(p.card.h)}" preserveAspectRatio="none" href="${esc(pictures.get(page))}"/>`;
    } else body += `<use href="#card${page + 1}" x="${f(c.x - first.get(page).x)}" y="${f(c.y - first.get(page).y)}"/>`;
  });
  return result(v, p, body, notes);
}

/** A quick picture of the sheet with numbered boxes. */
export async function preview(v, api) {
  const { p, pages, notes } = await plan(v, api);
  const s = Math.min(p.trim.w, p.trim.h) * 0.4;
  const boxes = p.cells.map((c, i) => (pages[i] < 0 ? "" : path(rect(c.x, c.y, p.card.w, p.card.h), { fill: "#c9d8f0" }) + path(rect(c.x + v.bleed, c.y + v.bleed, p.trim.w, p.trim.h), { fill: "#e8effa", stroke: "#4a6fa5", "stroke-width": 0.4 }) + text(c.x + p.card.w / 2, c.y + p.card.h / 2 + s * 0.35, pages[i] + 1, { "font-size": s, "text-anchor": "middle", fill: "#4a6fa5" }))).join("");
  return result(v, p, boxes, notes);
}

export const CONTROLS = [
  { name: "what", label: "What goes on the sheet", type: "segmented", options: [{ value: "same", label: "This page, many times" }, { value: "each", label: "Every page once" }], about: "same: copies of the current page; each: every page of the document once" },
  { name: "paper", label: "Paper", type: "select", default: "a4", options: [{ value: "a4", label: "A4" }, { value: "a3", label: "A3" }, { value: "letter", label: "US Letter" }, { value: "tabloid", label: "US Tabloid" }, { value: "sra3", label: "SRA3 (print shop)" }] },
  { name: "bleed", label: "Cutting allowance in your design (bleed)", type: "number", min: 0, max: 20, step: 0.5, default: 0, unit: "mm", hint: "Extra edge on each side that is cut off, usually 3 mm. 0 if your page has the size of the finished card." },
  { name: "marks", label: "Crop marks", type: "switch", default: true },
  { name: "sheet", label: "Sheet number", type: "number", min: 1, max: 500, default: 1, when: (v) => v.what === "each", about: "Which sheet, when the pages need several (for `each`)" },
  { name: "gap", label: "Space between the cards", type: "number", min: 0, max: 50, step: 0.5, default: 0, unit: "mm", more: true },
  { name: "margin", label: "Free edge of the paper", type: "number", min: 0, max: 50, step: 0.5, default: 5, unit: "mm", more: true },
  { name: "turn", label: "Paper direction", type: "select", default: "auto", more: true, options: [{ value: "auto", label: "Whatever holds more cards" }, { value: "portrait", label: "Portrait" }, { value: "landscape", label: "Landscape" }] },
  { name: "dpi", label: "Print quality", type: "select", default: "300", more: true, options: [{ value: "150", label: "Draft (150 dpi)" }, { value: "300", label: "Normal (300 dpi)" }, { value: "600", label: "Fine (600 dpi)" }] },
];
export const TOOLS = { make: { description: "Puts many copies of the current page (business card, label, ticket), or every page once (name badges), on one sheet of paper with crop marks. Opens the sheet as a new document. The cards are placed as pictures.", controls: CONTROLS, app: true, run: make, preview } };

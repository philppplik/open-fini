// What a finished document contains, as plain facts for the checks in tasks.mjs. Reads the saved files only.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openInput, officeModel } from "../../cli/lib/project.mjs";
import { readPng } from "../../cli/lib/png-read.mjs";

const CLI = fileURLToPath(new URL("../../cli/ofini.mjs", import.meta.url));
const mul = (p, m) => [p[0] * m[0] + p[2] * m[1], p[1] * m[0] + p[3] * m[1], p[0] * m[2] + p[2] * m[3], p[1] * m[2] + p[3] * m[3], p[0] * m[4] + p[2] * m[5] + p[4], p[1] * m[4] + p[3] * m[5] + p[5]];

/** [{ name, bytes, studio? }] → facts, one entry per document. */
export async function readFacts(files) {
  const out = [];
  for (const f of files) {
    const { doc } = await openInput(new Uint8Array(f.bytes), f.name.endsWith(".ofini") ? f.name : `${f.name}.ofini`);
    await officeModel(doc);
    const json = doc.toJSON();
    out.push({
      name: f.name.replace(/\.ofini$/, ""),
      kind: doc.office?.kind || (doc.web ? "code" : doc.studio),
      model: doc.office?.model || null,
      pages: json.pages || [],
      masters: json.masters || [],
      stories: json.stories || {},
      files: Object.fromEntries([...(doc.web?.files || [])].map(([p, v]) => [p, v.text ?? `${v.bytes?.length} bytes`])),
      pixels: Object.fromEntries([...(doc.pixels || [])].map(([id, c]) => [id, c?._bytes || null])),
      bytes: f.bytes,
      path: f.path,
    });
  }
  return out;
}

export const byKind = (docs, kind) => docs.find((d) => d.kind === kind);

/** Every visible layer of a page: { node, m, box: { x, y, w, h } } in page coordinates (box: unrotated layers with a size). */
export function layers(page) {
  const out = [];
  const walk = (node, m, top) => {
    const at = mul(m, node.m || [1, 0, 0, 1, 0, 0]);
    if (node.visible === false) return;
    if (!top) out.push({ node, m: at, box: { x: at[4], y: at[5], w: (node.w || 0) * at[0], h: (node.h || 0) * at[3] } });
    for (const c of node.children || []) walk(c, at, false);
  };
  walk(page.root, [1, 0, 0, 1, 0, 0], true);
  return out;
}

export const storyText = (doc, node) => (doc.stories[node.storyId]?.story.paragraphs || []).map((p) => p.runs.map((r) => r.text).join("")).join("\n");
export const texts = (doc, page) => layers(page).filter((l) => l.node.type === "text").map((l) => ({ ...l, text: storyText(doc, l.node) }));

export function rgb(color) {
  const s = String(color || "").trim().replace("#", "");
  const hex = s.length === 3 || s.length === 4 ? [...s].map((c) => c + c).join("") : s;
  return /^[0-9a-f]{6}/i.test(hex) ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : null;
}

/** { h: 0–360, s: 0–1, v: 0–1 } */
export function hsv(color) {
  const c = rgb(color);
  if (!c) return { h: -1, s: 0, v: 0 };
  const [r, g, b] = c.map((x) => x / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = !d ? -1 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h < 0 ? -1 : h * 60, s: max ? d / max : 0, v: max };
}

export function contrast(a, b) {
  const lum = (c) => {
    const [r, g, bl] = rgb(c).map((x) => ((x /= 255) <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  if (!rgb(a) || !rgb(b)) return 0;
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Average brightness (0–255), share of blown-out pixels and average distance between the color channels. */
export function imageStats(png) {
  const { width, height, data } = readPng(png);
  const n = width * height;
  let light = 0;
  let white = 0;
  let chroma = 0;
  for (let i = 0; i < n * 4; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    light += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (Math.min(r, g, b) >= 250) white++;
    chroma += Math.max(r, g, b) - Math.min(r, g, b);
  }
  return { width, height, light: light / n, white: white / n, chroma: chroma / n };
}

export const samePixels = (a, b) => !!a && !!b && Buffer.from(readPng(a).data).equals(Buffer.from(readPng(b).data));

/** The computed values of a spreadsheet, as the person sees them. */
export function sheetValues(doc) {
  const csv = execFileSync(process.execPath, [CLI, "export", doc.path, "-t", "csv", "-o", "-"], { encoding: "utf8" });
  return csv.trim().split(/\r?\n/).map((l) => l.split(/[,;]/).map((c) => c.replace(/^"|"$/g, "")));
}

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** "1,250.50 €" and "1.250,50" → 1250.5 */
export function number(v) {
  let s = String(v ?? "").replace(/[^\d.,-]/g, "");
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  return s === "" ? NaN : Number(s.replace(/,/g, ""));
}

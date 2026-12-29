// Every icon file a website, a phone app or a computer program needs, from one square design.
import { N_, tr } from "../../_shared/text.js";
import { canvas, encode, pageBitmap, shown, shrink } from "../../_shared/picture.js";
import { zipStore } from "../../_shared/zip.js";
import {} from "../../_shared/tools.js";

const png = (path, size, look = "plain") => ({ path, size, look });
/**
 * The files for the chosen targets. `look`: "plain" (as designed), "filled" (on the background color, no transparency),
 * "safe" (filled, with a wide edge because the system cuts a circle or another shape out of it).
 */
export function plan(v) {
  const files = [];
  if (v.website) {
    files.push({ path: "website/favicon.ico", ico: [16, 32, 48] }, png("website/icon-192.png", 192), png("website/icon-512.png", 512), png("website/icon-maskable-512.png", 512, "safe"), png("website/apple-touch-icon.png", 180, "filled"));
    files.push({ path: "website/site.webmanifest", text: manifest(v) }, { path: "website/head.html", text: HEAD(v) });
  }
  if (v.phone) {
    files.push(png("phone/store-1024.png", 1024, "filled"), png("phone/store-512.png", 512, "filled"));
    for (const [name, size] of [["20@2x", 40], ["20@3x", 60], ["29@2x", 58], ["29@3x", 87], ["40@2x", 80], ["40@3x", 120], ["60@2x", 120], ["60@3x", 180], ["76@2x", 152], ["83.5@2x", 167]]) files.push(png(`phone/iconset/icon-${name}.png`, size, "filled"));
    for (const [d, size] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) files.push(png(`phone/mipmap-${d}/ic_launcher.png`, size), png(`phone/mipmap-${d}/ic_launcher_foreground.png`, (size / 48) * 108, "foreground"));
  }
  if (v.computer) files.push({ path: "computer/app.ico", ico: [16, 24, 32, 48, 64, 128, 256] }, { path: "computer/app.icns", icns: true }, ...[16, 32, 48, 64, 128, 256, 512].map((s) => png(`computer/${s}x${s}.png`, s)));
  return files;
}

const manifest = (v) => `${JSON.stringify({ name: v.name, short_name: v.name.slice(0, 12), start_url: "/", display: "standalone", background_color: v.background, theme_color: v.background, icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }] }, null, 2)}\n`;
const HEAD = (v) => `<!-- Put this into the <head> of your pages and the files next to your start page. -->\n<link rel="icon" href="/favicon.ico" sizes="48x48">\n<link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n<link rel="manifest" href="/site.webmanifest">\n<meta name="theme-color" content="${v.background}">\n`;

const u16 = (n) => [n & 255, n >> 8];
const u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const be32 = (n) => u32(n).reverse();
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) out.set(p, at), (at += p.length);
  return out;
};

/** An .ico file of PNG pictures: [{ size, data }]. */
export function ico(entries) {
  let offset = 6 + 16 * entries.length;
  const dir = entries.map(({ size, data }) => {
    const row = [size % 256, size % 256, 0, 0, ...u16(1), ...u16(32), ...u32(data.length), ...u32(offset)];
    offset += data.length;
    return row;
  });
  return join([[0, 0, ...u16(1), ...u16(entries.length)], ...dir, ...entries.map((e) => e.data)]);
}

/** Types of the .icns container for PNG pictures, by size in pixels. */
export const ICNS = [["icp4", 16], ["icp5", 32], ["icp6", 64], ["ic07", 128], ["ic08", 256], ["ic09", 512], ["ic10", 1024], ["ic11", 32], ["ic12", 64], ["ic13", 256], ["ic14", 512]];
export function icns(bySize) {
  const blocks = ICNS.filter(([, s]) => bySize[s]).map(([type, s]) => join([[...type].map((c) => c.charCodeAt(0)), be32(bySize[s].length + 8), bySize[s]]));
  return join([[...'icns'].map((c) => c.charCodeAt(0)), be32(blocks.reduce((n, b) => n + b.length, 8)), ...blocks]);
}

/** One icon of a look and size. */
function icon(v, bitmap, size, look) {
  const out = canvas(size, size);
  if (look === "filled" || look === "safe") (out.x.fillStyle = v.background), out.x.fillRect(0, 0, size, size);
  const share = look === "safe" ? 0.8 * (1 - v.edge / 100) : look === "foreground" ? 0.61 : 1 - v.edge / 100;
  const k = (size * share) / Math.max(bitmap.width, bitmap.height);
  const [w, h] = [Math.max(1, Math.round(bitmap.width * k)), Math.max(1, Math.round(bitmap.height * k))];
  out.x.drawImage(shrink(bitmap, w, h), Math.round((size - w) / 2), Math.round((size - h) / 2));
  return out.c;
}

const source = (v, api, side) => pageBitmap(api, side, { selection: v.source === "selection", ...(v.clear && { background: null }) });
function notesOf(v, r) {
  const n = plan(v).length;
  if (!n) throw new Error(tr("Choose at least one place where the icon is used."));
  const notes = [{ kind: "ok", text: tr("{n, plural, one {# file} other {# files}} in one ZIP file.", { n }) }];
  const k = r.width / r.height;
  if (k < 0.98 || k > 1.02) notes.push({ kind: "warning", text: tr("Your design is not square, so the icon gets free edges.") });
  return notes;
}

export async function make(v, api) {
  const r = await source(v, api, 1024);
  const notes = notesOf(v, r);
  const made = new Map();
  const get = async (size, look = "plain") => {
    const key = `${size} ${look}`;
    if (!made.has(key)) made.set(key, await encode(icon(v, r.bitmap, size, look)));
    return made.get(key);
  };
  const files = {};
  const enc = new TextEncoder();
  for (const f of plan(v)) {
    if (f.text) files[f.path] = enc.encode(f.text);
    else if (f.ico) files[f.path] = ico(await Promise.all(f.ico.map(async (size) => ({ size, data: await get(size) }))));
    else if (f.icns) files[f.path] = icns(Object.fromEntries(await Promise.all([16, 32, 64, 128, 256, 512, 1024].map(async (s) => [s, await get(s)]))));
    else files[f.path] = await get(Math.round(f.size), f.look);
  }
  return { files: [{ name: "app-icons.zip", data: zipStore(files), mime: "application/zip" }], notes, data: { files: Object.keys(files) } };
}

/** The icon as people will see it: large, small, on light and dark. */
export async function preview(v, api) {
  const r = await source(v, api, 384);
  return { notes: notesOf(v, r), view: (kit) => {
    const at = (size, look, css) => shown(kit, icon(v, r.bitmap, size * 2, look), tr("Icon with {n} pixels", { n: size }), { width: `${size}px`, height: `${size}px`, ...css });
    const strip = (bg) => kit.h("div", { style: { display: "flex", gap: "12px", "align-items": "center", "justify-content": "center", padding: "8px", background: bg, "border-radius": "6px" } }, at(48, "plain"), at(32, "plain"), at(16, "plain"));
    return kit.h("div", { style: { display: "grid", gap: "8px", "justify-items": "center" } }, kit.h("div", { style: { display: "flex", gap: "12px" } }, at(80, "filled", { "border-radius": "18px" }), at(80, "safe", { "border-radius": "50%" })), kit.h("div", { style: { display: "flex", gap: "8px" } }, strip("#ffffff"), strip("#202124")));
  } };
}

export const CONTROLS = [
  { name: "source", label: "Icon from", type: "segmented", options: [{ value: "page", label: "This page" }, { value: "selection", label: "Selected layers" }] },
  { name: "website", label: "For a website", type: "switch", default: true, hint: "The small picture in the browser tab and on the home screen.", about: "Website icons with web manifest and HTML" },
  { name: "phone", label: "For a phone app", type: "switch", default: false },
  { name: "computer", label: "For a computer program", type: "switch", default: false, about: "ICO, ICNS and PNG for desktop programs" },
  { name: "background", label: "Background color", type: "color", default: "#ffffff", hint: "Home screens do not show transparent icons." },
  { name: "name", label: "Name", type: "text", default: "My App", when: (v) => v.website, more: true, about: "Name in the web manifest" },
  { name: "edge", label: "Free edge", type: "range", min: 0, max: 40, default: 0, unit: "%", more: true },
  { name: "clear", label: "Leave out the page color", type: "switch", default: true, more: true },
];
export const TOOLS = { make: { description: "Makes all icon files for a website (favicon.ico, home screen, web manifest, HTML), phone apps and computer programs (ICO, ICNS) from the open page or the selected layers, and saves them as one ZIP file.", controls: CONTROLS, app: true, run: make, preview } };

// One design in the usual formats for posts, stories, covers and link previews.
import { N_, tr } from "../../_shared/text.js";
import { canvas, designPage, encode, pageBitmap, shown } from "../../_shared/picture.js";
import { zipStore } from "../../_shared/zip.js";
import {} from "../../_shared/tools.js";

export const SIZES = [
  { id: "square", label: N_("Square post"), w: 1080, h: 1080, on: true },
  { id: "portrait", label: N_("Portrait post"), w: 1080, h: 1350, on: true },
  { id: "story", label: N_("Story or short video"), w: 1080, h: 1920, on: true },
  { id: "link", label: N_("Link preview"), w: 1200, h: 630, on: true },
  { id: "video", label: N_("Video cover"), w: 1280, h: 720 },
  { id: "cover", label: N_("Wide profile cover"), w: 1500, h: 500 },
  { id: "pin", label: N_("Tall pin"), w: 1000, h: 1500 },
];

/** Where the picture goes in a format: { x, y, w, h }, and how much of it is lost at the edges (0-1). */
export function placeIn(pic, size, fit, focus = "center") {
  const cover = Math.max(size.w / pic.width, size.h / pic.height);
  const contain = Math.min(size.w / pic.width, size.h / pic.height);
  const k = fit === "fill" ? cover : contain;
  const [w, h] = [pic.width * k, pic.height * k];
  const at = (room, len, start, end) => (focus === start ? 0 : focus === end ? room - len : (room - len) / 2);
  return { x: at(size.w, w, "left", "right"), y: at(size.h, h, "top", "bottom"), w, h, lost: 1 - (Math.min(w, size.w) * Math.min(h, size.h)) / (w * h) };
}

const chosen = (v) => SIZES.filter((s) => v[s.id]);
function draw(v, bitmap, size, scale = 1) {
  const s = { w: Math.round(size.w * scale), h: Math.round(size.h * scale) };
  const { c, x } = canvas(s.w, s.h);
  x.fillStyle = v.color;
  x.fillRect(0, 0, s.w, s.h);
  if (v.fit === "blur") {
    // the picture itself, enlarged and blurred: drawn tiny and stretched, which works everywhere
    const b = placeIn(bitmap, { w: 24, h: Math.max(2, Math.round((24 * s.h) / s.w)) }, "fill");
    const tiny = canvas(24, Math.max(2, Math.round((24 * s.h) / s.w)));
    tiny.x.drawImage(bitmap, b.x, b.y, b.w, b.h);
    x.globalAlpha = 0.85;
    x.drawImage(tiny.c, 0, 0, s.w, s.h);
    x.globalAlpha = 1;
  }
  const p = placeIn(bitmap, s, v.fit, v.focus);
  x.drawImage(bitmap, p.x, p.y, p.w, p.h);
  return c;
}

function notesOf(v, info) {
  const list = chosen(v);
  if (!list.length) throw new Error(tr("Choose at least one format."));
  const notes = [{ kind: "ok", text: tr("{n, plural, one {# picture} other {# pictures}} in one ZIP file.", { n: list.length }) }];
  const cut = v.fit === "fill" ? list.filter((s) => placeIn(info, s, "fill").lost > 0.25) : [];
  if (cut.length) notes.push({ kind: "warning", text: tr("A lot is cut off in: {names}. Check that nothing important is missing, or show everything.", { names: cut.map((s) => tr(s.label)).join(", ") }) });
  const small = list.filter((s) => (v.fit === "fill" ? Math.max : Math.min)(s.w / info.width, s.h / info.height) > 4);
  if (small.length) notes.push({ kind: "warning", text: tr("Your page is small for: {names}. Photos can look blurry.", { names: small.map((s) => tr(s.label)).join(", ") }) });
  return notes;
}

export async function make(v, api) {
  const info = await designPage(api);
  const notes = notesOf(v, info);
  const { bitmap } = await pageBitmap(api, 2000);
  const files = {};
  const type = v.format === "png" ? "image/png" : "image/jpeg";
  for (const s of chosen(v)) files[`${s.id}-${s.w}x${s.h}.${v.format}`] = await encode(draw(v, bitmap, s), type, 0.9);
  return { files: [{ name: "social-sizes.zip", data: zipStore(files), mime: "application/zip" }], notes, data: { files: Object.keys(files) } };
}

export async function preview(v, api) {
  const { bitmap, info } = await pageBitmap(api, 500);
  return { notes: notesOf(v, info), view: (kit) => kit.h("div", { style: { display: "flex", "flex-wrap": "wrap", gap: "8px", "align-items": "end", "justify-content": "center" } }, chosen(v).map((s) => {
    const k = 92 / Math.max(s.w, s.h);
    return kit.h("figure", { style: { margin: "0", "text-align": "center", "max-width": "100px" } }, shown(kit, draw(v, bitmap, s, k * 2), tr(s.label), { width: `${Math.round(s.w * k)}px`, height: `${Math.round(s.h * k)}px` }), kit.h("figcaption", { style: { "font-size": "10px" }, text: tr(s.label) }));
  })) };
}

export const CONTROLS = [
  { name: "fit", label: "When the shape differs", type: "select", default: "blur", options: [{ value: "blur", label: "Show everything, blurred edge" }, { value: "color", label: "Show everything, colored edge" }, { value: "fill", label: "Fill the picture, cut off the rest" }] },
  { name: "color", label: "Edge color", type: "color", default: "#ffffff", when: (v) => v.fit === "color" },
  { name: "focus", label: "What must stay visible", type: "select", default: "center", when: (v) => v.fit === "fill", options: [{ value: "center", label: "Center" }, { value: "top", label: "Top" }, { value: "bottom", label: "Bottom" }, { value: "left", label: "Left" }, { value: "right", label: "Right" }] },
  ...SIZES.map((s) => ({ name: s.id, label: s.label, type: "switch", default: !!s.on, about: `${s.label}, ${s.w} x ${s.h} px` })),
  { name: "format", label: "File type", type: "segmented", options: [{ value: "png", label: "PNG" }, { value: "jpg", label: "JPG" }], more: true },
];
export const TOOLS = { make: { description: "Saves the open page in the usual formats for social media (square, portrait, story, link preview, video cover, wide cover, tall pin) as one ZIP file. Shapes that differ get a blurred or colored edge, or are cut.", controls: CONTROLS, app: true, run: make, preview } };

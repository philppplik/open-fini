// `openfini.document.place(options)`: puts a drawing (SVG) or a picture into whatever is open, so that an extension does not
// need to know how each studio does it. Needs "document.write"; host.js folds it into one undo step.
//
//   options: { svg | data (bytes) + mime, name, width?, height?, unit? "px"|"mm", x?, y? }
//       width/height  size on the page; one of them is enough. Default: the size in the SVG, at most 80 % of the page
//       newDocument   opens a new design document with a page of exactly this size first. In one call, because the studio can
//                     change and with it the panel that asked, which could then not place anything any more
//       x, y          center on the page in px (Vector, Pixel, Layout only); default: the middle of the page
//   → { placed: "layers"|"image"|"file", id?, path?, larger? }   larger: it sticks out of the page
//
// Vector, Pixel, Layout: editable layers, or a new Vector document when none is open. Proto: vector layers. Document,
// Presentation, Whiteboard, Scene: a picture. Website: a file in images/ and an <img>. Spreadsheet and World cannot hold one.
//
// Public API: placeForExtension(app, params, runTool, placeSvg?), svgSize(svg), sizedSvg(svg, w, h), fitSize(natural, wanted, room)
import { t } from "../i18n/index.js";
import { RpcError, v } from "./rpc.js";

const MIMES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const no = (text) => new RpcError("NOT_HERE", text);
const bad = (text) => new RpcError("BAD_REQUEST", text);

const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1];
const openTag = (svg) => /<svg\b[^>]*>/i.exec(svg)?.[0] || "";

/** Width and height an SVG declares, or those of its viewBox. */
export function svgSize(svg) {
  const tag = openTag(svg);
  const box = (attr(tag, "viewBox") || "").trim().split(/[\s,]+/).map(Number);
  const num = (x) => (/^\s*[\d.]+(px)?\s*$/.test(x || "") ? parseFloat(x) : NaN);
  const w = num(attr(tag, "width"));
  const h = num(attr(tag, "height"));
  const ok = w > 0 && h > 0;
  return { w: ok ? w : box[2] > 0 ? box[2] : 100, h: ok ? h : box[3] > 0 ? box[3] : 100 };
}

/** The same drawing with another size; its coordinates stay. */
export function sizedSvg(svg, w, h) {
  const tag = openTag(svg);
  const s = svgSize(svg);
  let next = tag.replace(/\s(width|height)\s*=\s*["'][^"']*["']/gi, "");
  if (!attr(tag, "viewBox")) next = next.replace(/^<svg/i, `<svg viewBox="0 0 ${s.w} ${s.h}"`);
  return svg.replace(tag, () => next.replace(/^<svg/i, `<svg width="${+w.toFixed(3)}" height="${+h.toFixed(3)}"`));
}

/** Size to use: what was asked for (one side is enough), else the natural size, made smaller when there is less room. */
export function fitSize(natural, wanted, room) {
  const k = natural.w / natural.h;
  if (wanted.w && wanted.h) return wanted;
  if (wanted.w) return { w: wanted.w, h: wanted.w / k };
  if (wanted.h) return { w: wanted.h * k, h: wanted.h };
  const s = room ? Math.min(1, (room.w * 0.8) / natural.w, (room.h * 0.8) / natural.h) : 1;
  return { w: natural.w * s, h: natural.h * s };
}

const b64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

async function pictureSize(bytes, mime) {
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime }));
  const s = { w: bmp.width, h: bmp.height };
  bmp.close?.();
  return s;
}

/** SVG as a PNG with twice the pixels, for a surface that shows only pixels. */
async function rasterize(svg, w, h) {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg(svg, w * 2, h * 2))}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = Math.round(w * 2);
  c.height = Math.round(h * 2);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("The picture is too large."))), "image/png"));
}

/** A free path like images/qr-code-2.svg in a website project. */
function freePath(files, name, ext) {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "picture";
  for (let i = 1; ; i++) {
    const p = `images/${slug}${i > 1 ? `-${i}` : ""}.${ext}`;
    if (!files.has(p)) return p;
  }
}

const appPlaceSvg = async (...args) => (await import("../core/io.js")).placeSvg(...args);

export async function placeForExtension(app, params, runTool, placeSvg = appPlaceSvg) {
  const o = v.obj(params, "options");
  const name = v.str(o.name ?? "Drawing", "name", { max: 80, min: 1 });
  const unit = v.oneOf(o.unit ?? "px", "unit", ["px", "mm"]);
  const len = (key) => (o[key] === undefined || o[key] === null ? undefined : v.num(o[key], key, { min: 0.1, max: 40000 }));
  const pos = (key) => (o[key] === undefined || o[key] === null ? undefined : v.num(o[key], key, { min: -1e6, max: 1e6 }));
  const x = pos("x");
  const y = pos("y");
  if (o.newDocument === true) {
    if (o.svg === undefined || !len("width") || !len("height")) throw bad("newDocument needs svg, width and height.");
    const side = (n) => Math.max(1, Math.round(unit === "mm" ? (n / 25.4) * 96 : n));
    const studio = unit === "mm" ? "layout" : ["vector", "pixel", "layout"].includes(app.studio) ? app.studio : "vector";
    if (Math.max(side(o.width), side(o.height)) > 16000) throw bad("A page can be at most 16,000 px wide and high.");
    v.str(o.svg, "svg", { max: 3_500_000, min: 10 }); // before a document is opened for nothing
    await runTool("new_document", { name, width: side(o.width), height: side(o.height), studio });
  }
  const doc = app.doc;
  const canvas = !doc || (!!doc.pages && !!app.page && !doc.web && !doc.office);
  const px = unit === "mm" ? (canvas && doc ? doc.dpi || 96 : 96) / 25.4 : 1;
  const wanted = { w: len("width") && len("width") * px, h: len("height") && len("height") * px };

  let svg = null;
  let bytes = null;
  let mime = "image/svg+xml";
  if (o.svg !== undefined) {
    svg = v.str(o.svg, "svg", { max: 3_500_000, min: 10 });
    if (!openTag(svg)) throw bad("svg must be a complete <svg> document.");
  } else {
    bytes = o.data instanceof Uint8Array ? o.data : null;
    mime = v.oneOf(o.mime, "mime", Object.keys(MIMES));
    if (!bytes?.length) throw bad(/* i18n-ignore: for the author of the extension */ "Pass svg, or data (Uint8Array) with its mime type.");
  }
  const natural = svg ? svgSize(svg) : await pictureSize(bytes, mime).catch(() => {
    throw bad(/* i18n-ignore: for the author of the extension */ "The picture could not be read.");
  });
  if (svg && unit === "mm") Object.assign(natural, { w: natural.w * px, h: natural.h * px }); // coordinates in mm
  const kind = doc?.office?.kind;

  if (canvas) {
    const size = fitSize(natural, wanted, doc ? { w: app.page.w, h: app.page.h } : null);
    const w = +size.w.toFixed(3);
    const h = +size.h.toFixed(3);
    if (!svg) {
      if (!doc) throw no(t("No document is open. Open or create one first."));
      const [{ placeFile }, { mul, translate, scale }] = await Promise.all([import("../core/io.js"), import("../core/math.js")]);
      const cx = x ?? app.page.w / 2;
      const cy = y ?? app.page.h / 2;
      const node = await placeFile(app, { name: `${name}.${MIMES[mime]}`, bytes }, { x: cx, y: cy });
      if (!node.imageFrame && node.parent?.imageFrame !== true) doc.set(node, { m: mul(translate(cx - w / 2, cy - h / 2), scale(w / node.w, h / node.h)) }, "Place Image");
      return { placed: "layers", id: node.id };
    }
    const text = sizedSvg(svg, w, h);
    if (!doc) {
      const g = await placeSvg(app, text, name, { asNewDoc: true });
      return { placed: "layers", id: g?.id ?? null, document: true };
    }
    let images = null;
    const g = await placeSvg(app, text, name, { x, y, fit: false, images: (p) => (images = p) });
    await images; // so that they belong to the same undo step
    return { placed: "layers", id: g?.id ?? null, ...((w > app.page.w + 1 || h > app.page.h + 1) && { larger: true }) };
  }

  if (doc.web) {
    const ext = svg ? "svg" : MIMES[mime];
    const path = freePath(doc.web.files, name, ext);
    const size = fitSize(natural, wanted, null);
    if (svg) await runTool("write_file", { path, content: svg });
    else doc.web.create(path, bytes);
    await runTool("insert_html", { html: `<img src="${path}" alt="${name.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)}" width="${Math.round(size.w)}" height="${Math.round(size.h)}">` });
    return { placed: "file", path };
  }

  // the other studios take a picture file; its size is the size of the picture
  const room = kind === "slides" ? doc.office.model.size : kind === "document" ? { w: 700, h: 900 } : null;
  const size = fitSize(natural, wanted, room);
  const file = svg ? new TextEncoder().encode(sizedSvg(svg, size.w, size.h)) : bytes;
  const uri = () => `data:${mime};base64,${b64(file)}`;
  const fileName = `${name}.${svg ? "svg" : MIMES[mime]}`;
  if (kind === "document") {
    await runTool("office_insert_blocks", { markdown: `![${name.replace(/[\[\]\\]/g, "")}](${uri()})`, position: "caret" });
    return { placed: "image" };
  }
  if (kind === "slides") {
    const at = app.officeUI?.doc === doc ? app.officeUI.cur : null;
    const r = await runTool("slides_add_image", { slide: String(at || doc.office.model.slides[0].id), data_uri: uri(), w: Math.round(size.w), h: Math.round(size.h) });
    return { placed: "image", id: r?.element ?? null };
  }
  if (kind === "board" && app.officeUI?.insertImageFile) {
    const png = svg ? await rasterize(svg, size.w, size.h) : file;
    await app.officeUI.insertImageFile(new File([png], `${name}.${svg ? "png" : MIMES[mime]}`, { type: svg ? "image/png" : mime }), null, 0, size);
    return { placed: "image" };
  }
  if (kind === "proto" && app.protoUI && !app.protoUI.readOnly) {
    const { importFiles } = await import("../proto/paste.js");
    const ids = await importFiles(app.protoUI, app, [{ name: fileName, mime, bytes: file }]);
    return { placed: "layers", id: ids?.[0] ?? null };
  }
  if (kind === "scene" && app.sceneUI) {
    const ids = await app.sceneUI.importFiles([{ name: fileName, mime, bytes: file }], { place: true });
    return { placed: "image", id: ids?.[0] ?? null };
  }
  throw no(t("Pictures cannot be placed here. Save it as a file instead."));
}

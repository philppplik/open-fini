// PowerPoint (.pptx / .ppsx / .potx) reader and writer for the Presentation app. Pure (no DOM); uses the Office
// engine's hardened ZIP access and tolerant XML parser. Best effort by design (docs/office-slides.md ▸ Fidelity):
// slides, text boxes and placeholders (with layout/master position inheritance), basic shapes, pictures, tables,
// backgrounds, looks (drawingml.js: gradients, transparency, shadows, dashes, arrowheads, crops, freeforms), groups,
// graphics of masters and layouts, sections, speaker notes, transitions, hidden slides, the theme's colors
// and fonts, mixed run formatting (spans), list levels, charts (chart-xml.js) and footer placeholders (the deck footer
// with its date field) are read; comments (comments.js) are read; SmartArt, media and animations are dropped. Everything simplified or
// dropped is listed in the import report.
//
// Public API
//   readPptx(bytes, { report }) → deck (normalized model, model.js)
//   writePptx(deck, { title }) → Uint8Array
import { readZip, writeZip, text as zipText } from "../../engine/office/zip.js";
import { parseXml, child, children, find, findAll, attr, esc, escAttr } from "../../engine/office/xml.js";
import { sniffImage, imageSize } from "../../engine/office/media.js";
import { normalizeDeck, layoutOf, layoutPh, LAYOUTS, newId, sectionsOf, spanSegments } from "./model.js";
import { pptxTiming, readPptxAnims } from "./anim-io.js";
import { pptxCommentFiles, readPptxComments } from "./comments.js";
import { pptxChartXml, readPptxChart } from "./chart-xml.js";
import * as X from "./drawingml.js";
import { inkOn } from "./look.js";


const EMU = 9525; // per px
const px = (v) => Math.round((Number(v) || 0) / EMU);

// ---------------------------------------------------------------- colors

function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToHex([h, s, l]) {
  const f = (p, q, t) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const c = s === 0 ? [l, l, l] : [f(p, q, h + 1 / 3), f(p, q, h), f(p, q, h - 1 / 3)];
  return `#${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("")}`;
}
function applyMods(hex, el) {
  let hsl = null;
  for (const m of children(el)) {
    const v = Number(attr(m, "val")) / 100000;
    if (!Number.isFinite(v)) continue;
    hsl ||= hexToHsl(hex);
    if (m.local === "lumMod") hsl[2] *= v;
    else if (m.local === "lumOff") hsl[2] += v;
    else if (m.local === "tint") hsl[2] = hsl[2] + (1 - hsl[2]) * (1 - v);
    else if (m.local === "shade") hsl[2] *= v;
  }
  return hsl ? hslToHex([hsl[0], hsl[1], Math.max(0, Math.min(1, hsl[2]))]) : hex;
}
const SCHEME_ALIAS = { tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" };
const PRESET = { black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00", gray: "#808080" };

/** Color of a fill-like element (solidFill, a:fgClr, fillRef …) using the theme's scheme. */
function colorIn(el, scheme) {
  if (!el) return null;
  for (const c of children(el)) {
    let hex = null;
    if (c.local === "srgbClr") hex = `#${String(attr(c, "val") || "").toLowerCase()}`;
    else if (c.local === "sysClr") hex = `#${String(attr(c, "lastClr") || "000000").toLowerCase()}`;
    else if (c.local === "schemeClr") hex = scheme[SCHEME_ALIAS[attr(c, "val")] || attr(c, "val")] || null;
    else if (c.local === "prstClr") hex = PRESET[attr(c, "val")] || null;
    if (hex && /^#[0-9a-f]{6}$/.test(hex)) return applyMods(hex, c);
  }
  return null;
}

// ---------------------------------------------------------------- package helpers

const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));
function resolvePath(base, target) {
  if (target.startsWith("/")) return target.slice(1);
  const parts = dirOf(base).split("/");
  for (const seg of target.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

const PH_ROLE = { title: "title", ctrTitle: "title", subTitle: "subtitle", body: "body", obj: "body" };
const LAYOUT_TYPE = { title: "title", obj: "title-content", tx: "title-content", secHead: "section", twoObj: "two-content", twoTxTwoObj: "two-content", titleOnly: "title-only", blank: "blank" };

/**
 * Reads a PowerPoint package into a normalized deck.
 * @param {Uint8Array} bytes
 * @param {{ report?: import("../../core/import-report.js").ImportReport }} [o]
 */
export function readPptx(bytes, { report, comments = [] } = {}) {
  if (bytes?.[0] === 0xd0 && bytes[1] === 0xcf) throw new Error("This is a PowerPoint 97-2003 file (.ppt). Save it as .pptx in PowerPoint, Impress or Google Slides first.");
  const { entries, problems, ok } = readZip(bytes);
  if (!ok) throw new Error(problems[problems.length - 1] || "The file is not a PowerPoint package.");
  report?.warnings(problems);
  const cache = new Map();
  const xml = (p) => {
    if (!cache.has(p)) {
      const s = zipText(entries, p);
      cache.set(p, s ? parseXml(s) : null);
    }
    return cache.get(p);
  };
  const rels = (p) => {
    const doc = xml(`${dirOf(p)}/_rels/${p.slice(p.lastIndexOf("/") + 1)}.rels`);
    const out = {};
    for (const r of findAll(doc, "Relationship")) if (attr(r, "TargetMode") !== "External") out[attr(r, "Id")] = { type: String(attr(r, "Type") || ""), path: resolvePath(p, String(attr(r, "Target") || "")) };
    return out;
  };
  const relOfType = (p, suffix) => Object.values(rels(p)).find((r) => r.type.endsWith(suffix))?.path || null;

  const presPath = "ppt/presentation.xml";
  const pres = xml(presPath);
  if (!pres) throw new Error("The package has no ppt/presentation.xml: it is not a PowerPoint presentation.");
  const presRels = rels(presPath);
  const sz = find(pres, "sldSz");
  const size = { w: px(attr(sz, "cx") || 9144000), h: px(attr(sz, "cy") || 5143500) };

  // theme: colors and fonts
  const firstMaster = Object.values(presRels).find((r) => r.type.endsWith("/slideMaster"))?.path;
  const themePath = (firstMaster && relOfType(firstMaster, "/theme")) || Object.values(presRels).find((r) => r.type.endsWith("/theme"))?.path || "ppt/theme/theme1.xml";
  const themeDoc = xml(themePath);
  const scheme = {};
  for (const c of children(find(themeDoc, "clrScheme"))) scheme[c.local] = colorIn({ children: c.children }, {});
  const fontOf = (n) => attr(child(find(themeDoc, n), "latin"), "typeface") || null;
  const theme = { id: "office", name: attr(themeDoc && find(themeDoc, "theme"), "name") || "Imported", text: scheme.dk1, bg: scheme.lt1, accent: scheme.accent1, accent2: scheme.accent2, heading: fontOf("majorFont"), body: fontOf("minorFont") };

  // media
  const media = {};
  const mediaByPath = new Map();
  const mediaFor = (path) => {
    if (mediaByPath.has(path)) return mediaByPath.get(path);
    const b = entries[path];
    const mime = b && sniffImage(b, path);
    let id = null;
    if (mime) {
      id = newId("m");
      const s = imageSize(b, mime) || {};
      media[id] = { id, mime, name: path.split("/").pop(), w: s.w || 0, h: s.h || 0, bytes: b };
    } else report?.dropped("Pictures in formats OpenFini cannot show (EMF, WMF, TIFF) were left out.");
    mediaByPath.set(path, id);
    return id;
  };

  // masters and layouts: placeholder boxes, default text sizes, backgrounds
  const phInfo = new Map(); // part path → { byType, byIdx, sizes, bg, layoutType }
  const info = (p) => {
    if (!p) return null;
    if (phInfo.has(p)) return phInfo.get(p);
    const doc = xml(p);
    const out = { byType: {}, byIdx: {}, sizes: {}, bg: null, type: attr(doc?.children.find((c) => typeof c !== "string"), "type") || null, name: attr(find(doc, "cSld"), "name") || "" };
    phInfo.set(p, out);
    for (const sp of findAll(find(doc, "spTree"), "sp")) {
      const ph = find(child(sp, "nvSpPr"), "ph");
      const xf = find(child(sp, "spPr"), "xfrm");
      if (!ph || !xf) continue;
      const box = xfrmBox(xf);
      const t = attr(ph, "type") || "body";
      out.byType[t] ||= box;
      if (attr(ph, "idx") != null) out.byIdx[attr(ph, "idx")] ||= box;
    }
    const ts = find(doc, "txStyles");
    for (const [k, n] of [["title", "titleStyle"], ["body", "bodyStyle"], ["other", "otherStyle"]]) {
      const v = attr(find(find(child(ts, n), "lvl1pPr"), "defRPr"), "sz");
      if (v) out.sizes[k] = Number(v) / 100;
    }
    out.bg = backgroundOf(doc, p);
    return out;
  };
  const backgroundOf = (doc, part) => {
    const bg = find(doc, "bg");
    if (!bg) return null;
    const pr = child(bg, "bgPr");
    if (pr) {
      const gradient = X.readGradient(child(pr, "gradFill"), (g) => colorIn(g, scheme));
      if (gradient) return { gradient };
      const c = colorIn(child(pr, "solidFill"), scheme) || colorIn(find(child(pr, "gradFill"), "gs"), scheme);
      if (c) return { color: c };
      const blip = find(child(pr, "blipFill"), "blip");
      const rid = attr(blip, "r:embed");
      const target = rid && rels(part)[rid];
      if (target) {
        const id = mediaFor(target.path);
        return id ? { media: id } : null;
      }
    }
    const ref = child(bg, "bgRef");
    const c = colorIn(ref, scheme);
    return c ? { color: c } : null;
  };

  // graphics of a master or layout (everything that is not a placeholder)
  const graphics = new Map();
  const graphicsOf = (p) => {
    if (!p) return [];
    if (!graphics.has(p)) graphics.set(p, readTree(find(xml(p), "spTree"), { scheme, rels: rels(p), mediaFor, report, L: { byType: {}, byIdx: {}, sizes: {} }, Mst: info(p), bodies: 0, xml, graphics: true }, null));
    return graphics.get(p).map(({ sp, ...e }) => ({ ...e }));
  };
  const rootOf = (doc) => doc?.children.find((c) => typeof c !== "string");
  const shows = (p) => attr(rootOf(xml(p)), "showMasterSp") !== "0";
  // sections by the id of their first slide
  const sections = new Map();
  for (const s of findAll(find(pres, "sectionLst"), "section")) {
    const first = attr(find(s, "sldId"), "id");
    if (first && attr(s, "name") !== NO_SECTION) sections.set(first, attr(s, "name"));
  }
  const slides = [];
  const slidePaths = [];
  const used = new Set(); // masters
  const masterOf = [];
  let animated = 0;
  const footer = {}; // date, autoDate, dateFormat, text, number from the slides' footer placeholders (first one wins)
  const sldIds = children(find(pres, "sldIdLst"), "sldId");
  for (const sid of sldIds) {
    const path = presRels[attr(sid, "r:id")]?.path;
    const doc = path && xml(path);
    if (!doc) continue;
    const layoutPath = relOfType(path, "/slideLayout");
    const masterPath = layoutPath && relOfType(layoutPath, "/slideMaster");
    const L = info(layoutPath) || { byType: {}, byIdx: {}, sizes: {} };
    const Mst = info(masterPath) || { byType: {}, byIdx: {}, sizes: {} };
    const ctx = { scheme, rels: rels(path), mediaFor, report, L, Mst, bodies: 0, xml, footer };
    const elements = readTree(find(doc, "spTree"), ctx, null);
    const root = doc.children.find((c) => typeof c !== "string");
    // notes
    let notes = "";
    const notesPath = relOfType(path, "/notesSlide");
    if (notesPath) {
      for (const sp of findAll(find(xml(notesPath), "spTree"), "sp")) {
        const ph = find(child(sp, "nvSpPr"), "ph");
        if (ph && attr(ph, "type") === "body") notes = readText(child(sp, "txBody"), ctx).text;
      }
    }
    // transition
    const { transition, simplified } = X.readTransition(doc);
    if (simplified) report?.flattened("Some slide transitions became a simpler one.");
    for (const e of elements) e.id = newId();
    const anims = readPptxAnims(doc, { target: (sp) => elements.filter((e) => e.sp.includes(sp)).map((e) => e.id), size, report });
    animated += anims.length;
    const bg = backgroundOf(doc, path) || L.bg || Mst.bg;
    slidePaths.push(path);
    if (shows(path)) elements.unshift(...graphicsOf(layoutPath).map((e) => ({ ...e, id: newId() })));
    if (masterPath) used.add(masterPath);
    masterOf.push(shows(path) && (!layoutPath || shows(layoutPath)) ? masterPath : null);
    const section = sections.get(attr(sid, "id"));
    slides.push({ ...(section ? { section } : {}), id: newId("s"), layout: LAYOUT_TYPE[L.type] || LAYOUTS.find((l) => LAYOUT_XML_TYPE[l.id] === "cust" && l.name === L.name)?.id || (elements.some((e) => e.ph === "body") ? "title-content" : elements.some((e) => e.ph === "title") ? "title-only" : "blank"), background: bg, elements, notes, transition, anims, ...(attr(root, "show") === "0" ? { hidden: true } : {}) });
  }
  // the graphics of the only master stay on the deck's master; with several masters they go onto their slides
  const single = used.size === 1 ? graphicsOf([...used][0]) : [];
  slides.forEach((s, i) => {
    if (used.size > 1) s.elements.unshift(...graphicsOf(masterOf[i]).map((e) => ({ ...e, id: newId() })));
    else if (single.length && !masterOf[i]) s.hideMaster = true;
  });
  const core = xml("docProps/core.xml");
  const deck = normalizeDeck({ size, theme, meta: { title: (find(core, "title") && textOfEl(find(core, "title"))) || "" }, slides, media, master: { footer, elements: single } });
  comments.push(...readPptxComments({ deck, slidePaths, relsOf: rels, xml }));
  if (comments.length) report?.kept(`${comments.length} comment${comments.length === 1 ? "" : "s"} with replies`);
  if (animated) report?.kept("Object animations with their order and timing");
  if (Object.keys(footer).length) report?.kept("Footer, date and slide numbers (as the deck's footer)");
  report?.kept(`${deck.slides.length} slides with text, shapes, pictures, tables, backgrounds and speaker notes`);
  return deck;
}

const textOfEl = (el) => el.children.filter((c) => typeof c === "string").join("");

function xfrmBox(xf) {
  const off = child(xf, "off");
  const ext = child(xf, "ext");
  return { x: px(attr(off, "x")), y: px(attr(off, "y")), w: px(attr(ext, "cx")), h: px(attr(ext, "cy")), rot: (Number(attr(xf, "rot")) || 0) / 60000, flipH: attr(xf, "flipH") === "1", flipV: attr(xf, "flipV") === "1" };
}

/** Reads a p:spTree / p:grpSp. `map` transforms child boxes of a group into slide space. */
function readTree(tree, ctx, map) {
  const out = [];
  if (!tree) return out;
  const place = (box) => (map ? map(box) : box);
  for (const n of children(tree)) {
    const before = out.length;
    try {
      if (n.local === "sp" || n.local === "cxnSp") {
        const e = readShape(n, ctx, place);
        if (e) out.push(e);
      } else if (n.local === "pic") {
        const xf = find(child(n, "spPr"), "xfrm");
        const rid = attr(find(child(n, "blipFill"), "blip"), "r:embed");
        const target = rid && ctx.rels[rid];
        const id = target && ctx.mediaFor(target.path);
        if (id && xf) {
          const pr = child(n, "spPr");
          const own = xfrmBox(xf);
          const g = X.readGeometry(pr, own);
          const fade = attr(find(find(child(n, "blipFill"), "blip"), "alphaModFix"), "amt");
          out.push({ type: "image", media: id, ...place(own), crop: X.readSrcRect(child(n, "blipFill")), ...(g.shape !== "path" ? { mask: g.shape, radius: g.radius } : {}), ...strokeOf(pr, null, ctx), shadow: X.readShadow(pr), ...(fade != null ? { opacity: Number(fade) / 100000 } : {}) });
        }
        if (find(n, "videoFile") || find(n, "audioFile")) ctx.report?.dropped("Audio and video were left out (their poster pictures are kept).");
      } else if (n.local === "graphicFrame") {
        const tbl = find(n, "tbl");
        const xf = child(n, "xfrm");
        const chartRef = find(n, "graphicData") && children(find(n, "graphicData")).find((c) => c.local === "chart");
        const chartPart = chartRef && ctx.rels[attr(chartRef, "r:id") || attr(chartRef, "id")];
        const chart = chartPart && ctx.xml ? readPptxChart(ctx.xml(chartPart.path)) : null;
        if (chart && xf) out.push({ type: "chart", chart, ...place(xfrmBox(xf)) });
        else if (tbl && xf) {
          const rows = children(tbl, "tr").map((tr) => children(tr, "tc").map((tc) => readText(child(tc, "txBody"), ctx).text));
          const first = find(tbl, "rPr");
          out.push({ type: "table", rows, ...place(xfrmBox(xf)), style: { size: Number(attr(first, "sz")) / 100 || 14 }, header: attr(find(tbl, "tblPr"), "firstRow") !== "0", ...tableLines(tbl, ctx) });
        } else ctx.report?.dropped("Charts, SmartArt and embedded objects were left out.");
      } else if (n.local === "grpSp") {
        const xf = find(child(n, "grpSpPr"), "xfrm");
        const off = child(xf, "off"), ext = child(xf, "ext"), chOff = child(xf, "chOff"), chExt = child(xf, "chExt");
        const sx = px(attr(chExt, "cx")) ? px(attr(ext, "cx")) / px(attr(chExt, "cx")) : 1;
        const sy = px(attr(chExt, "cy")) ? px(attr(ext, "cy")) / px(attr(chExt, "cy")) : 1;
        const G = xf ? xfrmBox(xf) : { rot: 0 };
        const turn = ((G.rot || 0) * Math.PI) / 180, gx = G.x + G.w / 2, gy = G.y + G.h / 2;
        const inner = (b) => {
          const w = b.w * sx, h = b.h * sy;
          let cx = px(attr(off, "x")) + (b.x - px(attr(chOff, "x"))) * sx + w / 2 - gx, cy = px(attr(off, "y")) + (b.y - px(attr(chOff, "y"))) * sy + h / 2 - gy;
          let { rot = 0, flipH = false, flipV = false } = b;
          if (G.flipH) (cx = -cx), (flipH = !flipH), (rot = -rot);
          if (G.flipV) (cy = -cy), (flipV = !flipV), (rot = -rot);
          const x = cx * Math.cos(turn) - cy * Math.sin(turn), y = cx * Math.sin(turn) + cy * Math.cos(turn);
          return place({ ...b, x: gx + x - w / 2, y: gy + y - h / 2, w, h, rot: (((rot + (G.rot || 0)) % 360) + 360) % 360, flipH, flipV });
        };
        const inside = readTree(n, ctx, xf ? inner : map);
        if (map) ctx.report?.flattened("Groups inside groups became one group.");
        else if (inside.length > 1) {
          const group = newId("g");
          for (const e of inside) e.group = group;
        }
        out.push(...inside);
      } else if (n.local === "AlternateContent") {
        const pick = child(n, "Fallback") || child(n, "Choice");
        out.push(...readTree(pick, ctx, map));
      }
    } catch {
      ctx.report?.dropped("An object that could not be read was left out.");
    }
    // the file's shape ids (own and groups'), which animations refer to
    const nv = find(n, "cNvPr");
    const twin = /^!!(.+)/.exec(attr(nv, "name") || "")?.[1]; // the name morph pairs objects by
    for (const e of out.slice(before)) {
      e.sp = [...(e.sp || []), attr(nv, "id")];
      if (twin && n.local !== "grpSp") e.twin = twin;
    }
  }
  return out;
}

/** Outline color, width and dashes of an object. */
function strokeOf(spPr, style, ctx) {
  const ln = child(spPr, "ln");
  const stroke = ln && child(ln, "noFill") ? null : colorIn(child(ln, "solidFill"), ctx.scheme) || (style ? colorIn(child(style, "lnRef"), ctx.scheme) : null);
  return { stroke, strokeWidth: !stroke ? 0 : ln && attr(ln, "w") ? Math.max(0.5, Number(attr(ln, "w")) / EMU) : 1, dash: stroke ? X.readDash(ln) : null };
}

/** Lines and fill of a table by a cell of its body: { stroke, grid, fill }. */
function tableLines(tbl, ctx) {
  const pr = child(children(children(tbl, "tr").at(-1), "tc")[0], "tcPr");
  const side = (n) => child(pr, n);
  if (!side("lnL") || !side("lnB")) return {};
  const none = (n) => !!child(side(n), "noFill");
  return { stroke: colorIn(child(side("lnB"), "solidFill"), ctx.scheme), grid: !none("lnL") ? null : none("lnB") ? "none" : "rows", fill: colorIn(child(pr, "solidFill"), ctx.scheme) };
}

function readShape(sp, ctx, place) {
  const nv = child(sp, "nvSpPr") || child(sp, "nvCxnSpPr");
  const ph = find(nv, "ph");
  if (ph && ctx.graphics) return null;
  const spPr = child(sp, "spPr");
  const xf = find(spPr, "xfrm");
  let role = null;
  let box = xf ? xfrmBox(xf) : null;
  if (ph) {
    const t = attr(ph, "type") || "body";
    if (["dt", "ftr", "sldNum", "hdr", "sldImg"].includes(t) && !find(sp, "t")) return null;
    if (["dt", "ftr", "sldNum"].includes(t)) {
      // footer placeholders become the deck's footer (date field or fixed date, footer text, slide numbers)
      const f = ctx.footer || {};
      const fld = find(sp, "fld");
      const text = readText(child(sp, "txBody"), ctx).text.trim();
      if (t === "sldNum") f.number = true;
      else if (t === "ftr" && !("text" in f)) f.text = text;
      else if (t === "dt" && !("date" in f) && !f.autoDate) {
        if (/^datetime/.test(attr(fld, "type") || "")) Object.assign(f, { autoDate: true, dateFormat: FIELD_FORMAT[attr(fld, "type")] || "long" });
        else f.date = text;
      }
      return null;
    }
    role = PH_ROLE[t] || null;
    if (role === "body" && ctx.bodies++ === 1) role = "body2";
    const idx = attr(ph, "idx");
    box ||= (idx != null && (ctx.L.byIdx[idx] || ctx.Mst.byIdx[idx])) || ctx.L.byType[t] || ctx.Mst.byType[t] || ctx.L.byType[t === "ctrTitle" ? "title" : t] || ctx.Mst.byType[t === "ctrTitle" ? "title" : t === "subTitle" ? "body" : t] || null;
  }
  if (!box) return null;
  const geometry = X.readGeometry(spPr, box);
  const { shape } = geometry;
  box = geometry.box;
  if (!geometry.known) ctx.report?.flattened("Shapes without an equivalent became rectangles.");
  const style = child(sp, "style");
  const gradient = X.readGradient(child(spPr, "gradFill"), (g) => colorIn(g, ctx.scheme));
  const fillEl = child(spPr, "solidFill") || find(child(spPr, "gradFill"), "gs");
  const fill = child(spPr, "noFill") ? null : colorIn(fillEl, ctx.scheme) || (style && !ph ? colorIn(child(style, "fillRef"), ctx.scheme) : null);
  const line = strokeOf(spPr, style, ctx);
  const faded = gradient?.stops[0].alpha;
  const even = faded != null && gradient.stops.every((s) => s.alpha === faded); // the whole object is see-through
  if (even) for (const s of gradient.stops) delete s.alpha;
  const opacity = gradient ? (even ? faded : 1) : fill ? X.readAlpha(fillEl) : line.stroke ? X.readAlpha(child(child(spPr, "ln"), "solidFill")) : X.readAlpha(find(child(sp, "txBody"), "solidFill"));
  const tx = readText(child(sp, "txBody"), ctx, role);
  const isText = !!ph || attr(find(nv, "cNvSpPr"), "txBox") === "1" || (shape === "rect" && !fill && !line.stroke);
  return { type: isText && shape === "rect" ? "text" : "shape", shape, ...(role ? { ph: role } : {}), ...place(box), fill, ...line, ...(gradient ? { gradient } : {}), ...(geometry.path ? { path: geometry.path } : {}), radius: geometry.radius, ends: X.readEnds(child(spPr, "ln")), shadow: X.readShadow(spPr), opacity, text: tx.text, ...(tx.spans ? { spans: tx.spans } : {}), ...(tx.levels ? { levels: tx.levels } : {}), style: tx.style };
}

const ALIGN = { l: "left", ctr: "center", r: "right", just: "justify", dist: "justify" };
const ANCHOR = { t: "top", ctr: "middle", b: "bottom" };

function readText(body, ctx, role = null) {
  if (!body) return { text: "", style: {} };
  const bodyPr = child(body, "bodyPr");
  const scale = Number(attr(child(bodyPr, "normAutofit"), "fontScale")) / 100000 || 1;
  const paras = [];
  const pieces = []; // [offset, length, rPr] of every run, for mixed formatting
  let offset = 0;
  let style = null;
  let bullets = role === "body" || role === "body2";
  let algn = null;
  const sig = new Set();
  const levels = [];
  for (const p of children(body, "p")) {
    const pPr = child(p, "pPr");
    if (algn === null && attr(pPr, "algn")) algn = attr(pPr, "algn");
    if (child(pPr, "buChar") || child(pPr, "buAutoNum")) bullets = true;
    if (child(pPr, "buNone") && paras.length === 0) bullets = false;
    levels.push(Math.max(0, Math.min(8, Number(attr(pPr, "lvl")) || 0)));
    let s = "";
    for (const r of children(p)) {
      if (r.local === "r" || r.local === "fld") {
        const rPr = child(r, "rPr");
        const t = child(r, "t");
        const piece = t ? t.children.filter((c) => typeof c === "string").join("") : "";
        if (piece && rPr) pieces.push([offset + s.length, piece.length, rPr]);
        s += piece;
        if (rPr) {
          sig.add([attr(rPr, "sz"), attr(rPr, "b"), attr(rPr, "i"), attr(rPr, "u"), colorIn(child(rPr, "solidFill"), ctx.scheme), attr(child(rPr, "latin"), "typeface")].join("|"));
        }
        if (!style && rPr) style = rPr;
      } else if (r.local === "br") s += "\n";
    }
    if (!style) style = child(pPr, "defRPr") || child(p, "endParaRPr");
    paras.push(s);
    offset += s.length + 1;
  }
  const inherited = role === "title" ? ctx.Mst?.sizes.title : role ? ctx.Mst?.sizes.body : ctx.Mst?.sizes.other;
  const sz = Number(attr(style, "sz")) / 100 || inherited || (role === "title" ? 40 : role ? 22 : 18);
  // runs that differ from the box's style in bold, italic, underline, color, typeface or size become spans
  const typeface = (rPr) => {
    const f = attr(child(rPr, "latin"), "typeface");
    return f && !f.startsWith("+") ? f : null;
  };
  const look = (rPr) => ({ bold: attr(rPr, "b") === "1", italic: attr(rPr, "i") === "1", underline: !!attr(rPr, "u") && attr(rPr, "u") !== "none", color: colorIn(child(rPr, "solidFill"), ctx.scheme), font: typeface(rPr), size: Number(attr(rPr, "sz")) / 100 ? Math.round((Number(attr(rPr, "sz")) / 100) * scale * 2) / 2 : null });
  if (sig.size > 1) {
    // the box's style is the formatting that covers the most characters
    const count = new Map();
    for (const [, len, rPr] of pieces) count.set(rPr, (count.get(rPr) || 0) + len);
    style = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || style;
  }
  const base = look(style);
  const spans = [];
  if (sig.size > 1) for (const [start, len, rPr] of pieces) {
    const l = look(rPr);
    const diff = Object.fromEntries(Object.entries(l).filter(([k, v]) => v !== base[k] && !(["color", "font", "size"].includes(k) && !v)));
    if (Object.keys(diff).length) spans.push({ start, end: start + len, ...diff });
  }
  return {
    text: paras.join("\n"),
    ...(spans.length ? { spans } : {}),
    ...(levels.some(Boolean) ? { levels } : {}),
    style: {

      size: Math.round(sz * scale * 2) / 2,
      bold: attr(style, "b") === "1",
      italic: attr(style, "i") === "1",
      underline: !!attr(style, "u") && attr(style, "u") !== "none",
      color: colorIn(child(style, "solidFill"), ctx.scheme),
      font: attr(child(style, "latin"), "typeface")?.startsWith("+") ? null : attr(child(style, "latin"), "typeface") || null,
      align: ALIGN[algn] || (role === "title" && ctx.L?.type === "title" ? "center" : "left"),
      valign: ANCHOR[attr(bodyPr, "anchor")] || (role === "title" ? "middle" : "top"),
      bullets,
    },
  };
}

// ---------------------------------------------------------------- writer

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "application/vnd.openxmlformats-officedocument.presentationml";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const emu = (v) => Math.round((Number(v) || 0) * EMU);
const hex = (c) => String(c || "#000000").slice(1).toUpperCase();
const MEDIA_EXT = { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/svg+xml": "svg", "image/webp": "webp" };
const LAYOUT_XML_TYPE = { title: "title", "title-content": "obj", section: "secHead", "two-content": "twoObj", "title-only": "titleOnly", "picture-right": "cust", "picture-left": "cust", quote: "cust", blank: "blank" };
const SECTIONS = "{521415D9-36F7-43E2-AB2F-B90AF26B5E84}";
const P14 = "http://schemas.microsoft.com/office/powerpoint/2010/main";
const NO_SECTION = "Default Section"; // PowerPoint's own name for the slides before the first section

const relsXml = (list) => `${HEAD}<Relationships xmlns="${PKG}">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${escAttr(target)}"/>`).join("")}</Relationships>`;

function themeXml(t) {
  const c = (n, v) => `<a:${n}><a:srgbClr val="${hex(v)}"/></a:${n}>`;
  return `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${escAttr(t.name || "OpenFini")}"><a:themeElements><a:clrScheme name="${escAttr(t.name || "OpenFini")}">${c("dk1", t.text)}${c("lt1", t.bg)}${c("dk2", t.text)}${c("lt2", t.bg)}${c("accent1", t.accent)}${c("accent2", t.accent2)}${c("accent3", "#a5a5a5")}${c("accent4", "#ffc000")}${c("accent5", "#5b9bd5")}${c("accent6", "#70ad47")}${c("hlink", t.accent)}${c("folHlink", t.accent2)}</a:clrScheme><a:fontScheme name="OpenFini"><a:majorFont><a:latin typeface="${escAttr(t.heading)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${escAttr(t.body)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="OpenFini"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
}

const GRP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const xfrm = (e, tag = "a:xfrm") => `<${tag}${e.rot ? ` rot="${Math.round(e.rot * 60000)}"` : ""}${e.flipH ? ' flipH="1"' : ""}${e.flipV ? ' flipV="1"' : ""}><a:off x="${emu(e.x)}" y="${emu(e.y)}"/><a:ext cx="${emu(e.w)}" cy="${emu(e.h)}"/></${tag}>`;

function runProps(st, tag = "a:rPr") {
  return `<${tag} lang="en-US" sz="${Math.round(st.size * 100)}"${st.bold ? ' b="1"' : ""}${st.italic ? ' i="1"' : ""}${st.underline ? ' u="sng"' : ""} dirty="0">${st.alpha < 1 ? `<a:solidFill>${st.color ? X.colorXml(st.color, st.alpha) : `<a:schemeClr val="tx1"><a:alpha val="${Math.round(st.alpha * 100000)}"/></a:schemeClr>`}</a:solidFill>` : st.color ? `<a:solidFill><a:srgbClr val="${hex(st.color)}"/></a:solidFill>` : ""}${st.font ? `<a:latin typeface="${escAttr(st.font)}"/>` : ""}</${tag}>`;
}
const ALGN_OUT = { left: "l", center: "ctr", right: "r", justify: "just" };
const BULLET_CHARS = ["•", "–", "»"];
const FIELD_TYPE = { short: "datetime1", long: "datetime4", full: "datetime2" };
const FIELD_FORMAT = { datetime1: "short", datetime4: "long", datetime2: "full", datetime3: "long", datetime: "long" };
let fieldSeq = 0;
const fieldId = () => `{6F0B${String(++fieldSeq).padStart(4, "0")}-0000-4000-8000-000000000000}`;
function txBody(text, st, tag = "p:txBody", spans = null, { levels = null, field = null, dateFormat = "long" } = {}) {
  const all = String(text ?? "");
  const paras = all.split("\n");
  let at = 0;
  const runs = (t) => {
    const start = at;
    at += t.length + 1;
    if (!t) return "";
    if (field) return `<a:fld id="${fieldId()}" type="${field === "slidenum" ? "slidenum" : FIELD_TYPE[dateFormat] || "datetime4"}">${runProps(st)}<a:t>${esc(t)}</a:t></a:fld>`;
    if (!spans?.length) return `<a:r>${runProps(st)}<a:t>${esc(t)}</a:t></a:r>`;
    return spanSegments(all, spans, start, start + t.length).map((s) => `<a:r>${runProps({ ...st, ...s.fmt })}<a:t>${esc(s.text)}</a:t></a:r>`).join("");
  };
  const ps = paras.map((t, i) => {
    const lvl = levels?.[i] || 0;
    const marL = (st.bullets ? 342900 : 0) + lvl * 457200;
    const bu = st.bullets ? `<a:buFont typeface="Arial"/><a:buChar char="${BULLET_CHARS[lvl % BULLET_CHARS.length]}"/>` : "<a:buNone/>";
    return `<a:p><a:pPr${lvl ? ` lvl="${lvl}"` : ""} algn="${ALGN_OUT[st.align] || "l"}" marL="${marL}" indent="${st.bullets ? -342900 : 0}">${bu}</a:pPr>${runs(t)}${runProps(st, "a:endParaRPr")}</a:p>`;
  }).join("");
  return `<${tag}><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="${{ top: "t", middle: "ctr", bottom: "b" }[st.valign] || "t"}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${ps}</${tag}>`;
}

const FOOTER_PH = { "xf-date": '<p:ph type="dt" sz="half" idx="10"/>', "xf-text": '<p:ph type="ftr" sz="quarter" idx="11"/>', "xf-num": '<p:ph type="sldNum" sz="quarter" idx="12"/>' };

function shapeXml(e, n, relFor, chartFor = () => null, twins = null, accent = "#2563eb") {
  // PowerPoint's morph pairs objects with the same name that starts with "!!"
  const name = escAttr(twins?.has(e.twin || e.id) ? `!!${e.twin || e.id}` : `${e.ph ? e.ph : e.type} ${n}`);
  if (e.type === "chart") {
    const rid = chartFor(e);
    if (!rid) return "";
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${n}" name="${escAttr(`Chart ${n}`)}"${e.chart.title ? ` descr="${escAttr(e.chart.title)}"` : ""}/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(e, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`;
  }
  if (e.type === "image") {
    const rid = relFor(e.media);
    if (!rid) return "";
    return `<p:pic><p:nvPicPr><p:cNvPr id="${n}" name="${name}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill>${e.opacity < 1 ? `<a:blip r:embed="${rid}"><a:alphaModFix amt="${Math.round(e.opacity * 100000)}"/></a:blip>` : `<a:blip r:embed="${rid}"/>`}${X.srcRectXml(e.crop)}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(e)}${X.geometryXml(e).xml}${e.stroke && e.strokeWidth ? X.lineXml(e) : ""}${X.effectXml(e)}</p:spPr></p:pic>`;
  }
  if (e.type === "table") {
    const cols = e.rows[0].length;
    const cw = Math.round(emu(e.w) / cols);
    const rh = Math.round(emu(e.h) / e.rows.length);
    const ln = (side) => `<a:${side} w="9525"><a:solidFill><a:srgbClr val="${hex(e.stroke)}"/></a:solidFill></a:${side}>`;
    const off = (side) => `<a:${side} w="0"><a:noFill/></a:${side}>`;
    const cell = (t, head) => {
      const fill = head ? accent : e.fill;
      return `<a:tc>${txBody(t, { ...e.style, bullets: false, ...(head ? { bold: true, color: inkOn(accent) } : {}) }, "a:txBody")}<a:tcPr anchor="ctr">${(e.grid ? off : ln)("lnL")}${(e.grid ? off : ln)("lnR")}${(e.grid ? off : ln)("lnT")}${(e.grid === "none" ? off : ln)("lnB")}${fill ? `<a:solidFill><a:srgbClr val="${hex(fill)}"/></a:solidFill>` : ""}</a:tcPr></a:tc>`;
    };
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${n}" name="${name}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm(e, "p:xfrm")}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${e.header ? ' firstRow="1"' : ""} bandRow="1"/><a:tblGrid>${`<a:gridCol w="${cw}"/>`.repeat(cols)}</a:tblGrid>${e.rows.map((r, i) => `<a:tr h="${rh}">${r.map((c) => cell(c, e.header && i === 0)).join("")}</a:tr>`).join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  }
  const ph = e.ph ? `<p:ph${e.ph === "title" ? ' type="title"' : e.ph === "subtitle" ? ' type="subTitle" idx="1"' : ` idx="${e.ph === "body2" ? 2 : 1}"`}/>` : FOOTER_PH[e.id] || "";
  const g = X.geometryXml(e);
  return `<p:sp><p:nvSpPr><p:cNvPr id="${n}" name="${name}"/><p:cNvSpPr${e.type === "text" && !e.ph ? ' txBox="1"' : ""}/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrm(g.box)}${g.xml}${X.fillXml(e)}${X.lineXml(e)}${X.effectXml(e)}</p:spPr>${txBody(e.text, e.opacity < 1 ? { ...e.style, alpha: e.opacity } : e.style, "p:txBody", e.spans, { levels: e.levels, field: e.field, dateFormat: e.dateFormat })}</p:sp>`;
}

/** The objects of a slide in order; neighbors of one group go into one p:grpSp (its box is the box around them). */
function treeXml(elements, one) {
  let out = "";
  for (let i = 0; i < elements.length; ) {
    const g = elements[i].group;
    let j = i + 1;
    while (g && j < elements.length && elements[j].group === g) j++;
    const parts = elements.slice(i, j).map((e, k) => one(e, i + k + 2)).join("");
    if (j - i < 2 || !parts) out += parts;
    else {
      const b = elements.slice(i, j).map((e) => {
        const a = ((e.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
        const w = (e.w * c + e.h * s) / 2, h = (e.w * s + e.h * c) / 2, x = e.x + e.w / 2, y = e.y + e.h / 2;
        return [x - w, y - h, x + w, y + h];
      });
      const x = emu(Math.min(...b.map((v) => v[0]))), y = emu(Math.min(...b.map((v) => v[1]))), w = emu(Math.max(...b.map((v) => v[2]))) - x, h = emu(Math.max(...b.map((v) => v[3]))) - y;
      out += `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${elements.length + 2 + i}" name="Group ${i + 1}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/><a:chOff x="${x}" y="${y}"/><a:chExt cx="${w}" cy="${h}"/></a:xfrm></p:grpSpPr>${parts}</p:grpSp>`;
    }
    i = j;
  }
  return out;
}

/** The deck's sections for the end of presentation.xml. */
function sectionsXml(deck) {
  if (!deck.slides.some((s) => s.section)) return "";
  const list = sectionsOf(deck).map((x, i) => `<p14:section name="${escAttr(x.name || NO_SECTION)}" id="{0F1C0000-0000-4000-8000-${String(i + 1).padStart(12, "0")}}"><p14:sldIdLst>${x.slides.map((_, k) => `<p14:sldId id="${256 + x.start + k}"/>`).join("")}</p14:sldIdLst></p14:section>`).join("");
  return `<p:extLst><p:ext uri="${SECTIONS}"><p14:sectionLst xmlns:p14="${P14}">${list}</p14:sectionLst></p:ext></p:extLst>`;
}

/** Writes a deck as a PowerPoint package (.pptx). */
export function writePptx(deck, { title = "", comments = [] } = {}) {
  const files = [];
  const ct = [];
  const usedLayouts = LAYOUT_XML_TYPE;
  const layoutIds = Object.keys(usedLayouts);
  const mediaPath = {};
  let mi = 0;
  for (const [id, m] of Object.entries(deck.media || {})) if (m.bytes && MEDIA_EXT[m.mime]) mediaPath[id] = `media/image${++mi}.${MEDIA_EXT[m.mime]}`;

  // master, layouts, theme
  const t = deck.theme;
  const sizes = `<p:titleStyle><a:lvl1pPr><a:defRPr sz="4000"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="2200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle>`;
  files.push(["ppt/slideMasters/slideMaster1.xml", `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(t.bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>${layoutIds.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rId${i + 1}"/>`).join("")}</p:sldLayoutIdLst><p:txStyles>${sizes}</p:txStyles></p:sldMaster>`]);
  files.push(["ppt/slideMasters/_rels/slideMaster1.xml.rels", relsXml([...layoutIds.map((_, i) => [`rId${i + 1}`, "slideLayout", `../slideLayouts/slideLayout${i + 1}.xml`]), [`rId${layoutIds.length + 1}`, "theme", "../theme/theme1.xml"]])]);
  ct.push(["/ppt/slideMasters/slideMaster1.xml", `${CT}.slideMaster+xml`]);
  layoutIds.forEach((id, i) => {
    const phs = layoutPh(deck, id).map(([role, fx, fy, fw, fh], k) => shapeXml({ type: "text", ph: role, x: fx * deck.size.w, y: fy * deck.size.h, w: fw * deck.size.w, h: fh * deck.size.h, text: "", style: { size: role === "title" ? 40 : 22, align: "left", valign: role === "title" ? "middle" : "top", bullets: role.startsWith("body") } }, k + 2, () => null)).join("");
    files.push([`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${HEAD}<p:sldLayout ${NS} type="${usedLayouts[id]}" preserve="1"><p:cSld name="${escAttr(layoutOf(id).name)}"><p:spTree>${GRP}${phs}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`]);
    files.push([`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`, relsXml([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]])]);
    ct.push([`/ppt/slideLayouts/slideLayout${i + 1}.xml`, `${CT}.slideLayout+xml`]);
  });
  files.push(["ppt/theme/theme1.xml", themeXml(t)], ["ppt/theme/theme2.xml", themeXml(t)]);
  ct.push(["/ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml"], ["/ppt/theme/theme2.xml", "application/vnd.openxmlformats-officedocument.theme+xml"]);
  // notes master (PowerPoint requires one when slides have notes)
  files.push(["ppt/notesMasters/notesMaster1.xml", `${HEAD}<p:notesMaster ${NS}><p:cSld><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:notesMaster>`]);
  files.push(["ppt/notesMasters/_rels/notesMaster1.xml.rels", relsXml([["rId1", "theme", "../theme/theme2.xml"]])]);
  ct.push(["/ppt/notesMasters/notesMaster1.xml", `${CT}.notesMaster+xml`]);

  // slides
  const notes = pptxCommentFiles(deck, comments);
  files.push(...notes.files);
  ct.push(...notes.ct);
  let charts = 0;
  deck.slides.forEach((s, i) => {
    const n = i + 1;
    const rel = [["rId1", "slideLayout", `../slideLayouts/slideLayout${layoutIds.indexOf(s.layout) + 1 || 2}.xml`]];
    const relFor = (mediaId) => {
      if (!mediaPath[mediaId]) return null;
      const found = rel.find((r) => r[2] === `../${mediaPath[mediaId]}`);
      if (found) return found[0];
      const id = `rId${rel.length + 2}`;
      rel.push([id, "image", `../${mediaPath[mediaId]}`]);
      return id;
    };
    let bg = "";
    if (s.background?.color) bg = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${hex(s.background.color)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
    else if (s.background?.gradient) bg = `<p:bg><p:bgPr>${X.gradientXml(s.background.gradient)}<a:effectLst/></p:bgPr></p:bg>`;
    else if (s.background?.media && relFor(s.background.media)) bg = `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${relFor(s.background.media)}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`;
    const chartFor = (e) => {
      const cn = ++charts;
      files.push([`ppt/charts/chart${cn}.xml`, pptxChartXml(e.chart)]);
      ct.push([`/ppt/charts/chart${cn}.xml`, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"]);
      const id = `rId${rel.length + 2}`;
      rel.push([id, "chart", `../charts/chart${cn}.xml`]);
      return id;
    };
    // objects that morph into this slide or out of it
    const twins = new Set();
    for (const [a, b] of [[deck.slides[i - 1], s], [s, deck.slides[i + 1]]]) if (a && b?.transition.type === "morph") {
      const there = new Set((a === s ? b : a).elements.map((e) => e.twin || e.id));
      for (const e of s.elements) if (there.has(e.twin || e.id)) twins.add(e.twin || e.id);
    }
    const shapes = treeXml(s.elements, (e, n) => shapeXml(e, n, relFor, chartFor, twins, t.accent));
    const tr = X.transitionXml(s.transition);
    files.push([`ppt/slides/slide${n}.xml`, `${HEAD}<p:sld ${NS}${s.hidden ? ' show="0"' : ""}><p:cSld>${bg}<p:spTree>${GRP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${tr}${pptxTiming(s, { spid: (id) => s.elements.findIndex((e) => e.id === id) + 2, size: deck.size })}</p:sld>`]);
    if (s.notes) {
      rel.push([`rId${rel.length + 2}`, "notesSlide", `../notesSlides/notesSlide${n}.xml`]);
      files.push([`ppt/notesSlides/notesSlide${n}.xml`, `${HEAD}<p:notes ${NS}><p:cSld><p:spTree>${GRP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>${txBody(s.notes, { size: 12, align: "left", valign: "top" })}</p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`]);
      files.push([`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, relsXml([["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", `../slides/slide${n}.xml`]])]);
      ct.push([`/ppt/notesSlides/notesSlide${n}.xml`, `${CT}.notesSlide+xml`]);
    }
    if (notes.bySlide.has(i)) rel.push([`rId${rel.length + 2}`, "comments", notes.bySlide.get(i)]);
    files.push([`ppt/slides/_rels/slide${n}.xml.rels`, relsXml(rel)]);
    ct.push([`/ppt/slides/slide${n}.xml`, `${CT}.slide+xml`]);
  });
  for (const [id, p] of Object.entries(mediaPath)) files.push([`ppt/${p}`, deck.media[id].bytes]);

  const nS = deck.slides.length;
  const presRels = [["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ["rId3", "notesMaster", "notesMasters/notesMaster1.xml"], ["rId4", "presProps", "presProps.xml"], ["rId5", "viewProps", "viewProps.xml"], ["rId6", "tableStyles", "tableStyles.xml"], ...deck.slides.map((_, i) => [`rId${i + 7}`, "slide", `slides/slide${i + 1}.xml`]), ...(notes.authors ? [[`rId${deck.slides.length + 7}`, "commentAuthors", "commentAuthors.xml"]] : [])];
  files.push(["ppt/presentation.xml", `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst><p:sldIdLst>${deck.slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 7}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${emu(deck.size.w)}" cy="${emu(deck.size.h)}"/><p:notesSz cx="6858000" cy="9144000"/>${sectionsXml(deck)}</p:presentation>`]);
  files.push(["ppt/_rels/presentation.xml.rels", relsXml(presRels)]);
  files.push(["ppt/presProps.xml", `${HEAD}<p:presentationPr ${NS}/>`], ["ppt/viewProps.xml", `${HEAD}<p:viewPr ${NS}/>`], ["ppt/tableStyles.xml", `${HEAD}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`]);
  ct.push(["/ppt/presentation.xml", `${CT}.presentation.main+xml`], ["/ppt/presProps.xml", `${CT}.presProps+xml`], ["/ppt/viewProps.xml", `${CT}.viewProps+xml`], ["/ppt/tableStyles.xml", `${CT}.tableStyles+xml`]);
  const docTitle = deck.meta?.title || title || "";
  files.push(["docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(docTitle)}</dc:title><dc:creator>OpenFini</dc:creator></cp:coreProperties>`]);
  files.push(["docProps/app.xml", `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>OpenFini</Application><Slides>${nS}</Slides></Properties>`]);
  ct.push(["/docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml"], ["/docProps/app.xml", "application/vnd.openxmlformats-officedocument.extended-properties+xml"]);
  const rootRels = `${HEAD}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const defaults = `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="svg" ContentType="image/svg+xml"/><Default Extension="webp" ContentType="image/webp"/>`;
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${defaults}${ct.map(([p, c]) => `<Override PartName="${p}" ContentType="${c}"/>`).join("")}</Types>`;
  return writeZip([["[Content_Types].xml", types], ["_rels/.rels", rootRels], ...files.map(([p, d]) => [p, d])]);
}


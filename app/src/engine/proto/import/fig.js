// Figma `.fig` → Proto: a READ-ONLY, best-effort importer (ADR 0034, amendment A; docs/concepts/proto-studio.md §11).
// Pure: no DOM, imports in plain Node. OpenFini never writes `.fig` files.
//
//   readFig(bytes, { limits? }) → { kind, version, schema, message, images: Map(hex hash → bytes), meta }
//   importFig(bytes, { model, name?, random?, pages?: "new" | "current" }) → { ops, roots, pages, report, size }
//
// Sources (public descriptions only; no code was copied, see docs/clean-room.md ▸ Figma .fig files):
//   * the Kiwi format (github.com/evanw/kiwi, MIT), read by kiwi.js;
//   * the structure of `.fig` files as described in public, openly licensed write-ups and tools, among them Sketch's
//     MIT-licensed fig2sketch converter (github.com/sketch-hq/fig2sketch) and Grida's notes on the format;
//   * Zstandard (RFC 8878, zstd.js) and DEFLATE (RFC 1951, the vendored fflate).
//
// Container: either a ZIP archive with `canvas.fig`, `meta.json`, `thumbnail.png` and `images/<sha1 hex>`, or the
// bare canvas. The canvas starts with an 8-byte prelude ("fig-kiwi"; FigJam and other editors use other "fig-…"
// preludes), a little-endian uint32 version and length-prefixed chunks: chunk 0 is the Kiwi schema, chunk 1 the
// message encoded with it, each compressed with raw DEFLATE (older files) or Zstandard (newer files). The message has
// `nodeChanges` (every layer with `guid`, `parentIndex { guid, position }`, `type` and its properties) and `blobs`
// (vector path data). Because the schema travels with the file, the reader decodes whatever the file contains and
// maps the fields it knows by name; fields it does not map are listed in the import report.
//
// Mapping: CANVAS → page; FRAME, SECTION, GROUP → frames (GROUP without fills or clipping); auto layout
// (stackMode, spacing, padding, alignment, wrap, the children's grow / stretch / absolute positioning, hug sizing)
// → flex layout; RECTANGLE / ROUNDED_RECTANGLE → rect; ELLIPSE → ellipse; LINE → line; VECTOR, STAR,
// REGULAR_POLYGON and BOOLEAN_OPERATION → vector from the file's precomputed fill geometry; TEXT → text with styled
// runs (styleOverrideTable); paints, strokes, corner radii, effects, blend modes, opacity, constraints; images from
// the archive; SYMBOL → component; a state group of SYMBOLs → component set with variant properties from the
// "Prop=value" names; component property definitions (text, boolean, instance swap) and their references → props and
// bind; INSTANCE → instance with variant values, property assignments and symbolOverrides (text, fills, strokes,
// visibility, opacity, nested swaps) → `over`; VARIABLE_SET / VARIABLE → collections and variables with modes and
// aliases, and solid fills bound to color variables keep the binding.
import { inflateSync } from "../../../../vendor/fflate/fflate.js";
import { decodeSchema, decodeMessage, KiwiError } from "./kiwi.js";
import { zstdDecompress, isZstd, ZstdError } from "./zstd.js";
import { createBuilder, spec, ImportReport, ImportError, IMPORT_LIMITS, safeUnzip, jsonEntry, hexA, hexOfUnit, r2, num, finite, cleanName, isObj, sniffImage, matrixAngle } from "./common.js";
import { parseVariantName } from "../components.js";

/** Limits of the `.fig` reader on top of IMPORT_LIMITS (bytes). */
export const FIG_LIMITS = Object.freeze({ schema: 16 * 1048576, data: IMPORT_LIMITS.unpacked, chunks: 16 });

const MiB = (n) => `${Math.round(n / 1048576)} MiB`;
const ascii = (b, s, e) => String.fromCharCode(...b.subarray(s, e));
const u32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const hex = (bytes) => Array.from(bytes || [], (x) => x.toString(16).padStart(2, "0")).join("");

/** True when the bytes look like a `.fig` file (a bare canvas, or a ZIP archive with canvas.fig). */
export function looksLikeFig(bytes) {
  if (!bytes || bytes.length < 8) return false;
  if (ascii(bytes, 0, 4) === "fig-") return true;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 65536))).includes("canvas.fig");
  return false;
}

/** Raw DEFLATE with an output bound (fflate drops what does not fit a given buffer, so a full buffer means "more"). */
function inflateBounded(data, max) {
  let size = Math.min(max + 1, Math.max(65536, data.length * 8));
  for (;;) {
    let out;
    try {
      out = inflateSync(data, { out: new Uint8Array(size) });
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      out = null; // a stored block did not fit
    }
    if (out && out.length < size) return out.slice();
    if (size > max) throw new ImportError(`The design decompresses to more than ${MiB(max)}; it was not imported.`, "limit");
    size = Math.min(max + 1, size * 4);
  }
}

function decompress(chunk, max) {
  try {
    if (isZstd(chunk)) return zstdDecompress(chunk, { maxOutput: max });
    if (chunk[0] === 0x78 && ((chunk[0] << 8) | chunk[1]) % 31 === 0) return inflateBounded(chunk.subarray(2), max);
    return inflateBounded(chunk, max);
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (e instanceof ZstdError && /decompresses to more/.test(e.message)) throw new ImportError(`The design decompresses to more than ${MiB(max)}; it was not imported.`, "limit");
    throw new ImportError(`A part of the file could not be decompressed (${e.message}).`, "format");
  }
}

/**
 * Reads the container and decodes the canvas message.
 * @param {Uint8Array} bytes
 */
export function readFig(bytes, { limits = FIG_LIMITS } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) throw new ImportError("This is not a Figma file.", "format");
  let canvas = bytes;
  const images = new Map();
  let meta = null;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const entries = safeUnzip(bytes, { want: (n) => n === "canvas.fig" || n === "meta.json" || /^images\/[0-9a-f]{8,64}$/i.test(n) });
    canvas = entries["canvas.fig"];
    if (!canvas) throw new ImportError("The archive has no canvas.fig; it is not a Figma file.", "format");
    meta = jsonEntry(entries, "meta.json");
    for (const [k, v] of Object.entries(entries)) if (k.startsWith("images/")) images.set(k.slice(7).toLowerCase(), v);
  }
  const kind = ascii(canvas, 0, 8);
  if (!/^fig-[a-z.]{1,4}/.test(kind)) throw new ImportError("This is not a Figma file (the canvas header is missing).", "format");
  const version = u32(canvas, 8);
  const chunks = [];
  let p = 12;
  while (p + 4 <= canvas.length && chunks.length < limits.chunks) {
    const n = u32(canvas, p);
    p += 4;
    if (p + n > canvas.length) throw new ImportError("The file is cut off (a part is longer than the file).", "format");
    chunks.push(canvas.subarray(p, p + n));
    p += n;
  }
  if (chunks.length < 2) throw new ImportError("The file has no design data.", "format");
  let schema;
  let message;
  try {
    schema = decodeSchema(decompress(chunks[0], limits.schema));
    message = decodeMessage(schema, decompress(chunks[1], limits.data), "Message");
  } catch (e) {
    if (e instanceof ImportError) throw e;
    if (e instanceof KiwiError) throw new ImportError(`The design data could not be read (${e.message}).`, "format");
    throw e;
  }
  return { kind: kind.replace(/\0+$/, ""), version, schema, message, images, meta };
}

// ------------------------------------------------------------------------------------------------ values

const gkey = (g) => (isObj(g) ? `${num(g.sessionID)}:${num(g.localID)}` : null);
const colorOf = (c) => (isObj(c) ? { hex: hexOfUnit(num(c.r), num(c.g), num(c.b)), a: Math.max(0, Math.min(1, num(c.a, 1))) } : { hex: "#000000", a: 1 });
const BLEND = { NORMAL: "normal", PASS_THROUGH: "normal", MULTIPLY: "multiply", SCREEN: "screen", OVERLAY: "overlay", DARKEN: "darken", LIGHTEN: "lighten", COLOR_DODGE: "color-dodge", COLOR_BURN: "color-burn", HARD_LIGHT: "hard-light", SOFT_LIGHT: "soft-light", DIFFERENCE: "difference", EXCLUSION: "exclusion", HUE: "hue", SATURATION: "saturation", COLOR: "color", LUMINOSITY: "luminosity" };
const CX = { MIN: "left", MAX: "right", STRETCH: "leftRight", CENTER: "center", SCALE: "scale" };
const CY = { MIN: "top", MAX: "bottom", STRETCH: "topBottom", CENTER: "center", SCALE: "scale" };
const ALIGN = { MIN: "start", CENTER: "center", MAX: "end", BASELINE: "baseline", STRETCH: "stretch" };
const JUSTIFY = { MIN: "start", CENTER: "center", MAX: "end", SPACE_BETWEEN: "space-between", SPACE_EVENLY: "space-evenly", SPACE_AROUND: "space-around" };
const FIT = { FILL: "cover", FIT: "contain", STRETCH: "fill", TILE: "tile", CROP: "cover" };
const HUG = new Set(["RESIZE_TO_FIT", "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE", "AUTO"]);
const weightOf = (style) => {
  const s = String(style || "");
  return /black|heavy/i.test(s) ? 900 : /extra ?bold|ultra ?bold/i.test(s) ? 800 : /semi ?bold|demi ?bold/i.test(s) ? 600 : /bold/i.test(s) ? 700 : /medium/i.test(s) ? 500 : /extra ?light|ultra ?light/i.test(s) ? 200 : /thin|hairline/i.test(s) ? 100 : /light/i.test(s) ? 300 : 400;
};
const PROP_NAME_RE = /^[A-Za-z_][A-Za-z0-9_ -]{0,63}$/;
const propName = (s, used) => {
  let base = String(s || "Property").split("#")[0].replace(/[^A-Za-z0-9_ -]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!/^[A-Za-z_]/.test(base)) base = `P ${base}`.trim();
  if (!PROP_NAME_RE.test(base)) base = "Property";
  let n = base;
  for (let i = 2; used.has(n); i++) n = `${base} ${i}`;
  used.add(n);
  return n;
};

/** 2×3 matrix of a Figma transform ({ m00, m01, m02, m10, m11, m12 }). */
const matOf = (t) => (isObj(t) ? [num(t.m00, 1), num(t.m10), num(t.m01), num(t.m11, 1), num(t.m02), num(t.m12)] : [1, 0, 0, 1, 0, 0]);
function invert([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  if (!det) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** Path data from a geometry blob: commands 0 close, 1 move, 2 line, 3 quadratic, 4 cubic; float32 coordinates. */
export function pathFromBlob(bytes) {
  if (!(bytes instanceof Uint8Array)) return "";
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const N = [0, 2, 2, 4, 6];
  const L = ["Z", "M", "L", "Q", "C"];
  let i = 0;
  let d = "";
  while (i < bytes.length) {
    const cmd = bytes[i++];
    if (cmd > 4) break;
    if (i + N[cmd] * 4 > bytes.length) break;
    const v = [];
    for (let k = 0; k < N[cmd]; k++, i += 4) v.push(r2(dv.getFloat32(i, true)));
    d += L[cmd] + v.join(" ");
    if (d.length > 4 * 1048576) break;
  }
  return d;
}

// Fields the mapper reads (everything else a layer sets is listed in the report).
const READ = new Set(
  "guid phase parentIndex type name visible locked opacity blendMode size transform fillPaints strokePaints strokeWeight strokeAlign dashPattern borderStrokeWeightsIndependent borderTopWeight borderRightWeight borderBottomWeight borderLeftWeight cornerRadius rectangleCornerRadiiIndependent rectangleTopLeftCornerRadius rectangleTopRightCornerRadius rectangleBottomRightCornerRadius rectangleBottomLeftCornerRadius effects frameMaskDisabled stackMode stackSpacing stackPadding stackHorizontalPadding stackVerticalPadding stackPaddingRight stackPaddingBottom stackPrimaryAlignItems stackCounterAlignItems stackPrimarySizing stackCounterSizing stackWrap stackCounterSpacing stackChildPrimaryGrow stackChildAlignSelf stackPositioning horizontalConstraint verticalConstraint textData fontName fontSize lineHeight letterSpacing textAlignHorizontal textAutoResize textCase textDecoration fillGeometry strokeGeometry symbolData componentPropDefs componentPropRefs componentPropAssignments isStateGroup internalOnly backgroundColor variableSetModes variableSetID variableResolvedType variableDataValues overrideKey mask"
    .split(" "),
);
// Fields that only matter to Figma's own editor (caches, ids, editor state): not worth a report line.
const QUIET = new Set(
  "sessionID localID key editInfo derivedSymbolData derivedTextData textUserLayoutVersion fontVersion autoRename vectorData strokeJoin strokeCap miterLimit handleMirroring sharedSymbolVersion sharedComponentMasterData publishID version userFacingVersion exportBackgroundDisabled resizeToFit horizontalConstraint fontVariations textTracking styleIdForText fontNameStyle backgroundEnabled backgroundOpacity isPublishable sortPosition guidPath textBidiVersion emojiImageSet detachOpticalSizeFromFontSize ignoreAutoLayoutChildren mask textAlignVertical frameMaskDisabled"
    .split(" "),
);
// Node types that are not layers on the canvas
const META_TYPES = new Set(["DOCUMENT", "CANVAS", "VARIABLE_SET", "VARIABLE", "VARIABLE_OVERRIDE"]);

/**
 * @param {Uint8Array} bytes
 * @param {{ model: object, name?: string, random?: () => number, pages?: "new"|"current", report?: ImportReport }} o
 */
export function importFig(bytes, { model, name = "Figma", random, pages: pageMode = "new", report = null } = {}) {
  report ||= new ImportReport("Figma (.fig)", name);
  const fig = readFig(bytes);
  const msg = fig.message;
  const changes = Array.isArray(msg.nodeChanges) ? msg.nodeChanges : [];
  if (!changes.length) throw new ImportError("The file has no layers that could be read.", "format");
  const blobs = Array.isArray(msg.blobs) ? msg.blobs.map((x) => (x?.bytes instanceof Uint8Array ? x.bytes : null)) : [];
  const b = createBuilder(model, { random, report });
  const stats = { pages: 0, frames: 0, components: 0, sets: 0, instances: 0, overrides: 0, lostOverrides: 0, text: 0, vectors: 0, images: 0, missingImages: 0, layouts: 0, variables: 0, collections: 0, bound: 0, bools: 0, masks: 0, flips: 0, instanceKids: 0, gradients: 0, groups: 0 };
  const unmapped = new Map(); // field → layers
  const droppedTypes = new Map(); // type → count
  const note = (map, k) => map.set(k, (map.get(k) || 0) + 1);

  // index the tree
  const byGuid = new Map();
  const kids = new Map();
  for (const nc of changes) {
    if (!isObj(nc) || nc.phase === "REMOVED") continue;
    const k = gkey(nc.guid);
    if (!k) continue;
    byGuid.set(k, nc);
  }
  for (const [k, nc] of byGuid) {
    const pk = gkey(nc.parentIndex?.guid);
    if (!pk || pk === k) continue;
    if (!kids.has(pk)) kids.set(pk, []);
    kids.get(pk).push(nc);
  }
  for (const list of kids.values()) list.sort((a, c) => (String(a.parentIndex?.position ?? "") < String(c.parentIndex?.position ?? "") ? -1 : String(a.parentIndex?.position ?? "") > String(c.parentIndex?.position ?? "") ? 1 : 0));
  const childrenOf = (nc) => kids.get(gkey(nc.guid)) || [];
  const doc = [...byGuid.values()].find((n) => n.type === "DOCUMENT");
  const canvases = (doc ? childrenOf(doc) : [...byGuid.values()]).filter((n) => n.type === "CANVAS");

  // ---------------------------------------------------------------------------------------- variables
  const varId = new Map(); // guid key → variable id
  const modeOf = new Map(); // mode guid key → mode id (per collection)
  const sets = [...byGuid.values()].filter((n) => n.type === "VARIABLE_SET");
  const vars = [...byGuid.values()].filter((n) => n.type === "VARIABLE");
  const collId = new Map();
  for (const s of sets) {
    const modes = (Array.isArray(s.variableSetModes) ? s.variableSetModes : []).slice(0, 20);
    if (!modes.length) continue;
    const id = b.id("c");
    collId.set(gkey(s.guid), id);
    const usedNames = new Set();
    const list = modes.map((m, i) => {
      let nm = cleanName(m?.name, `Mode ${i + 1}`).slice(0, 60);
      for (let k = 2; usedNames.has(nm); k++) nm = `${cleanName(m?.name, "Mode")} ${k}`;
      usedNames.add(nm);
      const mid = `m${i + 1}`;
      modeOf.set(gkey(m?.id), mid);
      return { id: mid, name: nm };
    });
    b.op({ op: "collection.create", id, name: cleanName(s.name, "Variables"), modes: list });
    stats.collections++;
  }
  const TYPE = { COLOR: "color", FLOAT: "number", STRING: "string", BOOLEAN: "bool" };
  const varSpecs = [];
  for (const v of vars) {
    const coll = collId.get(gkey(v.variableSetID?.guid));
    const type = TYPE[v.variableResolvedType];
    if (!coll || !type) continue;
    if (varSpecs.filter((x) => x.coll === coll).length >= 2000) continue;
    const id = b.id("v");
    varId.set(gkey(v.guid), id);
    varSpecs.push({ v, id, coll, type });
  }
  const usedVarNames = new Map();
  for (const { v, id, coll, type } of varSpecs) {
    const values = {};
    for (const e of Array.isArray(v.variableDataValues?.entries) ? v.variableDataValues.entries : []) {
      const mode = modeOf.get(gkey(e?.modeID));
      const val = e?.variableData?.value;
      if (!mode || !isObj(val)) continue;
      const alias = varId.get(gkey(val.alias?.guid));
      if (alias && alias !== id) values[mode] = { $var: alias };
      else if (type === "color" && isObj(val.colorValue)) {
        const c = colorOf(val.colorValue);
        values[mode] = hexA(c.hex, c.a);
      } else if (type === "number" && finite(val.floatValue)) values[mode] = r2(val.floatValue);
      else if (type === "string" && typeof val.textValue === "string") values[mode] = val.textValue.slice(0, 10000);
      else if (type === "bool" && typeof val.boolValue === "boolean") values[mode] = val.boolValue;
    }
    const names = usedVarNames.get(coll) || new Set();
    usedVarNames.set(coll, names);
    let nm = cleanName(v.name, "Variable");
    for (let k = 2; names.has(nm); k++) nm = `${cleanName(v.name, "Variable")} ${k}`;
    names.add(nm);
    b.op({ op: "var.create", id, coll, name: nm, type, values });
    stats.variables++;
  }

  // ---------------------------------------------------------------------------------------- media
  const mediaOf = (paint) => {
    const h = hex(paint.image?.hash);
    const bytes = h ? fig.images.get(h) : null;
    if (!bytes) {
      stats.missingImages++;
      return null;
    }
    const id = b.media({ bytes, mime: sniffImage(bytes), name: paint.image?.name || h.slice(0, 12) });
    if (id) stats.images++;
    return id;
  };

  // ---------------------------------------------------------------------------------------- appearance
  const fillsOf = (list, w, h) => {
    const out = [];
    for (const p of Array.isArray(list) ? list : []) {
      if (!isObj(p) || p.visible === false) continue;
      const op = Math.max(0, Math.min(1, num(p.opacity, 1)));
      const t = String(p.type || "");
      if (t === "SOLID") {
        const c = colorOf(p.color);
        const alias = varId.get(gkey(p.colorVar?.value?.alias?.guid));
        if (alias && c.a * op >= 0.999) {
          out.push({ type: "solid", color: { $var: alias } });
          stats.bound++;
        } else out.push({ type: "solid", color: c.hex, ...(c.a * op < 0.999 ? { opacity: r2(c.a * op) } : {}) });
      } else if (t.startsWith("GRADIENT_")) {
        stats.gradients++;
        const stops = (Array.isArray(p.stops) ? p.stops : []).map((s) => {
          const c = colorOf(s?.color);
          return { at: Math.max(0, Math.min(1, r2(num(s?.position)))), color: hexA(c.hex, c.a) };
        });
        if (stops.length < 2) continue;
        const inv = invert(matOf(p.transform)) || [1, 0, 0, 1, 0, 0];
        const extra = op < 0.999 ? { opacity: r2(op) } : {};
        if (t === "GRADIENT_LINEAR") {
          const [sx, sy] = apply(inv, 0, 0.5);
          const [ex, ey] = apply(inv, 1, 0.5);
          const angle = r2((((Math.atan2((ex - sx) * w, -(ey - sy) * h) * 180) / Math.PI) + 360) % 360);
          out.push({ type: "linear", angle, stops, ...extra });
        } else {
          const [cx, cy] = apply(inv, 0.5, 0.5);
          const center = [r2(Math.max(0, Math.min(1, cx))), r2(Math.max(0, Math.min(1, cy)))];
          if (t === "GRADIENT_ANGULAR") {
            const [ax, ay] = apply(inv, 1, 0.5);
            out.push({ type: "conic", center, angle: r2((((Math.atan2((ax - cx) * w, -(ay - cy) * h) * 180) / Math.PI) + 360) % 360), stops, ...extra });
          } else {
            if (t === "GRADIENT_DIAMOND") report.flattened("Diamond gradients became radial gradients.");
            out.push({ type: "radial", center, stops, ...extra });
          }
        }
      } else if (t === "IMAGE") {
        const media = mediaOf(p);
        if (media) out.push({ type: "image", media, fit: FIT[p.imageScaleMode] || "cover", ...(op < 0.999 ? { opacity: r2(op) } : {}) });
      } else if (t) report.dropped(`Paints of type ${t.toLowerCase().replace(/_/g, " ")} were not imported.`);
    }
    return out;
  };
  const strokesOf = (nc) => {
    const out = [];
    const w = r2(Math.max(0, num(nc.strokeWeight, 1)));
    if (!w) return out;
    for (const p of Array.isArray(nc.strokePaints) ? nc.strokePaints : []) {
      if (!isObj(p) || p.visible === false) continue;
      let c;
      if (p.type === "SOLID") c = colorOf(p.color);
      else if (Array.isArray(p.stops) && p.stops.length) {
        c = colorOf(p.stops[0].color);
        report.flattened("Gradient and image strokes became solid strokes in their first color.");
      } else continue;
      const s = { color: hexA(c.hex, c.a * Math.max(0, Math.min(1, num(p.opacity, 1)))), w, align: nc.strokeAlign === "INSIDE" ? "inside" : nc.strokeAlign === "OUTSIDE" ? "outside" : "center" };
      const dash = Array.isArray(nc.dashPattern) ? nc.dashPattern.filter(finite).slice(0, 16).map((x) => r2(Math.max(0, x))) : [];
      if (dash.length) s.dash = dash;
      if (nc.borderStrokeWeightsIndependent) s.sides = [nc.borderTopWeight, nc.borderRightWeight, nc.borderBottomWeight, nc.borderLeftWeight].map((x) => r2(Math.max(0, num(x, w))));
      out.push(s);
    }
    return out;
  };
  const effectsOf = (list) => {
    const out = [];
    for (const e of Array.isArray(list) ? list : []) {
      if (!isObj(e) || e.visible === false) continue;
      if (e.type === "DROP_SHADOW" || e.type === "INNER_SHADOW") {
        const c = colorOf(e.color);
        out.push({ type: "shadow", x: r2(num(e.offset?.x)), y: r2(num(e.offset?.y)), blur: r2(Math.max(0, num(e.radius))), spread: r2(num(e.spread)), color: hexA(c.hex, c.a), ...(e.type === "INNER_SHADOW" ? { inset: true } : {}) });
      } else if (e.type === "FOREGROUND_BLUR" || e.type === "LAYER_BLUR") out.push({ type: "blur", radius: r2(Math.max(0, num(e.radius))) });
      else if (e.type === "BACKGROUND_BLUR") out.push({ type: "backgroundBlur", radius: r2(Math.max(0, num(e.radius))) });
      else if (e.type) report.dropped(`Effects of type ${String(e.type).toLowerCase().replace(/_/g, " ")} were not imported.`);
    }
    return out;
  };
  const radiusOf = (nc) => {
    if (nc.rectangleCornerRadiiIndependent) {
      const r = [nc.rectangleTopLeftCornerRadius, nc.rectangleTopRightCornerRadius, nc.rectangleBottomRightCornerRadius, nc.rectangleBottomLeftCornerRadius].map((x) => r2(Math.max(0, num(x, num(nc.cornerRadius)))));
      return r.every((x) => x === r[0]) ? r[0] : r;
    }
    return r2(Math.max(0, num(nc.cornerRadius)));
  };
  const geometryOf = (list) => {
    let d = "";
    let rule = "nonzero";
    for (const g of Array.isArray(list) ? list : []) {
      const blob = blobs[num(g?.commandsBlob, -1)];
      if (!blob) continue;
      d += pathFromBlob(blob);
      if (g.windingRule === "ODD" || g.windingRule === "EVENODD") rule = "evenodd";
    }
    return { d, rule };
  };

  // ---------------------------------------------------------------------------------------- text
  const textStyle = (nc, base = null) => {
    const s = {};
    if (isObj(nc.fontName)) {
      s.font = cleanName(nc.fontName.family, "Inter").slice(0, 100);
      s.weight = weightOf(nc.fontName.style);
      if (/italic|oblique/i.test(nc.fontName.style || "")) s.italic = true;
      else if (base?.italic) s.italic = false;
    }
    const size = finite(nc.fontSize) ? Math.max(0.5, nc.fontSize) : base?.size || 16;
    if (finite(nc.fontSize)) s.size = r2(size);
    if (isObj(nc.lineHeight)) {
      const v = num(nc.lineHeight.value);
      const u = nc.lineHeight.units;
      if (u === "PIXELS" && v > 0) s.lineHeight = { px: r2(v) };
      else if (u === "PERCENT" && v > 0) s.lineHeight = { pct: r2(Math.min(1000, v)) };
      else if (u === "RAW" && v > 0) s.lineHeight = { pct: r2(Math.min(1000, v * 100)) };
      else s.lineHeight = "auto";
    }
    if (isObj(nc.letterSpacing)) {
      const v = num(nc.letterSpacing.value);
      s.tracking = r2(nc.letterSpacing.units === "PERCENT" ? (v / 100) * size : v);
    }
    if (nc.textCase) s.case = { UPPER: "upper", LOWER: "lower", TITLE: "title" }[nc.textCase] || "none";
    if (nc.textDecoration) s.decoration = { UNDERLINE: "underline", STRIKETHROUGH: "strike" }[nc.textDecoration] || "none";
    const solid = (Array.isArray(nc.fillPaints) ? nc.fillPaints : []).find((p) => isObj(p) && p.type === "SOLID" && p.visible !== false);
    if (solid) {
      const c = colorOf(solid.color);
      s.color = hexA(c.hex, c.a * Math.max(0, Math.min(1, num(solid.opacity, 1))));
    }
    return s;
  };
  const textOf = (nc) => {
    const td = isObj(nc.textData) ? nc.textData : {};
    const chars = Array.from(String(td.characters ?? "").slice(0, 200000));
    const style = { font: "Inter", size: 16, weight: 400, lineHeight: "auto", tracking: 0, align: "left", color: "#000000", ...textStyle(nc) };
    style.align = { CENTER: "center", RIGHT: "right", JUSTIFIED: "justify" }[nc.textAlignHorizontal] || "left";
    const table = new Map();
    for (const o of Array.isArray(td.styleOverrideTable) ? td.styleOverrideTable : []) if (isObj(o) && finite(o.styleID)) table.set(o.styleID, o);
    const ids = Array.isArray(td.characterStyleIDs) ? td.characterStyleIDs : [];
    const runs = [];
    let cur = null;
    let curId = null;
    for (let i = 0; i < chars.length; i++) {
      const sid = num(ids[i], 0);
      if (cur && sid === curId) {
        cur.t += chars[i];
        continue;
      }
      const o = sid ? table.get(sid) : null;
      const st = o ? textStyle(o, style) : {};
      const diff = {};
      for (const [k, v] of Object.entries(st)) if (JSON.stringify(v) !== JSON.stringify(style[k])) diff[k] = v;
      cur = { t: chars[i], s: diff };
      curId = sid;
      runs.push(cur);
      if (runs.length > 2000) break;
    }
    // merge neighbours with equal styles
    const merged = [];
    for (const r of runs) {
      const last = merged[merged.length - 1];
      if (last && JSON.stringify(last.s) === JSON.stringify(r.s)) last.t += r.t;
      else merged.push(r);
    }
    const autoSize = nc.textAutoResize === "WIDTH_AND_HEIGHT" ? "width" : nc.textAutoResize === "HEIGHT" ? "height" : "fixed";
    return { text: { runs: merged.length ? merged : [{ t: "", s: {} }], style, autoSize, maxLines: null }, autoSize };
  };

  // ---------------------------------------------------------------------------------------- components
  const protoId = new Map(); // guid (or overrideKey) → Proto id
  const specOf = new Map(); // guid → spec
  const specById = new Map(); // Proto id → spec
  const compIds = new Map(); // SYMBOL guid → Proto component id
  const setIds = new Map(); // state group guid → Proto set id
  const variantOf = new Map(); // SYMBOL guid → variant values (inside a set)
  const propDefs = new Map(); // def guid → { owner: Proto id of the prop owner, name, type }
  const ownerProps = new Map(); // owner Proto id → props object
  const instances = [];
  const binds = []; // { comp: SYMBOL guid, layer: Proto id, field, def }
  for (const nc of byGuid.values()) if (nc.type === "SYMBOL") compIds.set(gkey(nc.guid), b.id("n"));
  for (const nc of byGuid.values()) {
    if (!(nc.type === "FRAME" && nc.isStateGroup)) continue;
    const comps = childrenOf(nc).filter((c) => c.type === "SYMBOL");
    if (!comps.length) continue;
    const parsed = comps.map((c) => parseVariantName(c.name));
    if (!parsed.every(Boolean)) {
      report.flattened("A component set whose variants are not named “Property=value” became a frame of components.");
      continue;
    }
    const props = {};
    for (const v of parsed)
      for (const [axis, val] of Object.entries(v)) {
        props[axis] ||= { type: "variant", options: [], default: val };
        if (!props[axis].options.includes(val) && props[axis].options.length < 64) props[axis].options.push(val);
      }
    const id = b.id("n");
    setIds.set(gkey(nc.guid), id);
    ownerProps.set(id, props);
    comps.forEach((c, i) => {
      const full = {};
      for (const axis of Object.keys(props)) full[axis] = props[axis].options.includes(parsed[i][axis]) ? parsed[i][axis] : props[axis].default;
      variantOf.set(gkey(c.guid), full);
    });
  }
  const ownerOfSymbol = (sk) => {
    const sym = byGuid.get(sk);
    const set = sym ? setIds.get(gkey(sym.parentIndex?.guid)) : null;
    return set || compIds.get(sk);
  };
  // property definitions (text, boolean, instance swap) on sets and components
  for (const nc of byGuid.values()) {
    const owner = nc.type === "SYMBOL" ? ownerOfSymbol(gkey(nc.guid)) : setIds.get(gkey(nc.guid));
    if (!owner || !Array.isArray(nc.componentPropDefs)) continue;
    const props = ownerProps.get(owner) || {};
    ownerProps.set(owner, props);
    const used = new Set(Object.keys(props));
    for (const d of nc.componentPropDefs) {
      if (!isObj(d) || d.type === "VARIANT") continue;
      const type = { TEXT: "text", BOOL: "bool", INSTANCE_SWAP: "swap", NUMBER: "number" }[d.type];
      if (!type) {
        report.dropped(`Component properties of type ${String(d.type).toLowerCase()} were not imported.`);
        continue;
      }
      const nm = propName(d.name, used);
      const iv = isObj(d.initialValue) ? d.initialValue : {};
      const def = { type };
      if (type === "text" && typeof iv.textValue?.characters === "string") def.default = iv.textValue.characters.slice(0, 10000);
      if (type === "bool" && typeof iv.boolValue === "boolean") def.default = iv.boolValue;
      if (type === "number" && finite(iv.floatValue)) def.default = iv.floatValue;
      if (type === "swap") {
        const target = compIds.get(gkey(iv.guidValue));
        if (target) def.default = target;
      }
      props[nm] = def;
      propDefs.set(gkey(d.id), { owner, name: nm, type });
    }
  }

  // ---------------------------------------------------------------------------------------- layers
  const symbolOf = (stack) => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].type === "SYMBOL") return gkey(stack[i].guid);
    return null;
  };
  const listUnmapped = (nc) => {
    for (const k of Object.keys(nc)) if (!READ.has(k) && !QUIET.has(k) && nc[k] != null && !(Array.isArray(nc[k]) && !nc[k].length)) note(unmapped, k);
  };

  function convert(nc, parent, parentLayout, stack, depth) {
    if (depth > 48) {
      report.dropped("Layers nested more than 48 levels deep were left out.");
      return null;
    }
    const t = String(nc.type || "");
    if (META_TYPES.has(t)) return null;
    listUnmapped(nc);
    const w0 = Math.max(0, num(nc.size?.x));
    const h0 = Math.max(0, num(nc.size?.y));
    const m = matOf(nc.transform);
    const det = m[0] * m[3] - m[1] * m[2];
    if (det < 0) stats.flips++;
    const cx = m[0] * (w0 / 2) + m[2] * (h0 / 2) + m[4];
    const cy = m[1] * (w0 / 2) + m[3] * (h0 / 2) + m[5];
    const f = { name: cleanName(nc.name, t ? t[0] + t.slice(1).toLowerCase().replace(/_/g, " ") : "Layer") };
    if (nc.visible === false) f.visible = false;
    if (nc.locked) f.locked = true;
    if (finite(nc.opacity) && nc.opacity < 0.999) f.opacity = r2(Math.max(0, nc.opacity));
    const blend = BLEND[nc.blendMode];
    if (blend && blend !== "normal") f.blend = blend;
    else if (nc.blendMode && !blend) report.flattened(`The blend mode ${String(nc.blendMode).toLowerCase().replace(/_/g, " ")} became normal.`);
    const rot = matrixAngle(m);
    if (rot && Math.abs(rot) > 0.01) f.rot = rot;
    if (nc.mask) stats.masks++;
    const flowParent = !!parentLayout && nc.stackPositioning !== "ABSOLUTE";
    if (flowParent) f.pos = "flow";
    else if (parent) {
      f.pos = "abs";
      f.x = r2(cx - w0 / 2);
      f.y = r2(cy - h0 / 2);
      const hx = CX[nc.horizontalConstraint];
      const vy = CY[nc.verticalConstraint];
      if (hx && hx !== "left") f.cx = hx;
      if (vy && vy !== "top") f.cy = vy;
    } else {
      f.x = r2(cx - w0 / 2);
      f.y = r2(cy - h0 / 2);
    }
    const fx = effectsOf(nc.effects);
    if (fx.length) f.effects = fx;
    // sizes: fixed, or hug / fill in auto layout
    const ownHug = { w: false, h: false };
    const stackDir = nc.stackMode === "HORIZONTAL" ? "row" : nc.stackMode === "VERTICAL" ? "column" : null;
    if (stackDir) {
      const main = HUG.has(nc.stackPrimarySizing);
      const cross = HUG.has(nc.stackCounterSizing);
      ownHug.w = stackDir === "row" ? main : cross;
      ownHug.h = stackDir === "row" ? cross : main;
    }
    const sizeOf = (axis, hugText = false) => {
      const v = axis === "w" ? w0 : h0;
      if (flowParent) {
        const mainAxis = parentLayout.dir === "row" ? "w" : "h";
        if (axis === mainAxis && num(nc.stackChildPrimaryGrow) > 0) return { mode: "fill" };
        if (axis !== mainAxis && nc.stackChildAlignSelf === "STRETCH") return { mode: "fill" };
      }
      if (ownHug[axis] || hugText) return { mode: "hug" };
      return { mode: "fixed", value: r2(v) };
    };

    let s;
    const sk = gkey(nc.guid);
    if (t === "FRAME" || t === "SECTION" || t === "GROUP" || t === "SYMBOL" || t === "COMPONENT_SET") {
      const isSet = setIds.has(sk);
      let L = null;
      if (stackDir && t !== "GROUP" && t !== "SECTION") {
        stats.layouts++;
        const left = num(nc.stackHorizontalPadding, num(nc.stackPadding));
        const top = num(nc.stackVerticalPadding, num(nc.stackPadding));
        L = {
          type: "flex",
          dir: stackDir,
          gap: nc.stackPrimaryAlignItems === "SPACE_BETWEEN" ? 0 : r2(Math.max(0, num(nc.stackSpacing))),
          pad: [top, num(nc.stackPaddingRight, left), num(nc.stackPaddingBottom, top), left].map((x) => r2(Math.max(0, x))),
          align: ALIGN[nc.stackCounterAlignItems] || "start",
          justify: JUSTIFY[nc.stackPrimaryAlignItems] || "start",
        };
        if (nc.stackWrap === "WRAP") {
          L.wrap = true;
          L.rowGap = r2(Math.max(0, num(nc.stackCounterSpacing, num(nc.stackSpacing))));
        }
      }
      const childStack = [...stack, nc];
      const children = [];
      for (const k of childrenOf(nc)) {
        const c = convert(k, nc, L, childStack, depth + 1);
        if (c) children.push(c);
      }
      const fields = { ...f, w: sizeOf("w"), h: sizeOf("h"), layout: L || { type: "none" } };
      if (t === "GROUP") {
        stats.groups++;
        fields.fills = [];
        fields.clip = false;
      } else {
        fields.fills = fillsOf(nc.fillPaints, w0, h0);
        fields.strokes = strokesOf(nc);
        fields.clip = t === "SECTION" ? false : !nc.frameMaskDisabled;
        const r = radiusOf(nc);
        if (r) fields.radius = r;
      }
      if (t === "SYMBOL") {
        b.count();
        stats.components++;
        const id = compIds.get(sk);
        const v = variantOf.get(sk);
        if (v) fields.variant = v;
        else if (ownerProps.get(id) && Object.keys(ownerProps.get(id)).length) fields.props = ownerProps.get(id);
        s = { type: "component", id, fields, children };
      } else if (isSet) {
        b.count();
        stats.sets++;
        const id = setIds.get(sk);
        fields.props = ownerProps.get(id) || {};
        s = { type: "componentSet", id, fields, children };
      } else {
        s = spec(b, "frame", fields, children);
        if (!parent || parent.type === "CANVAS") stats.frames++;
      }
    } else if (t === "INSTANCE") {
      stats.instances++;
      const target = gkey(nc.symbolData?.symbolID);
      const comp = compIds.get(target);
      if (childrenOf(nc).length) stats.instanceKids++;
      if (!comp) {
        // a component from a library that is not in this file: keep what the file shows as a frame
        report.flattened("Instances of components that are not in this file (libraries) became frames.");
        const children = childrenOf(nc).map((k) => convert(k, nc, null, [...stack, nc], depth + 1)).filter(Boolean);
        s = spec(b, "frame", { ...f, w: sizeOf("w"), h: sizeOf("h"), layout: { type: "none" }, fills: fillsOf(nc.fillPaints, w0, h0), strokes: strokesOf(nc), clip: !nc.frameMaskDisabled }, children);
      } else {
        const set = setIds.get(gkey(byGuid.get(target)?.parentIndex?.guid));
        const fields = { ...f, of: set || comp, w: sizeOf("w"), h: sizeOf("h") };
        if (set && variantOf.get(target)) fields.variant = { ...variantOf.get(target) };
        s = spec(b, "instance", fields);
        instances.push({ s, nc, target });
      }
    } else if (t === "RECTANGLE" || t === "ROUNDED_RECTANGLE") {
      const r = radiusOf(nc);
      s = spec(b, "rect", { ...f, w: sizeOf("w"), h: sizeOf("h"), fills: fillsOf(nc.fillPaints, w0, h0), strokes: strokesOf(nc), ...(r ? { radius: r } : {}) });
    } else if (t === "ELLIPSE") {
      if (isObj(nc.arcData) && (num(nc.arcData.innerRadius) > 0 || Math.abs(num(nc.arcData.endingAngle, 2 * Math.PI) - num(nc.arcData.startingAngle)) < 6.28)) report.flattened("Arcs and rings became full ellipses.");
      s = spec(b, "ellipse", { ...f, w: sizeOf("w"), h: sizeOf("h"), fills: fillsOf(nc.fillPaints, w0, h0), strokes: strokesOf(nc) });
    } else if (t === "LINE") {
      s = spec(b, "line", { ...f, w: { mode: "fixed", value: r2(w0) }, h: { mode: "fixed", value: 0 }, strokes: strokesOf(nc) });
    } else if (t === "VECTOR" || t === "STAR" || t === "REGULAR_POLYGON" || t === "BOOLEAN_OPERATION") {
      if (t === "BOOLEAN_OPERATION") stats.bools++;
      stats.vectors++;
      let { d, rule } = geometryOf(nc.fillGeometry);
      let fills = fillsOf(nc.fillPaints, w0, h0);
      let strokes = strokesOf(nc).map((x) => ({ ...x, align: "center" }));
      if (!d) {
        // open paths with only a stroke: draw the stroke outline the file stores
        const sg = geometryOf(nc.strokeGeometry);
        if (sg.d && strokes.length) {
          d = sg.d;
          rule = "nonzero";
          fills = [{ type: "solid", color: strokes[0].color }];
          strokes = [];
          report.flattened("Open vector paths became filled outlines of their strokes.");
        }
      }
      if (!d) {
        report.dropped("Vector layers without stored geometry were left out.");
        return null;
      }
      s = spec(b, "vector", { ...f, w: { mode: "fixed", value: r2(w0) }, h: { mode: "fixed", value: r2(h0) }, d, rule, fills, strokes });
    } else if (t === "TEXT") {
      stats.text++;
      const { text, autoSize } = textOf(nc);
      const w = autoSize === "width" && !flowParent ? { mode: "hug" } : autoSize === "width" ? sizeOf("w", true) : sizeOf("w");
      const h = autoSize === "fixed" ? sizeOf("h") : flowParent ? sizeOf("h", true) : { mode: "hug" };
      s = spec(b, "text", { ...f, w, h, text });
    } else {
      note(droppedTypes, t || "unknown");
      return null;
    }
    // component property references inside a component
    if (Array.isArray(nc.componentPropRefs)) {
      const comp = symbolOf(stack);
      for (const ref of nc.componentPropRefs) {
        const fieldName = { VISIBLE: "visible", TEXT_DATA: "text", OVERRIDDEN_SYMBOL_ID: "of" }[ref?.componentPropNodeField];
        if (comp && fieldName) binds.push({ comp, layer: s.id, field: fieldName, def: gkey(ref.defID) });
      }
    }
    protoId.set(sk, s.id);
    if (nc.overrideKey) protoId.set(gkey(nc.overrideKey), s.id);
    specOf.set(sk, s);
    specById.set(s.id, s);
    return s;
  }

  // ---------------------------------------------------------------------------------------- pages
  const created = [];
  const pending = [];
  let offsetX = 0;
  let firstSize = null;
  for (const cv of canvases) {
    if (cv.internalOnly) continue;
    stats.pages++;
    let pageId = null;
    if (pageMode === "new") {
      const bg = isObj(cv.backgroundColor) ? colorOf(cv.backgroundColor).hex : null;
      pageId = b.page(cleanName(cv.name, "Page"), bg ? { bg } : {});
      created.push(pageId);
    }
    const top = childrenOf(cv);
    const layers = [];
    for (const nc of top) {
      const s = convert(nc, null, null, [], 0);
      if (s) layers.push(s);
    }
    const minX = layers.length ? Math.min(...layers.map((s) => num(s.fields.x))) : 0;
    let maxX = 0;
    for (const s of layers) {
      if (pageMode !== "new") s.fields.x = r2(num(s.fields.x) - minX + offsetX);
      maxX = Math.max(maxX, num(s.fields.x) + num(s.fields.w?.value));
      delete s.fields.pos;
      delete s.fields.cx;
      delete s.fields.cy;
      if (!firstSize && s.fields.w?.mode === "fixed" && s.fields.h?.mode === "fixed") firstSize = { w: s.fields.w.value, h: s.fields.h.value };
      pending.push({ s, page: pageId });
    }
    if (pageMode !== "new" && layers.length) offsetX = maxX + 200;
  }
  const internal = canvases.filter((c) => c.internalOnly);
  if (internal.some((c) => childrenOf(c).length)) report.note("Figma's internal page (styles and components from libraries) was not imported as a page.");

  // ---------------------------------------------------------------------------------------- bindings and instances
  for (const { comp, layer, field: fieldName, def } of binds) {
    const pd = propDefs.get(def);
    const compId = compIds.get(comp);
    const compSpec = compId && specById.get(compId);
    if (!pd || !compSpec || ownerOfSymbol(comp) !== pd.owner) continue;
    compSpec.fields.bind ||= {};
    compSpec.fields.bind[`${layer}.${fieldName}`] = pd.name;
  }
  const overFields = (o, mainSpec) => {
    const out = {};
    if (isObj(o.textData) && typeof o.textData.characters === "string" && mainSpec?.type === "text") out.text = { ...mainSpec.fields.text, runs: [{ t: o.textData.characters.slice(0, 100000), s: {} }] };
    if (Array.isArray(o.fillPaints)) out.fills = fillsOf(o.fillPaints, num(mainSpec?.fields?.w?.value, 100), num(mainSpec?.fields?.h?.value, 100));
    if (Array.isArray(o.strokePaints)) out.strokes = strokesOf({ ...(mainSpec ? { strokeWeight: mainSpec.fields.strokes?.[0]?.w ?? 1 } : {}), ...o });
    if (typeof o.visible === "boolean") out.visible = o.visible;
    if (finite(o.opacity)) out.opacity = r2(Math.max(0, Math.min(1, o.opacity)));
    if (Array.isArray(o.effects)) out.effects = effectsOf(o.effects);
    if (finite(o.cornerRadius)) out.radius = r2(Math.max(0, o.cornerRadius));
    const swap = compIds.get(gkey(o.overriddenSymbolID));
    if (swap && mainSpec?.type === "instance") out.of = swap;
    return out;
  };
  for (const { s, nc } of instances) {
    const props = {};
    for (const a of Array.isArray(nc.componentPropAssignments) ? nc.componentPropAssignments : []) {
      const pd = propDefs.get(gkey(a?.defID));
      if (!pd || pd.owner !== s.fields.of) continue;
      const v = isObj(a.value) ? a.value : {};
      if (pd.type === "text" && typeof v.textValue?.characters === "string") props[pd.name] = v.textValue.characters.slice(0, 10000);
      else if (pd.type === "bool" && typeof v.boolValue === "boolean") props[pd.name] = v.boolValue;
      else if (pd.type === "number" && finite(v.floatValue)) props[pd.name] = v.floatValue;
      else if (pd.type === "swap" && compIds.get(gkey(v.guidValue))) props[pd.name] = compIds.get(gkey(v.guidValue));
    }
    if (Object.keys(props).length) s.fields.props = props;
    const over = {};
    for (const o of Array.isArray(nc.symbolData?.symbolOverrides) ? nc.symbolData.symbolOverrides : []) {
      if (!isObj(o)) continue;
      const guids = Array.isArray(o.guidPath?.guids) ? o.guidPath.guids : [];
      const path = guids.map((g) => protoId.get(gkey(g)));
      if (!path.length || path.some((x) => !x)) {
        stats.lostOverrides++;
        continue;
      }
      const last = specById.get(path[path.length - 1]);
      const fields = overFields(o, last);
      if (!Object.keys(fields).length) continue;
      const key = path.join("/");
      over[key] = { ...(over[key] || {}), ...fields };
      stats.overrides++;
    }
    if (Object.keys(over).length) s.fields.over = over;
  }

  // ---------------------------------------------------------------------------------------- order and report
  const hasComp = (s) => s.type === "component" || s.type === "componentSet" || (s.children || []).some(hasComp);
  for (const { s, page } of [...pending.filter((x) => hasComp(x.s)), ...pending.filter((x) => !hasComp(x.s))]) b.add(s, { page });
  const roots = pending.map((x) => x.s.id);
  if (!roots.length && !stats.variables) throw new ImportError("The file has no layers that could be imported.", "format");

  const pl = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  report.kept(`${pl(stats.pages, "page")}${pageMode === "new" ? "" : " side by side on this page"} with ${pl(stats.frames, "top-level frame")}.`);
  if (stats.layouts) report.kept(`${pl(stats.layouts, "auto layout")} as flex layout.`);
  if (stats.components || stats.instances) report.kept(`${pl(stats.components, "component")}${stats.sets ? ` (${pl(stats.sets, "component set")} with variants)` : ""} and ${pl(stats.instances, "instance")} (${pl(stats.overrides, "override")}).`);
  if (stats.text) report.kept(`${pl(stats.text, "text layer")} with their styled runs.`);
  if (stats.vectors) report.kept(`${pl(stats.vectors, "vector layer")} from the file's stored geometry.`);
  if (stats.images) report.kept(`${pl(stats.images, "image")}.`);
  if (stats.variables) report.kept(`${pl(stats.variables, "variable")} in ${pl(stats.collections, "collection")}${stats.bound ? ` (${pl(stats.bound, "bound fill")})` : ""}.`);
  if (stats.bools) report.flattened(`${pl(stats.bools, "boolean group")} became single vector layers.`);
  if (stats.groups) report.flattened(`Groups became frames without layout (${stats.groups}).`);
  if (stats.masks) report.flattened(`${pl(stats.masks, "mask")} became ordinary layers (Proto has no masks; use a clipping frame).`);
  if (stats.flips) report.flattened(`${pl(stats.flips, "mirrored layer")} lost the mirroring.`);
  if (stats.instanceKids) report.note("Layers stored inside instances were ignored; instances show their component.");
  if (stats.missingImages) report.dropped(`${pl(stats.missingImages, "image")} could not be found in the file (a bare canvas has no images; use the .fig archive).`);
  if (stats.lostOverrides) report.dropped(`${pl(stats.lostOverrides, "instance override")} referred to layers that could not be found.`);
  for (const [type, n] of droppedTypes) report.dropped(`Layers of type ${type.toLowerCase().replace(/_/g, " ")} were not imported (${n}).`);
  const top = [...unmapped.entries()].sort((a, c) => c[1] - a[1]);
  if (top.length) report.dropped(`Properties not imported: ${top.slice(0, 40).map(([k, n]) => `${k} (${n})`).join(", ")}${top.length > 40 ? `, and ${top.length - 40} more` : ""}.`);
  report.note(`Best-effort import of a ${fig.kind} file (version ${fig.version}). The .fig format has no public specification; the reader follows public open-source descriptions and may miss or misread parts of newer files. Check the result against the original.`);
  report.note("Figma files are read only: OpenFini cannot save .fig files. Save the design as .ofini, or export it.");
  return { ops: b.ops(), roots, pages: created, report, size: firstSize || { w: 0, h: 0 } };
}

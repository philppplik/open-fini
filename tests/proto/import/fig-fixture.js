// Synthetic Figma `.fig` files for the importer tests (tests only: OpenFini never writes .fig).
//
// Built from the public description of the container and of the Kiwi encoding (see engine/proto/import/fig.js): a
// small Kiwi schema written here by hand with the field names the public write-ups describe, a Kiwi encoder, and the
// "fig-kiwi" container with DEFLATE or Zstandard chunks, optionally inside a ZIP with images. No real Figma file is
// used or committed.
import { zstdCompressSync } from "node:zlib";
import { deflateSync, zipSync, strToU8 } from "../../../app/vendor/fflate/fflate.js";

// ------------------------------------------------------------------------------------------------ Kiwi encoder

class Writer {
  constructor() {
    this.a = [];
  }
  byte(v) {
    this.a.push(v & 255);
  }
  uint(v) {
    v >>>= 0;
    do {
      let c = v & 127;
      v >>>= 7;
      if (v) c |= 128;
      this.a.push(c);
    } while (v);
  }
  int(v) {
    this.uint((v << 1) ^ (v >> 31));
  }
  float(v) {
    const f = new Float32Array([v]);
    let bits = new Uint32Array(f.buffer)[0];
    if (!bits) return this.byte(0);
    bits = ((bits >>> 23) | (bits << 9)) >>> 0;
    this.a.push(bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255);
  }
  string(s) {
    for (const b of new TextEncoder().encode(s)) this.a.push(b);
    this.a.push(0);
  }
  bytes() {
    return Uint8Array.from(this.a);
  }
}

const BUILTIN = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"];
const KIND = { ENUM: 0, STRUCT: 1, MESSAGE: 2 };

/** Encodes a schema given as [{ name, kind, fields: [[name, type, isArray?]] }] (enums: fields are names). */
export function encodeSchema(defs) {
  const w = new Writer();
  const index = new Map(defs.map((d, i) => [d.name, i]));
  w.uint(defs.length);
  for (const d of defs) {
    w.string(d.name);
    w.byte(KIND[d.kind]);
    w.uint(d.fields.length);
    d.fields.forEach((f, i) => {
      if (d.kind === "ENUM") {
        w.string(f);
        w.int(0);
        w.byte(0);
        w.uint(i);
        return;
      }
      const [name, type, isArray] = f;
      w.string(name);
      const bi = BUILTIN.indexOf(type);
      w.int(bi >= 0 ? ~bi : index.get(type));
      w.byte(isArray ? 1 : 0);
      w.uint(d.kind === "MESSAGE" ? i + 1 : i);
    });
  }
  return w.bytes();
}

/** Encodes `value` as `type` with the schema definitions. */
export function encodeMessage(defs, type, value) {
  const byName = new Map(defs.map((d) => [d.name, d]));
  const w = new Writer();
  const one = (t, v) => {
    switch (t) {
      case "bool":
        return w.byte(v ? 1 : 0);
      case "byte":
        return w.byte(v);
      case "int":
        return w.int(v);
      case "uint":
        return w.uint(v);
      case "float":
        return w.float(v);
      case "string":
        return w.string(v);
      default: {
        const d = byName.get(t);
        if (d.kind === "ENUM") return w.uint(d.fields.indexOf(v));
        if (d.kind === "STRUCT") {
          for (const [n, ft, arr] of d.fields) field(ft, arr, v[n]);
          return;
        }
        d.fields.forEach(([n, ft, arr], i) => {
          if (v[n] === undefined) return;
          w.uint(i + 1);
          field(ft, arr, v[n]);
        });
        w.uint(0);
      }
    }
  };
  const field = (t, arr, v) => {
    if (!arr) return one(t, v);
    w.uint(v.length);
    for (const x of v) one(t, x);
  };
  one(type, value);
  return w.bytes();
}

// ------------------------------------------------------------------------------------------------ schema

const S = (name, fields) => ({ name, kind: "STRUCT", fields });
const M = (name, fields) => ({ name, kind: "MESSAGE", fields });
const E = (name, fields) => ({ name, kind: "ENUM", fields });

export const SCHEMA = [
  E("MessageType", ["JOIN_START", "NODE_CHANGES"]),
  E("NodePhase", ["CREATED", "REMOVED"]),
  E("NodeType", ["NONE", "DOCUMENT", "CANVAS", "GROUP", "FRAME", "BOOLEAN_OPERATION", "VECTOR", "STAR", "LINE", "ELLIPSE", "RECTANGLE", "REGULAR_POLYGON", "ROUNDED_RECTANGLE", "TEXT", "SLICE", "SYMBOL", "INSTANCE", "STICKY", "SECTION", "VARIABLE_SET", "VARIABLE", "CONNECTOR"]),
  E("PaintType", ["SOLID", "GRADIENT_LINEAR", "GRADIENT_RADIAL", "GRADIENT_ANGULAR", "GRADIENT_DIAMOND", "IMAGE"]),
  E("EffectType", ["INNER_SHADOW", "DROP_SHADOW", "FOREGROUND_BLUR", "BACKGROUND_BLUR"]),
  E("StrokeAlign", ["CENTER", "INSIDE", "OUTSIDE"]),
  E("StackMode", ["NONE", "HORIZONTAL", "VERTICAL"]),
  E("StackAlign", ["MIN", "CENTER", "MAX", "SPACE_BETWEEN", "BASELINE"]),
  E("StackSize", ["FIXED", "RESIZE_TO_FIT", "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE"]),
  E("StackAlignSelf", ["AUTO", "STRETCH"]),
  E("StackPositioning", ["AUTO", "ABSOLUTE"]),
  E("ConstraintType", ["MIN", "CENTER", "MAX", "STRETCH", "SCALE"]),
  E("TextAutoResize", ["NONE", "WIDTH_AND_HEIGHT", "HEIGHT"]),
  E("TextAlignHorizontal", ["LEFT", "CENTER", "RIGHT", "JUSTIFIED"]),
  E("NumberUnits", ["RAW", "PIXELS", "PERCENT"]),
  E("WindingRule", ["NONZERO", "ODD"]),
  E("BlendMode", ["PASS_THROUGH", "NORMAL", "MULTIPLY", "SCREEN", "LINEAR_BURN"]),
  E("ImageScaleMode", ["STRETCH", "FIT", "FILL", "TILE"]),
  E("ComponentPropType", ["BOOL", "TEXT", "INSTANCE_SWAP", "VARIANT"]),
  E("ComponentPropNodeField", ["VISIBLE", "TEXT_DATA", "OVERRIDDEN_SYMBOL_ID"]),
  E("VariableResolvedDataType", ["BOOLEAN", "FLOAT", "STRING", "COLOR"]),
  S("GUID", [["sessionID", "uint"], ["localID", "uint"]]),
  S("Color", [["r", "float"], ["g", "float"], ["b", "float"], ["a", "float"]]),
  S("Vector", [["x", "float"], ["y", "float"]]),
  S("Matrix", [["m00", "float"], ["m01", "float"], ["m02", "float"], ["m10", "float"], ["m11", "float"], ["m12", "float"]]),
  M("ParentIndex", [["guid", "GUID"], ["position", "string"]]),
  M("ColorStop", [["color", "Color"], ["position", "float"]]),
  M("Image", [["hash", "byte", true], ["name", "string"]]),
  M("VariableAlias", [["guid", "GUID"]]),
  M("VariableAnyValue", [["boolValue", "bool"], ["textValue", "string"], ["floatValue", "float"], ["colorValue", "Color"], ["alias", "VariableAlias"]]),
  M("VariableData", [["value", "VariableAnyValue"]]),
  M("Paint", [["type", "PaintType"], ["color", "Color"], ["opacity", "float"], ["visible", "bool"], ["stops", "ColorStop", true], ["transform", "Matrix"], ["image", "Image"], ["imageScaleMode", "ImageScaleMode"], ["colorVar", "VariableData"]]),
  M("Effect", [["type", "EffectType"], ["color", "Color"], ["offset", "Vector"], ["radius", "float"], ["spread", "float"], ["visible", "bool"]]),
  M("FontName", [["family", "string"], ["style", "string"], ["postscript", "string"]]),
  M("Number", [["value", "float"], ["units", "NumberUnits"]]),
  M("Path", [["windingRule", "WindingRule"], ["commandsBlob", "uint"]]),
  M("GUIDPath", [["guids", "GUID", true]]),
  M("ComponentPropValue", [["boolValue", "bool"], ["textValue", "TextData"], ["guidValue", "GUID"]]),
  M("ComponentPropDef", [["id", "GUID"], ["name", "string"], ["initialValue", "ComponentPropValue"], ["type", "ComponentPropType"]]),
  M("ComponentPropRef", [["defID", "GUID"], ["componentPropNodeField", "ComponentPropNodeField"]]),
  M("ComponentPropAssignment", [["defID", "GUID"], ["value", "ComponentPropValue"]]),
  M("SymbolData", [["symbolID", "GUID"], ["symbolOverrides", "NodeChange", true]]),
  M("VariableSetMode", [["id", "GUID"], ["name", "string"]]),
  M("VariableSetID", [["guid", "GUID"]]),
  M("VariableDataValuesEntry", [["modeID", "GUID"], ["variableData", "VariableData"]]),
  M("VariableDataValues", [["entries", "VariableDataValuesEntry", true]]),
  M("TextData", [["characters", "string"], ["characterStyleIDs", "uint", true], ["styleOverrideTable", "NodeChange", true]]),
  M("NodeChange", [
    ["guid", "GUID"], ["phase", "NodePhase"], ["parentIndex", "ParentIndex"], ["type", "NodeType"], ["name", "string"], ["visible", "bool"], ["locked", "bool"], ["opacity", "float"], ["blendMode", "BlendMode"],
    ["size", "Vector"], ["transform", "Matrix"], ["fillPaints", "Paint", true], ["strokePaints", "Paint", true], ["strokeWeight", "float"], ["strokeAlign", "StrokeAlign"], ["dashPattern", "float", true],
    ["cornerRadius", "float"], ["rectangleCornerRadiiIndependent", "bool"], ["rectangleTopLeftCornerRadius", "float"], ["rectangleTopRightCornerRadius", "float"], ["rectangleBottomRightCornerRadius", "float"], ["rectangleBottomLeftCornerRadius", "float"],
    ["effects", "Effect", true], ["frameMaskDisabled", "bool"],
    ["stackMode", "StackMode"], ["stackSpacing", "float"], ["stackHorizontalPadding", "float"], ["stackVerticalPadding", "float"], ["stackPaddingRight", "float"], ["stackPaddingBottom", "float"], ["stackPrimaryAlignItems", "StackAlign"], ["stackCounterAlignItems", "StackAlign"], ["stackPrimarySizing", "StackSize"], ["stackCounterSizing", "StackSize"], ["stackChildPrimaryGrow", "float"], ["stackChildAlignSelf", "StackAlignSelf"], ["stackPositioning", "StackPositioning"],
    ["horizontalConstraint", "ConstraintType"], ["verticalConstraint", "ConstraintType"],
    ["textData", "TextData"], ["fontName", "FontName"], ["fontSize", "float"], ["lineHeight", "Number"], ["letterSpacing", "Number"], ["textAlignHorizontal", "TextAlignHorizontal"], ["textAutoResize", "TextAutoResize"], ["styleID", "uint"],
    ["fillGeometry", "Path", true], ["strokeGeometry", "Path", true],
    ["symbolData", "SymbolData"], ["guidPath", "GUIDPath"], ["overriddenSymbolID", "GUID"], ["isStateGroup", "bool"], ["componentPropDefs", "ComponentPropDef", true], ["componentPropRefs", "ComponentPropRef", true], ["componentPropAssignments", "ComponentPropAssignment", true],
    ["internalOnly", "bool"], ["backgroundColor", "Color"],
    ["variableSetModes", "VariableSetMode", true], ["variableSetID", "VariableSetID"], ["variableResolvedType", "VariableResolvedDataType"], ["variableDataValues", "VariableDataValues"],
    ["prototypeInteractions", "string", true],
  ]),
  M("Blob", [["bytes", "byte", true]]),
  M("Message", [["type", "MessageType"], ["nodeChanges", "NodeChange", true], ["blobs", "Blob", true]]),
];

// ------------------------------------------------------------------------------------------------ container

const u32 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];

/** The canvas bytes ("fig-kiwi", version, schema chunk, data chunk). */
export function canvasBytes(message, { compression = "zstd", schema = SCHEMA, header = "fig-kiwi", version = 48 } = {}) {
  const pack = (b) => (compression === "zstd" ? new Uint8Array(zstdCompressSync(b)) : deflateSync(b));
  const s = pack(encodeSchema(schema));
  const d = pack(encodeMessage(schema, "Message", message));
  const out = new Uint8Array(12 + 8 + s.length + d.length);
  out.set(strToU8(header), 0);
  out.set(u32(version), 8);
  out.set(u32(s.length), 12);
  out.set(s, 16);
  out.set(u32(d.length), 16 + s.length);
  out.set(d, 20 + s.length);
  return out;
}

/** A `.fig` archive: canvas.fig, meta.json and images/<hash>. */
export function figArchive(message, { images = {}, ...o } = {}) {
  const files = { "canvas.fig": canvasBytes(message, o), "meta.json": strToU8(JSON.stringify({ file_name: "Synthetic" })) };
  for (const [h, bytes] of Object.entries(images)) files[`images/${h}`] = bytes;
  return zipSync(files);
}

// ------------------------------------------------------------------------------------------------ a design

const G = (localID) => ({ sessionID: 1, localID });
const at = (parent, position) => ({ guid: G(parent), position });
const tr = (x, y) => ({ m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y });
const rgb = (r, g, b, a = 1) => ({ r, g, b, a });
const solid = (c, extra = {}) => ({ type: "SOLID", color: c, opacity: 1, visible: true, ...extra });

/** A square path blob: move, three lines, close (float32 little-endian). */
export function squareBlob(s = 10) {
  const out = [];
  const pt = (cmd, ...v) => {
    out.push(cmd);
    for (const x of v) {
      const b = new Uint8Array(new Float32Array([x]).buffer);
      out.push(...b);
    }
  };
  pt(1, 0, 0);
  pt(2, s, 0);
  pt(2, s, s);
  pt(2, 0, s);
  out.push(0);
  return Uint8Array.from(out);
}

export const IMAGE_HASH = "0123456789abcdef0123456789abcdef01234567";

/** The message of a small design covering the mapped features. */
export function sampleMessage() {
  const n = [];
  const add = (x) => n.push(x);
  add({ guid: G(0), type: "DOCUMENT", name: "Document" });
  add({ guid: G(1), parentIndex: at(0, "!"), type: "CANVAS", name: "Screens", backgroundColor: rgb(0.95, 0.95, 0.96) });
  add({ guid: G(2), parentIndex: at(0, "\""), type: "CANVAS", name: "Components" });
  add({ guid: G(3), parentIndex: at(0, "#"), type: "CANVAS", name: "Internal Only Canvas", internalOnly: true });
  // variables
  add({ guid: G(80), parentIndex: at(3, "!"), type: "VARIABLE_SET", name: "Theme", variableSetModes: [{ id: G(81), name: "Light" }, { id: G(82), name: "Dark" }] });
  add({ guid: G(83), parentIndex: at(3, "\""), type: "VARIABLE", name: "color/brand", variableSetID: { guid: G(80) }, variableResolvedType: "COLOR", variableDataValues: { entries: [{ modeID: G(81), variableData: { value: { colorValue: rgb(0.2, 0.4, 1) } } }, { modeID: G(82), variableData: { value: { colorValue: rgb(0.1, 0.1, 0.5) } } }] } });
  add({ guid: G(84), parentIndex: at(3, "#"), type: "VARIABLE", name: "space/md", variableSetID: { guid: G(80) }, variableResolvedType: "FLOAT", variableDataValues: { entries: [{ modeID: G(81), variableData: { value: { floatValue: 16 } } }, { modeID: G(82), variableData: { value: { floatValue: 16 } } }] } });
  add({ guid: G(85), parentIndex: at(3, "$"), type: "VARIABLE", name: "color/accent", variableSetID: { guid: G(80) }, variableResolvedType: "COLOR", variableDataValues: { entries: [{ modeID: G(81), variableData: { value: { alias: { guid: G(83) } } } }] } });

  // a component set "Button" with two variants, a text property and a boolean property
  add({ guid: G(40), parentIndex: at(2, "!"), type: "FRAME", name: "Button", isStateGroup: true, size: { x: 300, y: 100 }, transform: tr(0, 0), componentPropDefs: [{ id: G(90), name: "Label#90:0", type: "TEXT", initialValue: { textValue: { characters: "Button" } } }, { id: G(91), name: "Show icon", type: "BOOL", initialValue: { boolValue: true } }] });
  for (const [g, size, x] of [[41, "sm", 0], [44, "lg", 150]]) {
    add({ guid: G(g), parentIndex: at(40, g === 41 ? "!" : "\""), type: "SYMBOL", name: `Size=${size}, State=default`, size: { x: 120, y: 40 }, transform: tr(x, 0), fillPaints: [solid(rgb(0.2, 0.4, 1), { colorVar: { value: { alias: { guid: G(83) } } } })], cornerRadius: 8, stackMode: "HORIZONTAL", stackSpacing: 8, stackHorizontalPadding: 16, stackVerticalPadding: 8, stackPrimarySizing: "RESIZE_TO_FIT", stackCounterSizing: "RESIZE_TO_FIT", stackCounterAlignItems: "CENTER", stackPrimaryAlignItems: "CENTER" });
    add({ guid: G(g + 1), parentIndex: at(g, "!"), type: "TEXT", name: "Label", size: { x: 60, y: 20 }, transform: tr(0, 0), textData: { characters: "Button" }, fontName: { family: "Inter", style: "Semi Bold" }, fontSize: 14, fillPaints: [solid(rgb(1, 1, 1))], textAutoResize: "WIDTH_AND_HEIGHT", componentPropRefs: [{ defID: G(90), componentPropNodeField: "TEXT_DATA" }] });
    add({ guid: G(g + 2), parentIndex: at(g, "\""), type: "ELLIPSE", name: "Icon", size: { x: 12, y: 12 }, transform: tr(0, 0), fillPaints: [solid(rgb(1, 1, 1))], componentPropRefs: [{ defID: G(91), componentPropNodeField: "VISIBLE" }] });
  }
  // a single component "Avatar"
  add({ guid: G(50), parentIndex: at(2, "\""), type: "SYMBOL", name: "Avatar", size: { x: 40, y: 40 }, transform: tr(400, 0), fillPaints: [{ type: "IMAGE", visible: true, opacity: 1, image: { hash: Uint8Array.from(IMAGE_HASH.match(/../g).map((h) => parseInt(h, 16))), name: "avatar.png" }, imageScaleMode: "FILL" }], cornerRadius: 20 });

  // the screen: an auto layout frame
  add({ guid: G(10), parentIndex: at(1, "!"), type: "FRAME", name: "Home", size: { x: 390, y: 844 }, transform: tr(100, 50), fillPaints: [solid(rgb(1, 1, 1))], stackMode: "VERTICAL", stackSpacing: 12, stackHorizontalPadding: 24, stackVerticalPadding: 32, stackPaddingRight: 24, stackPaddingBottom: 32, stackCounterAlignItems: "MIN", effects: [{ type: "DROP_SHADOW", color: rgb(0, 0, 0, 0.25), offset: { x: 0, y: 4 }, radius: 16, spread: 0, visible: true }], prototypeInteractions: ["x"] });
  add({ guid: G(11), parentIndex: at(10, "!"), type: "TEXT", name: "Title", size: { x: 342, y: 32 }, transform: tr(24, 32), textData: { characters: "Hello world", characterStyleIDs: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1], styleOverrideTable: [{ styleID: 1, fontName: { family: "Inter", style: "Bold Italic" }, fillPaints: [solid(rgb(1, 0, 0))] }] }, fontName: { family: "Inter", style: "Regular" }, fontSize: 24, lineHeight: { value: 32, units: "PIXELS" }, letterSpacing: { value: 2, units: "PERCENT" }, textAlignHorizontal: "CENTER", textAutoResize: "HEIGHT", stackChildAlignSelf: "STRETCH", fillPaints: [solid(rgb(0.1, 0.1, 0.1))] });
  add({ guid: G(12), parentIndex: at(10, "\""), type: "RECTANGLE", name: "Card", size: { x: 342, y: 120 }, transform: tr(24, 76), stackChildPrimaryGrow: 1, stackChildAlignSelf: "STRETCH", rectangleCornerRadiiIndependent: true, rectangleTopLeftCornerRadius: 12, rectangleTopRightCornerRadius: 12, rectangleBottomRightCornerRadius: 0, rectangleBottomLeftCornerRadius: 0, fillPaints: [{ type: "GRADIENT_LINEAR", visible: true, opacity: 1, stops: [{ color: rgb(1, 0, 0), position: 0 }, { color: rgb(0, 0, 1), position: 1 }], transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 } }], strokePaints: [solid(rgb(0, 0, 0, 0.5))], strokeWeight: 2, strokeAlign: "INSIDE", dashPattern: [4, 2] });
  add({ guid: G(13), parentIndex: at(10, "#"), type: "INSTANCE", name: "Primary", size: { x: 120, y: 40 }, transform: tr(24, 208), symbolData: { symbolID: G(44), symbolOverrides: [{ guidPath: { guids: [G(45)] }, textData: { characters: "Pay now" } }, { guidPath: { guids: [G(99)] }, visible: false }] }, componentPropAssignments: [{ defID: G(91), value: { boolValue: false } }] });
  add({ guid: G(14), parentIndex: at(10, "$"), type: "VECTOR", name: "Star", size: { x: 10, y: 10 }, transform: tr(0, 0), stackPositioning: "ABSOLUTE", horizontalConstraint: "MAX", verticalConstraint: "MIN", fillGeometry: [{ windingRule: "ODD", commandsBlob: 0 }], fillPaints: [solid(rgb(1, 0.8, 0))] });
  add({ guid: G(15), parentIndex: at(10, "%"), type: "GROUP", name: "Group", size: { x: 50, y: 50 }, transform: tr(0, 300), stackPositioning: "ABSOLUTE" });
  add({ guid: G(16), parentIndex: at(15, "!"), type: "LINE", name: "Divider", size: { x: 50, y: 0 }, transform: tr(0, 25), strokePaints: [solid(rgb(0, 0, 0))], strokeWeight: 1 });
  add({ guid: G(17), parentIndex: at(10, "&"), type: "STICKY", name: "Note", size: { x: 10, y: 10 }, transform: tr(0, 0) });
  add({ guid: G(18), parentIndex: at(10, "'"), type: "INSTANCE", name: "Me", size: { x: 40, y: 40 }, transform: tr(0, 0), symbolData: { symbolID: G(50) } });
  // a rotated rectangle at the top level
  const a = Math.PI / 4;
  add({ guid: G(20), parentIndex: at(1, "\""), type: "RECTANGLE", name: "Rotated", size: { x: 100, y: 50 }, transform: { m00: Math.cos(a), m01: -Math.sin(a), m02: 600, m10: Math.sin(a), m11: Math.cos(a), m12: 100 }, fillPaints: [solid(rgb(0, 0.5, 0), { opacity: 0.5 })] });
  // a removed node is ignored
  add({ guid: G(21), parentIndex: at(1, "#"), type: "RECTANGLE", name: "Gone", phase: "REMOVED" });
  return { type: "NODE_CHANGES", nodeChanges: n, blobs: [{ bytes: squareBlob(10) }] };
}

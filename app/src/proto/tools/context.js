// What the toolbar of the Proto Studio offers for the current situation (docs/proto-studio.md ▸ Toolbar). Pure: no DOM
// (tests/proto/context.test.js).
//
//   contextOf(model, ids) → "text" | "layout" | "frame" | "image" | "component" | "instance" | "boolean" | "shape" | "multi" | null
//   contextItems(kind) → [["proto.command" | { id, icon, label, op(model, ids, box), on?(node) }, …], …]   groups
//   VECTOR_TOOLS                     the tools inside the vector edit mode
import { N_ } from "../../i18n/index.js";
import { field } from "../../engine/proto/schema.js";
import { align, setFields } from "./edit.js";

export const VECTOR_TOOLS = Object.freeze([
  { id: "move", icon: "cursor", label: N_("Move points"), key: "V" },
  { id: "pen", icon: "vector-pen", label: N_("Pen"), key: "P" },
  { id: "bend", icon: "bezier2", label: N_("Bend"), key: "B" },
  { id: "cut", icon: "scissors", label: N_("Cut path"), key: "X" },
  { id: "corner", icon: "app", label: N_("Corner radius"), key: "K" },
]);

const SHAPES = new Set(["rect", "ellipse", "line", "vector"]);

export function contextOf(model, ids) {
  const nodes = ids.map((id) => model.nodes[id]).filter(Boolean);
  if (!nodes.length) return null;
  if (nodes.length > 1) return "multi";
  const n = nodes[0];
  if (n.type === "frame") return ["flex", "grid"].includes(field(n, "layout")?.type) ? "layout" : "frame";
  if (n.type === "component" || n.type === "componentSet") return "component";
  if (SHAPES.has(n.type)) return "shape";
  return ["text", "image", "instance", "boolean"].includes(n.type) ? n.type : null;
}

const alignTo = (edge, icon, label) => ({ id: `align-${edge}`, icon, label, op: (m, ids, box) => align(m, ids, edge, box) });
const textAlign = (value, icon, label) => ({
  id: `text-${value}`,
  icon,
  label,
  on: (n) => (n.text?.style?.align || "left") === value,
  op: (m, ids) => setFields(m, ids, { text: { ...m.nodes[ids[0]].text, style: { ...m.nodes[ids[0]].text?.style, align: value } } }),
});
const direction = (dir, icon, label) => ({
  id: `dir-${dir}`,
  icon,
  label,
  on: (n) => n.layout?.type === "flex" && (n.layout.dir || "row") === dir,
  op: (m, ids) => (m.nodes[ids[0]].layout?.type === "flex" ? setFields(m, ids, { layout: { ...m.nodes[ids[0]].layout, dir } }) : null),
});
const imageFit = (fit, icon, label) => ({
  id: `fit-${fit}`,
  icon,
  label,
  on: (n) => (n.fills || []).some((f) => f?.type === "image" && (f.fit || "cover") === fit),
  op: (m, ids) => setFields(m, ids, { fills: (m.nodes[ids[0]].fills || []).map((f) => (f?.type === "image" ? { ...f, fit } : f)) }),
});

const BOOLS = ["proto.bool.union", "proto.bool.subtract", "proto.bool.intersect", "proto.bool.exclude"];
const SETS = {
  text: [["proto.editText"], [textAlign("left", "text-left", N_("Align left")), textAlign("center", "text-center", N_("Align center")), textAlign("right", "text-right", N_("Align right"))], ["proto.autoLayout"]],
  frame: [["proto.autoLayout", "proto.gridLayout"], ["proto.addLayoutGrid"], ["proto.createComponent"]],
  layout: [[direction("row", "arrow-right", N_("Horizontal")), direction("column", "arrow-down", N_("Vertical"))], ["proto.gridLayout", "proto.addLayoutGrid"], ["proto.createComponent"]],
  image: [[imageFit("cover", "crop", N_("Fill the box (crop)")), imageFit("contain", "aspect-ratio", N_("Show the whole image"))], ["proto.autoLayout", "proto.createComponent"]],
  component: [["proto.duplicate"], ["proto.addLayoutGrid"]],
  instance: [["proto.goToMain", "proto.resetInstance", "proto.detachInstance"]],
  boolean: [BOOLS, ["proto.flatten", "proto.copySvg"]],
  shape: [["proto.editVector"], ["proto.flatten", "proto.outlineStroke"], ["proto.copySvg"]],
  multi: [
    [
      alignTo("left", "align-start", N_("Align left")),
      alignTo("hcenter", "align-center", N_("Align horizontal centers")),
      alignTo("right", "align-end", N_("Align right")),
      alignTo("top", "align-top", N_("Align top")),
      alignTo("vcenter", "align-middle", N_("Align vertical centers")),
      alignTo("bottom", "align-bottom", N_("Align bottom")),
    ],
    BOOLS,
    ["proto.group", "proto.autoLayout", "proto.createComponent"],
  ],
};
export const contextItems = (kind) => SETS[kind] || [];
export const CONTEXTS = Object.freeze(Object.keys(SETS));

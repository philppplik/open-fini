// The node library of the material graph (docs/concepts/world-studio.md §7.2). A node type is one entry:
//   { group, inputs: { [name]: input }, outputs: { [name]: type }, run(O, i, c), view?, shown?(node) }
//   input   { type, def, min?, max?, soft? (end of a slider), step?, unit?, static?, fixed?, flag?, of? (enum values), bind?, link?,
//           hidden?, optional? }. `static` inputs shape the shader (they are never linked, and changing one compiles
//           again); every other constant is a uniform. `def: { bind }` takes geometry (UV, object, world position).
//           `fixed`: never linked, but still a uniform. `flag`: the node leaves out work while the value is the default (i.used), so leaving the default
//           compiles again. `link`: only useful with a link; `hidden`: imported data, not offered in the editor.
//   run     builds the outputs with the algebra `O` (../cpu.js on batches, world/render/tsl.js as a shader): i(name) is
//           an input's value, i.linked / i.used (linked, or not the default) and i.at(shift, name) ask about it,
//           c.geo(name) is geometry, c.problem(code, message) reports what cannot work. An output may be a function
//           (made only when something uses it) or null (no value: the input it feeds keeps its constant).
//   view    the node depends on the camera, so its result cannot be baked into an image
//   time    the node depends on the time (c.time() → [seconds since the start of the timeline, its length])
//
// Public API: NODES, nodeType(type), inputsOf(node) → [[name, input]] (what the editor shows), GROUPS
import { NOISE } from "./noise.js";
import { TEXTURE } from "./texture.js";
import { INPUT, COLORS, MATH } from "./values.js";
import { OUTPUT } from "./output.js";

export const NODES = Object.freeze({ ...OUTPUT, ...TEXTURE, ...NOISE, ...COLORS, ...INPUT, ...MATH });
export const GROUPS = Object.freeze(["texture", "noise", "color", "math", "vector", "input", "util"]);
export const nodeType = (type) => (Object.hasOwn(NODES, type) ? NODES[type] : null);

/** The inputs of a node that people see: without hidden data and without operands its operation does not read. */
export function inputsOf(node) {
  const def = nodeType(node?.type);
  if (!def) return [];
  const only = def.shown?.(node);
  return Object.entries(def.inputs).filter(([k, d]) => (!d.hidden || node.in?.[k] !== undefined) && (!only || d.static || only.includes(k)));
}

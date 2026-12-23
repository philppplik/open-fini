// Probe materials for the node library: one per node output, with something to show. Shared by the CPU tests and the GPU
// comparison (tests/world/render/gpu.test.js).
import { NODES } from "../../../app/src/engine/world/material/nodes/index.js";

const UV = { bind: "uv" };
/** Inputs that make a node vary over the unit square, by node type ("link:u" / "link:color" feed it a varying value). */
const VARY = {
  "color.mix": { a: "color", factor: "u" },
  "color.ramp": { value: "u" },
  "color.adjust": { color: "color" },
  "color.invert": { color: "color" },
  "color.levels": { value: "u" },
  "color.blackbody": { kelvin: "kelvin" },
  "color.separate": { color: "color" },
  "color.combine": { x: "u", y: "v" },
  "math.calc": { a: "u", b: "v" },
  "math.remap": { x: "u" },
  "vector.calc": { a: "vec" },
  "vector.measure": { a: "vec" },
  "vector.separate": { vector: "vec" },
  "vector.combine": { x: "u", y: "v" },
  "util.switch": { a: "color" },
  "util.reroute": { value: "color" },
  "input.time": { length: "len" },
};
const EXTRA = {
  "color.adjust": { hue: 40, saturation: 0.7, value: 1.1, contrast: 1.2, gamma: 1.3 },
  "color.mix": { blend: "overlay", b: "#3366cc" },
  "color.ramp": { ramp: { gradient: { spread: "reflect", stops: [{ o: 0, color: "#ff0000", alpha: 1 }, { o: 0.4, color: "#00ff80", alpha: 0.5 }, { o: 1, color: "#1020ff", alpha: 1 }] } } },
  "color.levels": { low: 0.2, high: 0.8, gamma: 1.5 },
  "color.combine": { z: 0.8, mode: "hsv" },
  "color.separate": { mode: "hsv" },
  "math.calc": { op: "power" },
  "math.remap": { from: [0.2, 0.9], to: [1, 0] },
  "vector.mapping": { vector: UV, rotation: [20, 30, 40], scale: [2, 1, 1] },
  "vector.calc": { op: "cross", b: [0.3, 0.9, 0.2] },
  "vector.measure": { b: [0.5, 0.2, 0.1] },
  "noise.fbm": { scale: 4, warp: 0.5, gain: 0.6 },
  "noise.white": { scale: 8 },
  "texture.gradient": { shape: "conic" },
  "input.time": { speed: 0.25 },
  "texture.wave": { distortion: 1, shape: "rings", axis: "z" },
};

/** [name, material] for every output of every node that gives a number, a vector or a color. */
export function probes() {
  const list = [];
  const add = (name, type, input, socket) => {
    const nodes = {
      uv: { id: "uv", type: "input.coords", in: {} },
      sep: { id: "sep", type: "vector.separate", in: {} },
      vec: { id: "vec", type: "vector.mapping", in: { vector: UV, location: [0.1, 0, 0.3] } },
      color: { id: "color", type: "color.combine", in: { z: 0.6 } },
      kelvin: { id: "kelvin", type: "math.remap", in: { to: [1500, 9000] } },
      len: { id: "len", type: "math.remap", in: { to: [1.7, 5] } },
      x: { id: "x", type, in: { ...input } },
      pos: { id: "pos", type: "vector.calc", in: { op: "abs" } },
      out: { id: "out", type: "output.unlit", in: {} },
    };
    const links = [["uv", "uv", "sep", "vector"], ["sep", "x", "color", "x"], ["sep", "y", "color", "y"], ["sep", "x", "kelvin", "x"], ["sep", "x", "len", "x"], ...(type === "input.time" ? [["x", socket, "pos", "a"], ["pos", "vector", "out", "baseColor"]] : [["x", socket, "out", "baseColor"]])];
    const from = { u: ["sep", "x"], v: ["sep", "y"], vec: ["vec", "vector"], color: ["color", "color"], kelvin: ["kelvin", "value"], len: ["len", "value"] };
    for (const [k, w] of Object.entries(VARY[type] || {})) links.push([...from[w], "x", k]);
    list.push([name, { id: "mat", name, model: "unlit", graph: { nodes, links }, side: "double", blend: "opaque", ...(type === "input.time" ? { time: [1.3, 4] } : {}) }]);
  };
  for (const [type, def] of Object.entries(NODES)) {
    if (["output", "util"].includes(def.group) && type !== "util.switch" && type !== "util.reroute") continue;
    if (def.view || type === "input.object" || type === "texture.image" || type === "input.value") continue;
    for (const [socket, t] of Object.entries(def.outputs)) if (t !== "normal") add(`${type}.${socket}`, type, EXTRA[type] || {}, socket);
  }
  for (const [basis, style] of [["simplex", "ridged"], ["value", "billow"]]) add(`noise.fbm ${basis} ${style}`, "noise.fbm", { basis, style, scale: 5 }, "value");
  for (const metric of ["manhattan", "chebyshev"]) add(`noise.voronoi ${metric}`, "noise.voronoi", { metric }, "distance");
  for (const op of NODES["math.calc"].inputs.op.of) add(`math.calc ${op}`, "math.calc", { op, c: 0.7 }, "value");
  for (const op of NODES["vector.calc"].inputs.op.of) add(`vector.calc ${op}`, "vector.calc", { op, b: [0.3, 0.6, 0.6] }, "vector");
  for (const blend of NODES["color.mix"].inputs.blend.of) add(`color.mix ${blend}`, "color.mix", { blend, b: "#3366cc" }, "color");
  return list;
}

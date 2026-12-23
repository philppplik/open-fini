// Reading material graphs (docs/concepts/world-studio.md §7.1, §7.2). Pure: no DOM, no GPU.
//
// `lower` walks a graph from its output node and runs each node it reaches once per context against an algebra (the CPU
// batches of cpu.js, or the shader builder of world/render/tsl.js). Nodes nothing uses cost nothing. What cannot work
// (an unknown node, a missing image, an impossible link) never throws: the input keeps its constant and a problem says
// what happened, so that a material stays visible.
//
// Public API
//   outputNode(material) → node | null
//   graphLinks(material) → Map "node.socket" → [from, socket] (links with both ends present)
//   outputType(material, id, socket) → socket type (follows reroutes) | null
//   linkable(input) → boolean
//   convertible(from, to) → boolean
//   constant(def, raw) → the value of an unlinked input (colors as linear [r, g, b]), or { bind }
//   lower(O, material, { uniform?, want? }) → { type, values: { [input]: value | null }, linked: Set, problems }
//     uniform(id, name, type, value) → what the algebra uses for an unlinked constant (default: the value itself)
//     want                           input names of the output node to build (default: all)
//     problems                       [{ node, socket?, code, message }] in US English; the app translates by `code`
//   structureKey(material) → string: equal keys compile to the same shader (only constants differ)
//   eachConstant(material, fn(id, name, type, value)) → every constant that `uniform` is asked for, without lowering
//   isMoving(material) → boolean: a Time node with some movement drives the material
//   timeOf(material) → [seconds, length of the timeline] (`time` of an entry that evaluate.js made; else the start)
//   hasKeys(material, id, name) → boolean: the constant of this input is animated
//   objectRandom(id) → 0..1, the “random per object” input of a node
//   imagesOf(material) → texture ids the graph reads
import { hexToLinear } from "../tonemap.js";
import { normalizeGradient } from "../../paint/gradient.js";
import { normalizeMesh } from "../../paint/mesh-gradient.js";
import { nodeType } from "./nodes/index.js";
import { luminance } from "./nodes/common.js";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = Number.isFinite;
const SIZE = { vec2: 2, vec3: 3, vec4: 4, color: 3 };
const HEX = /^#[0-9a-f]{6}$/i;
const nodesOf = (m) => (isObj(m?.graph?.nodes) ? m.graph.nodes : {});

/** The output node of a material graph (the first `output.*` node), or null. */
export function outputNode(material) {
  const nodes = nodesOf(material);
  for (const id of Object.keys(nodes)) if (isObj(nodes[id]) && typeof nodes[id].type === "string" && nodes[id].type.startsWith("output.")) return { ...nodes[id], id };
  return null;
}

export function graphLinks(material) {
  const nodes = nodesOf(material);
  const map = new Map();
  for (const l of Array.isArray(material?.graph?.links) ? material.graph.links : []) if (Array.isArray(l) && isObj(nodes[l[0]]) && isObj(nodes[l[2]])) map.set(`${l[2]}.${l[3]}`, [l[0], l[1]]);
  return map;
}

export function outputType(material, id, socket, links = graphLinks(material)) {
  const nodes = nodesOf(material);
  for (let k = 0; k < 512; k++) {
    const t = nodeType(nodes[id]?.type)?.outputs[socket] ?? null;
    if (t !== "any") return t;
    const from = links.get(`${id}.value`);
    if (!from) return "any";
    [id, socket] = from;
  }
  return null;
}

/** Can this input take a link? */
export const linkable = (d) => !d.static && !d.fixed;

const FAMILY = (t) => (t === "normal" ? "normal" : t === "image" || t === "gradient" || t === "mesh" || t === "enum" || t === "text" ? null : t === "any" ? "any" : "value");
/** Can an output of type `from` feed an input of type `to`? Numbers, vectors and colors convert into each other. */
export function convertible(from, to) {
  const [a, b] = [FAMILY(from), FAMILY(to)];
  return !!a && !!b && (a === b || a === "any" || b === "any");
}

function convert(O, v, from, to) {
  if (from === to || to === "any" || from === "any" || from === "normal") return v;
  const [n, m] = [SIZE[from] || 1, SIZE[to] || 1];
  if (n === m) return v;
  if (m === 1) {
    if (from === "color") return luminance(O, v);
    return O.mul(O.add(...Array.from({ length: n }, (_, k) => O.comp(v, k))), 1 / n);
  }
  if (n === 1) return O.vec(...Array(m).fill(v));
  return O.vec(...Array.from({ length: m }, (_, k) => (k < n ? O.comp(v, k) : k === 3 ? 1 : 0)));
}

const gradients = new WeakMap();
const memo = (raw, make) => {
  if (!gradients.has(raw)) gradients.set(raw, make(raw));
  return gradients.get(raw);
};
const limit = (d, v) => Math.min(d.max ?? Infinity, Math.max(d.min ?? -Infinity, v));

export function constant(d, raw) {
  const def = d.def;
  if (isObj(raw) && typeof raw.bind === "string" && d.bind?.includes(raw.bind)) return { bind: raw.bind };
  switch (d.type) {
    case "float":
      return typeof raw === "number" && finite(raw) ? limit(d, raw) : typeof raw === "boolean" ? +raw : def;
    case "int":
      return typeof raw === "number" && finite(raw) ? limit(d, Math.round(raw)) : def;
    case "bool":
      return typeof raw === "boolean" ? raw : typeof raw === "number" ? raw > 0.5 : def;
    case "enum":
      return d.of.includes(raw) ? raw : def;
    case "text":
      return typeof raw === "string" ? raw : def;
    case "image":
      return typeof raw === "string" ? raw : isObj(raw) && typeof raw.tex === "string" ? raw.tex : null;
    case "gradient":
      return memo(isObj(raw?.gradient) ? raw.gradient : def.gradient, normalizeGradient);
    case "mesh":
      return (isObj(raw?.mesh) && memo(raw.mesh, normalizeMesh)) || memo(def.mesh, normalizeMesh);
    case "color":
      if (typeof raw === "string" && HEX.test(raw)) return hexToLinear(raw);
      if (Array.isArray(raw) && raw.length >= 3 && raw.every(finite)) return raw.slice(0, 3);
      return typeof def === "string" ? hexToLinear(def) : def;
    case "vec2":
    case "vec3":
    case "vec4": {
      const n = SIZE[d.type];
      if (Array.isArray(raw) && raw.length === n && raw.every(finite)) return raw;
      return typeof raw === "number" && finite(raw) ? Array(n).fill(raw) : def;
    }
    default:
      return null;
  }
}
export const timeOf = (material) => (Array.isArray(material?.time) ? material.time : [0, 4]);
export const hasKeys = (material, id, name) => !!material?.anim && !!(material.anim[`${id}.in.${name}`] || material.anim[`${id}.in.${name}.0`] || material.anim[`${id}.in.${name}.1`] || material.anim[`${id}.in.${name}.2`]);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** Is the constant of an input away from its default? */
const changed = (d, raw) => raw !== undefined && !same(constant(d, raw), constant(d, undefined));
/** Older graphs name the texture of an image node `texture`. */
const rawOf = (node, name) => (name === "image" && node.in?.image === undefined ? node.in?.texture : node.in?.[name]);

/** The input a switched-off node passes on: the first one with the type of the output. */
function bypass(def, socket) {
  const t = def.outputs[socket];
  const fits = Object.entries(def.inputs).filter(([, d]) => linkable(d) && convertible(d.type, t));
  return (fits.find(([, d]) => d.type === t) || fits[0])?.[0] ?? null;
}

export const MESSAGES = {
  "no-output": "The material has no output node.",
  "unknown-node": "This version does not know the node type; its links are ignored.",
  "custom-shader": "Custom shaders do not run yet; the links of this node are ignored.",
  "unknown-output": "The node has no such output; the link is ignored.",
  "unknown-input": "The node has no such input; the link is ignored.",
  "type-mismatch": "These sockets do not fit together; the link is ignored.",
  cycle: "The graph has a cycle; the link is ignored.",
};

export function lower(O, material, { uniform = (id, name, type, value) => value, want = null } = {}) {
  const nodes = nodesOf(material);
  const links = graphLinks(material);
  const problems = [];
  const seen = new Set();
  const problem = (node, code, message = MESSAGES[code], socket) => {
    const key = `${node}|${code}|${socket || ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ node, ...(socket ? { socket } : {}), code, message });
  };
  const uniforms = new Map();
  const time = () => {
    if (!uniforms.has(".time")) uniforms.set(".time", uniform("", "time", "vec2", timeOf(material)));
    return uniforms.get(".time");
  };
  const done = new Map();
  const open = new Set();

  const unlinked = (id, name, d, shift) => {
    const v = constant(d, rawOf(nodes[id], name));
    if (d.static || v === null || ["gradient", "mesh", "image"].includes(d.type)) return v;
    if (isObj(v) && v.bind === "uv") return O.vec(O.comp(O.geo("uv", shift), 0), O.comp(O.geo("uv", shift), 1), 0);
    if (isObj(v)) return O.geo(v.bind === "world" ? "positionWorld" : "position", shift);
    const key = `${id}.${name}`;
    if (!uniforms.has(key)) uniforms.set(key, uniform(id, name, d.type, d.type === "bool" ? +v : v));
    return uniforms.get(key);
  };
  /** The value an input's link brings, or undefined without a (working) link. */
  const linkedValue = (id, name, d, shift) => {
    const from = linkable(d) ? links.get(`${id}.${name}`) : null;
    if (!from) return undefined;
    const type = outputType(material, from[0], from[1], links);
    const v = output(from[0], from[1], shift, id, name);
    if (v === undefined || v === null) return undefined;
    if (!convertible(type, d.type)) {
      problem(id, "type-mismatch", undefined, name);
      return undefined;
    }
    return convert(O, v, type, d.type);
  };
  const read = (id, name, d, shift) => linkedValue(id, name, d, shift) ?? unlinked(id, name, d, shift);

  function output(id, socket, shift, toNode, toSocket) {
    const node = nodes[id];
    const def = nodeType(node.type);
    if (!def) {
      problem(id, String(node.type).startsWith("custom.") ? "custom-shader" : "unknown-node");
      return null;
    }
    if (!Object.hasOwn(def.outputs, socket)) {
      problem(toNode, "unknown-output", undefined, toSocket);
      return null;
    }
    const ctx = `${id}|${shift || ""}`;
    if (open.has(ctx)) {
      problem(id, "cycle");
      return null;
    }
    open.add(ctx);
    try {
      if (node.off) {
        const via = bypass(def, socket);
        return via ? convert(O, read(id, via, def.inputs[via], shift), def.inputs[via].type, def.outputs[socket]) : null;
      }
      if (!done.has(ctx)) {
        const input = (name) => {
          if (!def.inputs[name]) throw new Error(`${node.type} has no input ${name}`);
          return def.inputs[name];
        };
        const cache = new Map();
        const i = (name) => {
          if (!cache.has(name)) cache.set(name, read(id, name, input(name), shift));
          return cache.get(name);
        };
        i.linked = (name) => links.has(`${id}.${name}`) && linkedValue(id, name, input(name), shift) !== undefined;
        i.used = (name) => {
          if (!input(name).flag) throw new Error(`${node.type}.${name} needs flag: true`);
          return links.has(`${id}.${name}`) || changed(input(name), node.in?.[name]) || hasKeys(material, id, name);
        };
        i.at = (at, name) => read(id, name, input(name), at || shift);
        i.key = (name) => `${id}.${name}`;
        done.set(ctx, def.run(O, i, { geo: (name) => O.geo(name, shift), time, problem: (code, message) => problem(id, code, message) }));
      }
      const out = done.get(ctx);
      if (typeof out[socket] === "function") out[socket] = out[socket]();
      return out[socket];
    } finally {
      open.delete(ctx);
    }
  }

  const out = outputNode(material);
  const def = nodeType(out?.type);
  if (!def) {
    problem(out?.id ?? null, out ? "unknown-node" : "no-output");
    return { type: null, values: {}, linked: new Set(), problems };
  }
  const values = {};
  const linked = new Set();
  for (const [name, d] of Object.entries(def.inputs)) {
    if (want && !want.includes(name)) continue;
    const v = linkedValue(out.id, name, d, null);
    if (v !== undefined) linked.add(name);
    values[name] = v ?? unlinked(out.id, name, d, null);
  }
  for (const key of links.keys()) if (key.startsWith(`${out.id}.`) && !Object.hasOwn(def.inputs, key.slice(out.id.length + 1))) problem(out.id, "unknown-input", undefined, key.slice(out.id.length + 1));
  return { type: out.type, id: out.id, values, linked, problems };
}

/** Nodes the output depends on, in a stable order. */
function reachable(material, links = graphLinks(material)) {
  const out = outputNode(material);
  if (!out) return [];
  const nodes = nodesOf(material);
  const list = [out.id];
  const seen = new Set(list);
  for (let k = 0; k < list.length; k++) {
    for (const name of Object.keys(nodeType(nodes[list[k]].type)?.inputs || {})) {
      const from = links.get(`${list[k]}.${name}`)?.[0];
      if (from && !seen.has(from)) seen.add(from), list.push(from);
    }
  }
  return list;
}

export function structureKey(material) {
  const links = graphLinks(material);
  const nodes = nodesOf(material);
  return JSON.stringify([
    material?.model || "pbr",
    reachable(material, links).map((id) => {
      const node = nodes[id];
      const def = nodeType(node.type);
      if (!def) return [id, node.type];
      return [id, node.type, node.off ? 1 : 0, ...Object.entries(def.inputs).map(([name, d]) => {
        const from = linkable(d) ? links.get(`${id}.${name}`) : null;
        const raw = rawOf(node, name);
        const v = d.static || d.bind ? constant(d, raw) : null;
        const shape = d.type === "gradient" ? constant(d, raw).spread || "pad" : null;
        return [from || 0, d.static ? v : v?.bind || 0, d.flag && (changed(d, raw) || hasKeys(material, id, name)) ? 1 : 0, shape || 0];
      })];
    }),
  ]);
}

const moving = new WeakMap();
export function isMoving(material) {
  if (!isObj(material)) return false;
  if (moving.has(material)) return moving.get(material);
  let yes = false;
  if (Object.values(nodesOf(material)).some((n) => nodeType(n?.type)?.time)) {
    const links = graphLinks(material);
    for (const id of reachable(material, links)) {
      const node = nodesOf(material)[id];
      const def = nodeType(node.type);
      const on = (k) => links.has(`${id}.${k}`) || hasKeys(material, id, k) || constant(def.inputs[k], node.in?.[k]) > 0;
      if (def?.time && !node.off && on("amount") && on("speed")) yes = true;
    }
  }
  moving.set(material, yes);
  return yes;
}

export function eachConstant(material, fn) {
  const links = graphLinks(material);
  const nodes = nodesOf(material);
  let timed = false;
  for (const id of reachable(material, links)) {
    if (nodeType(nodes[id].type)?.time && !timed) (timed = true), fn("", "time", "vec2", timeOf(material));
    for (const [name, d] of Object.entries(nodeType(nodes[id].type)?.inputs || {})) {
      if (d.static || d.type === "image") continue;
      const v = constant(d, rawOf(nodes[id], name));
      if (v !== null && !v?.bind) fn(id, name, d.type, d.type === "bool" ? +v : v);
    }
  }
}

/** A steady random number per object. */
export function objectRandom(id) {
  let h = 2166136261;
  for (const c of String(id)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 8) / 16777216;
}

export function imagesOf(material) {
  const nodes = nodesOf(material);
  const set = new Set();
  for (const id of reachable(material)) {
    for (const [name, d] of Object.entries(nodeType(nodes[id].type)?.inputs || {})) if (d.type === "image") set.add(constant(d, rawOf(nodes[id], name)));
  }
  set.delete(null);
  return [...set];
}

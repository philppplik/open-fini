// Stable serialization of the World model (docs/concepts/world-studio.md §14.1). Pure.
//
// `canonical(model)` returns an equal model whose keys are in a fixed order: top-level fields as in TOP_FIELDS, every
// id map sorted by id, node, scene and entry fields in the schema's order, every other object's keys sorted
// alphabetically, unknown fields after the known ones. Transform numbers (`xf.p`, `xf.r`, `xf.s`, `xf.q`) keep at most
// six decimals and never a negative zero. JSON.stringify of a canonical model is therefore the same for equal models,
// which keeps `ofini unpack --pretty` diffs small, and serialize → parse → serialize is byte-identical. Arrays keep
// their order (it is meaningful). Binary data (mesh bodies, media bytes: typed arrays) is kept by `canonical` and left
// out by `stringify`: it travels as archive entries.
//
// Public API
//   canonical(model) → model      stringify(model, { pretty? }) → string      parse(text) → model
//   round6(v)                     the transform precision rule
import { NODE_FIELDS, TOP_FIELDS, META_FIELDS, TIMELINE_FIELDS, ENTRY_KINDS } from "./schema.js";

const isPlain = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer);

function ordered(o, first, each = sortDeep) {
  const out = {};
  for (const k of first) if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = each(o[k], k);
  for (const k of Object.keys(o).sort()) if (!first.includes(k)) out[k] = each(o[k], k);
  return out;
}

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (!isPlain(v)) return v;
  return ordered(v, []);
}

const byId = (map, each) => {
  if (!isPlain(map)) return sortDeep(map);
  const out = {};
  for (const k of Object.keys(map).sort()) out[k] = each(map[k]);
  return out;
};

/** Six decimals at most, no negative zero (numbers too large for that precision are kept). */
export function round6(v) {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) >= 1e9) return v;
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

const rounded = (a) => (Array.isArray(a) ? a.map(round6) : sortDeep(a));
const xf = (v) => (isPlain(v) ? ordered(v, ["p", "r", "s", "ro", "q"], (x, k) => (k === "ro" ? x : rounded(x))) : sortDeep(v));
const KF = ["t", "v", "e", "i", "o", "b"];
const kfList = (kf) => (Array.isArray(kf) ? kf.map((x) => (isPlain(x) ? ordered(x, KF) : sortDeep(x))) : sortDeep(kf));
const anim = (a) => (isPlain(a) ? ordered(a, [], (t) => (isPlain(t) ? ordered(t, ["kf"], (v, k) => (k === "kf" ? kfList(v) : sortDeep(v))) : sortDeep(t))) : sortDeep(a));
const MOD = ["id", "type", "on", "view", "render"];

function node(n) {
  if (!isPlain(n)) return sortDeep(n);
  return ordered(n, NODE_FIELDS, (v, k) => {
    if (k === "xf") return xf(v);
    if (k === "anim") return anim(v);
    if (k === "mods" && Array.isArray(v)) return v.map((m) => (isPlain(m) ? ordered(m, MOD) : sortDeep(m)));
    return sortDeep(v);
  });
}

const GRAPH_NODE = ["id", "type", "at", "in"];
function entry(kind) {
  const fields = ENTRY_KINDS[kind].fields;
  return (e) => {
    if (!isPlain(e)) return sortDeep(e);
    return ordered(e, fields, (v, k) => {
      if (k === "anim") return anim(v);
      if (kind === "mesh" && k === "counts" && isPlain(v)) return ordered(v, ["v", "f", "c", "e"]);
      if (kind === "material" && k === "graph" && isPlain(v)) return ordered(v, ["nodes", "links"], (x, gk) => (gk === "nodes" ? byId(x, (g) => (isPlain(g) ? ordered(g, GRAPH_NODE) : sortDeep(g))) : sortDeep(x)));
      if (kind === "render" && k === "post" && Array.isArray(v)) return v.map((x) => (isPlain(x) ? ordered(x, ["id", "type", "on", "p"]) : sortDeep(x)));
      return sortDeep(v);
    });
  };
}
const ENTRY = Object.fromEntries(Object.entries(ENTRY_KINDS).map(([kind, { map }]) => [map, entry(kind)]));

/** An equal model with keys in the canonical order (see the header). */
export function canonical(model) {
  if (!isPlain(model)) return model;
  return ordered(model, TOP_FIELDS, (v, k) => {
    if (k === "nodes") return byId(v, node);
    if (ENTRY[k]) return byId(v, ENTRY[k]);
    if (k === "meta" && isPlain(v)) return ordered(v, META_FIELDS);
    if (k === "timeline" && isPlain(v)) return ordered(v, TIMELINE_FIELDS, (x, tk) => (tk === "markers" && Array.isArray(x) ? x.map((m) => (isPlain(m) ? ordered(m, ["id", "t", "name", "camera"]) : sortDeep(m))) : sortDeep(x)));
    return sortDeep(v);
  });
}

/** Canonical JSON text of a model (binary data left out). */
export function stringify(model, { pretty = false } = {}) {
  return JSON.stringify(canonical(model), (k, v) => (ArrayBuffer.isView(v) || v instanceof ArrayBuffer ? undefined : v), pretty ? 2 : undefined);
}

/** Parses JSON text into a model (no migration or validation: see migrate.js and validate.js). */
export function parse(text) {
  return JSON.parse(text);
}

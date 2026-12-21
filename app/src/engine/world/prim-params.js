// Parameters of the parametric primitives: the one vocabulary for files, the mesh kernel, validation, the Properties
// panel, the assistant and the CLI (docs/file-format.md ▸ World scenes). Pure and small, without imports: schema.js and
// the Doctor read it without loading the kernel; mesh/prims.js generates from it.
//
// PRIM_PARAMS maps a kind to its parameters: { type, def, min?, max?, of? }
//   type  "num" | "int" | "enum" (one of `of`)
//         "num2" / "num3" / "int3"   a list, or one number for every component
// Distances are in meters. `min` and `max` are what the kernel clamps to; a few values are also limited by others
// (a bevel radius by the box, a torus tube by its ring), which only the kernel applies.
//
// Public API
//   PRIM_PARAMS, PRIM_KINDS                     primDefaults(kind) → { kind, …params }
//   primProblem(kind, name, value) → null | { code, message, severity }     one parameter (validate.js)
//   normalizePrim(prim) → { kind, …every parameter, complete and in range }  (mesh/prims.js; null for an unknown kind)

const LEN = 1e6;
const num = (def, min = 1e-6, max = LEN) => ({ type: "num", def, min, max });
const int = (def, min, max) => ({ type: "int", def, min, max });
const list = (type, def, min = 1e-6, max = LEN) => ({ type, def, min, max });
const cap = { type: "enum", def: "ngon", of: ["ngon", "fan", "none"] };

const TABLE = {
  box: { size: list("num3", [1, 1, 1]), segments: list("int3", [1, 1, 1], 1, 256), radius: num(0, 0), radiusSegments: int(4, 1, 64) },
  sphere: { radius: num(0.5), segments: int(32, 3, 1024), rings: int(16, 2, 512) },
  icosphere: { radius: num(0.5), subdivisions: int(2, 0, 7) },
  cylinder: { radius: num(0.5), depth: num(1), vertices: int(32, 3, 1024), segments: int(1, 1, 512), cap },
  cone: { radius1: num(0.5, 0), radius2: num(0, 0), depth: num(1), vertices: int(32, 3, 1024), segments: int(1, 1, 512), cap },
  torus: { major: num(0.5), minor: num(0.15), majorSegments: int(48, 3, 1024), minorSegments: int(12, 3, 512) },
  plane: { size: list("num2", [1, 1]) },
  grid: { size: list("num2", [1, 1]), x: int(10, 1, 4096), y: int(10, 1, 4096) },
  capsule: { radius: num(0.25), length: num(0.5, 0), segments: int(32, 3, 1024), rings: int(8, 1, 256) },
  disc: { radius: num(0.5), vertices: int(32, 3, 4096), fill: { type: "enum", def: "ngon", of: ["ngon", "fan"] } },
  tube: { outer: num(0.5), inner: num(0.35), depth: num(1), vertices: int(32, 3, 1024) },
  pyramid: { size: num(1), height: num(1), sides: int(4, 3, 256) },
  prism: { radius: num(0.5), depth: num(1), sides: int(3, 3, 256) },
  stairs: { steps: int(5, 1, 256), width: num(1), height: num(1), depth: num(1) },
  star: { points: int(5, 2, 256), outer: num(0.5), inner: num(0.25), depth: num(0.2) },
  "rounded-box": { size: list("num3", [1, 1, 1]), radius: num(0.1, 0), segments: int(4, 1, 64) },
  heart: { size: num(1), depth: num(0.3), segments: int(32, 8, 1024), bevel: num(0.03, 0) },
  knot: { p: int(2, 1, 16), q: int(3, 1, 16), radius: num(0.4), tube: num(0.1), segments: int(128, 16, 4096), sides: int(12, 3, 256) },
  mascot: { size: num(1), segments: int(32, 8, 512) },
};

export const PRIM_PARAMS = Object.freeze(Object.fromEntries(Object.entries(TABLE).map(([k, ps]) => [k, Object.freeze(Object.fromEntries(Object.entries(ps).map(([n, p]) => [n, Object.freeze(p)])))])));
export const PRIM_KINDS = Object.freeze(Object.keys(PRIM_PARAMS));

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const copy = (v) => (Array.isArray(v) ? v.slice() : v);
const SIZE = { num2: 2, num3: 3, int3: 3 };

/** A primitive of `kind` with every parameter at its default. Plain, fresh object. */
export function primDefaults(kind = "box") {
  if (!has(PRIM_PARAMS, kind)) throw new Error(`Unknown World primitive “${kind}”.`);
  return { kind, ...Object.fromEntries(Object.entries(PRIM_PARAMS[kind]).map(([n, p]) => [n, copy(p.def)])) };
}

/** What is wrong with one stored parameter, or null. Values out of range are a warning: the kernel clamps them. */
export function primProblem(kind, name, value) {
  const params = PRIM_PARAMS[kind];
  if (!has(params, name)) return { severity: "error", code: "unknown-param", message: `A ${kind} has no parameter “${name}”. Its parameters: ${Object.keys(params).join(", ")}.` };
  const p = params[name];
  if (p.type === "enum") return p.of.includes(value) ? null : { severity: "error", code: "enum", message: `Expected one of: ${p.of.join(", ")}.` };
  const n = SIZE[p.type];
  const values = n && Array.isArray(value) ? value : [value];
  if ((n && Array.isArray(value) && value.length !== n) || !values.every(finite)) return { severity: "error", code: "number", message: n ? `Expected a number or a list of ${n} numbers.` : "Expected a finite number." };
  if (p.type.startsWith("int") && !values.every(Number.isInteger)) return { severity: "error", code: "integer", message: "Expected a whole number." };
  if (values.some((v) => v < p.min || v > p.max)) return { severity: "warning", code: "range", message: `Expected ${p.min} to ${p.max}; the nearest allowed value is used.` };
  return null;
}

/** Every parameter of a primitive, complete and in range; wrong values fall back to their default. */
export function normalizePrim(prim) {
  const params = has(PRIM_PARAMS, prim?.kind) ? PRIM_PARAMS[prim.kind] : null;
  if (!params) return null;
  const out = { kind: prim.kind };
  for (const [name, p] of Object.entries(params)) {
    const v = prim[name];
    if (p.type === "enum") {
      out[name] = p.of.includes(v) ? v : p.def;
      continue;
    }
    const fit = (x, d) => {
      const y = finite(x) ? x : d;
      return Math.max(p.min, Math.min(p.max, p.type.startsWith("int") ? Math.round(y) : y));
    };
    const n = SIZE[p.type];
    out[name] = n ? Array.from({ length: n }, (_, i) => fit(Array.isArray(v) ? v[i] : v, p.def[i])) : fit(v, p.def);
  }
  return out;
}

// Tool calls that nearly work: repairs harmless mistakes, and explains the others so that the next call works. Pure.
//
//   repairInput(input, schema) -> { input, notes: [string] }      "12" for 12, JSON sent as text, wrong upper or lower case
//   explain(name, input, schema, problems) -> string              what is wrong where, what is allowed, a corrected call
//   closestTool(name, names) -> { exact, near: [string] }         "functions.AddShape" is add_shape; "add_shapes" is only near it
//
// Repairs never guess: the meaning has to be the same and the only one possible. They run BEFORE a call is approved, so the
// person always sees, and the policy always judges, what really runs.
import { validateSchema } from "../core/json-schema.js";

const plain = (s) => String(s).toLowerCase().replace(/[\s_-]+/g, "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isRef = (v) => isObject(v) && typeof v.$ref === "string"; // run_plan fills these in later
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const types = (s) => (s?.type === undefined ? [] : [].concat(s.type));
const show = (v, max = 60) => {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Edit distance, cut off at `max`. */
export function distance(a, b, max = 99) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The candidates that look most like `word`, best first; nothing when none is close. */
export function closest(word, candidates, n = 3) {
  const w = plain(word);
  if (!w) return [];
  const limit = Math.max(2, Math.floor(w.length * 0.4));
  return [...new Set(candidates.map(String))].map((c) => {
    const p = plain(c);
    const d = distance(w, p, limit);
    return [c, d <= limit ? d : w.length > 2 && p.length > 2 && (p.includes(w) || w.includes(p)) ? limit + 0.5 : Infinity];
  }).filter((x) => x[1] < Infinity).sort((x, y) => x[1] - y[1]).slice(0, n).map((x) => x[0]);
}

export function closestTool(name, names) {
  const bare = String(name || "").replace(/^(functions?|tools?|openfini|default_api)[.:/]+/i, "");
  const exact = names.filter((n) => plain(n) === plain(bare));
  return { exact: exact.length === 1 ? exact[0] : null, near: closest(bare, names, 5) };
}

// ------------------------------------------------------------------ repair

/** Names other programs use for the same thing. Only used when the tool has the right one and does not know the other. */
const SAME = { width: "w", height: "h", w: "width", h: "height", left: "x", top: "y", file: "path", filename: "path", filepath: "path", file_path: "path" };

function parseText(s, want) {
  const t = s.trim().replace(/^```(?:json)?|```$/g, "").trim();
  if (!/^[[{]/.test(t)) return undefined;
  try {
    const v = JSON.parse(t);
    return (want.includes("array") && Array.isArray(v)) || (want.includes("object") && isObject(v)) ? v : undefined;
  } catch {
    return undefined;
  }
}

function fix(value, schema, path, notes) {
  if (!isObject(schema) || isRef(value)) return value;
  const branches = schema.anyOf || schema.oneOf;
  if (branches && !types(schema).length) {
    if (validateSchema(value, schema).length === 0) return value;
    // the only branch a repair makes valid
    const hits = [];
    for (const b of branches) {
      const n = [];
      const v = fix(value, b, path, n);
      if (n.length && !validateSchema(v, schema).length) hits.push([v, n]);
    }
    if (hits.length !== 1) return value;
    notes.push(...hits[0][1]);
    return hits[0][0];
  }
  const want = types(schema);
  const note = (what) => notes.push(`${path}: ${what}`);
  if (typeof value === "string" && !want.includes("string") && want.length) {
    const t = value.trim();
    if ((want.includes("number") || want.includes("integer")) && /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?(px)?$/i.test(t)) {
      const n = Number(t.replace(/px$/i, ""));
      if (want.includes("number") || Number.isInteger(n)) {
        note(`${show(value)} is text; used the number ${n}`);
        value = n;
      }
    } else if (want.includes("boolean") && /^(true|false)$/i.test(t)) {
      note(`${show(value)} is text; used ${t.toLowerCase()}`);
      value = /^true$/i.test(t);
    } else if (want.includes("array") || want.includes("object")) {
      const v = parseText(value, want);
      if (v !== undefined) {
        note(`JSON was sent as text; used it as ${Array.isArray(v) ? "a list" : "an object"}`);
        value = v;
      }
    }
  } else if (typeof value === "number" && want.length === 1 && want[0] === "string") {
    note(`${value} is a number; used the text "${value}"`);
    value = String(value);
  }
  if (want.length === 1 && want[0] === "array" && value !== null && value !== undefined && !Array.isArray(value) && isObject(schema.items)) {
    const one = fix(value, schema.items, path, []);
    if (types(schema.items).length && !validateSchema(one, schema.items).length) {
      note("a single value; used it as a list with one entry");
      value = [one];
    }
  }
  if (typeof value === "string" && Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    const hit = schema.enum.filter((e) => typeof e === "string" && plain(e) === plain(value));
    if (hit.length === 1) {
      note(`${show(value)} is written "${hit[0]}"`);
      value = hit[0];
    }
  }
  if (Array.isArray(value) && isObject(schema.items)) return value.map((v, i) => fix(v, schema.items, `${path}[${i}]`, notes));
  if (isObject(value) && isObject(schema.properties)) return fixObject(value, schema, path, notes);
  return value;
}

function fixObject(value, schema, path, notes) {
  const props = schema.properties;
  const required = new Set(schema.required || []);
  const out = {};
  const at = (k) => (path ? `${path}.${k}` : k);
  const strange = [];
  for (const [k, v] of Object.entries(value)) {
    if (!own(props, k)) strange.push([k, v]);
    // null for a value that may be left out means "not given"
    else if (v === null && !required.has(k) && types(props[k]).length && validateSchema(null, props[k]).length) notes.push(`${at(k)}: null; left out`);
    else out[k] = fix(v, props[k], at(k), notes);
  }
  for (const [k, v] of strange) {
    const same = Object.keys(props).filter((p) => plain(p) === plain(k));
    let to = same.length === 1 ? same[0] : schema.additionalProperties === false ? SAME[k.toLowerCase()] : null;
    if (!to && k === "id" && own(props, "ids") && typeof v === "string") to = "ids";
    if (to && own(props, to) && !own(out, to) && !own(value, to)) {
      const n = [];
      const fixed = fix(v, props[to], at(to), n);
      if (!validateSchema(fixed, props[to]).length) {
        notes.push(`${at(k)}: this tool calls it ${to}`);
        out[to] = fixed;
        continue;
      }
    }
    out[k] = v;
  }
  return out;
}

/** @returns {{input:any, notes:string[]}} the same input when nothing had to be changed */
export function repairInput(input, schema) {
  if (!isObject(schema) || !validateSchema(input, schema).length) return { input, notes: [] };
  let value = input;
  const notes = [];
  // {"args": {…}} or {"input": {…}} around the arguments
  const keys = isObject(value) ? Object.keys(value) : [];
  if (keys.length === 1 && /^(args|arguments|input|params|parameters)$/.test(keys[0]) && !own(schema.properties || {}, keys[0])) {
    const inner = typeof value[keys[0]] === "string" ? parseText(value[keys[0]], ["object"]) : value[keys[0]];
    if (isObject(inner)) {
      notes.push(`the arguments were wrapped in "${keys[0]}"; send them directly`);
      value = inner;
    }
  }
  value = fix(value, { ...schema, type: "object" }, "", notes);
  return notes.length ? { input: value, notes } : { input, notes: [] };
}

/**
 * Repairs a call inside another call (call_tool, run_plan) before the approval looks at it.
 * @param {{lookup?:(name:string)=>object|null, toolNames?:()=>string[]}} ctx
 */
export function prepareCall(ctx, name, args = {}) {
  const notes = [];
  let t = ctx.lookup?.(name);
  if (!t && ctx.toolNames) {
    const { exact } = closestTool(name, ctx.toolNames());
    if (exact) {
      notes.push(`the tool is called ${exact}`);
      name = exact;
      t = ctx.lookup(exact);
    }
  }
  const r = t ? repairInput(args, t.inputSchema) : { input: args, notes: [] };
  return { name, args: r.input, notes: [...notes, ...r.notes.map((n) => `${name}: ${n}`)] };
}

// ------------------------------------------------------------------ explain

const brief = (s, max = 60) => String(s || "").replace(/[<>]/g, "").split(/[.;(]/)[0].trim().slice(0, max);

function sample(schema, key) {
  if (!isObject(schema)) return `<${key}>`;
  if (schema.enum?.length) return schema.enum[0];
  if ("const" in schema) return schema.const;
  if (schema.default !== undefined) return schema.default;
  const b = schema.anyOf || schema.oneOf;
  if (b && !types(schema).length) return sample({ description: schema.description, ...b[0] }, key);
  switch (types(schema)[0]) {
    case "number":
    case "integer":
      return schema.minimum ?? 0;
    case "boolean":
      return true;
    case "array":
      return [sample(schema.items, key)];
    case "object":
      return Object.fromEntries((schema.required || []).map((k) => [k, sample(schema.properties?.[k], k)]));
    default:
      return `<${brief(schema.description) || key}>`;
  }
}

/** The value as it should have been: what was right stays, the rest becomes the nearest valid value or a placeholder. */
function corrected(value, schema, key) {
  if (!isObject(schema) || isRef(value) || !validateSchema(value, schema).length) return typeof value === "string" && value.length > 120 ? `${value.slice(0, 100)}…` : value;
  const want = types(schema)[0];
  const b = schema.anyOf || schema.oneOf;
  if (b && !want) {
    const kind = Array.isArray(value) ? "array" : isObject(value) ? "object" : typeof value;
    return corrected(value, b.find((x) => types(x).includes(kind)) || b[0], key);
  }
  if (schema.enum) return closest(value, schema.enum, 1)[0] ?? schema.enum[0];
  if (typeof value === "number" && (want === "number" || want === "integer")) {
    const v = Math.min(schema.maximum ?? Infinity, Math.max(schema.minimum ?? -Infinity, value));
    return want === "integer" ? Math.round(v) : v;
  }
  if (Array.isArray(value) && want === "array" && value.length) return value.slice(0, Math.min(3, schema.maxItems ?? 3)).map((v) => corrected(v, schema.items, key));
  if (isObject(value) && isObject(schema.properties)) {
    const out = {};
    const free = Object.keys(schema.properties).filter((k) => !own(value, k));
    for (const [k, v] of Object.entries(value)) {
      if (own(schema.properties, k)) out[k] = corrected(v, schema.properties[k], k);
      else if (schema.additionalProperties === false) {
        const to = closest(k, free, 1)[0];
        if (to && !own(out, to)) out[to] = corrected(v, schema.properties[to], to);
      } else out[k] = v;
    }
    for (const k of schema.required || []) if (!own(out, k)) out[k] = sample(schema.properties[k], k);
    return out;
  }
  return sample(schema, key);
}

/** Near misses, one line each: names and values that look like a valid one. */
function hints(value, schema, path, out) {
  if (!isObject(schema) || out.length > 6) return;
  if (typeof value === "string" && schema.enum && !schema.enum.includes(value)) {
    const near = closest(value, schema.enum, 1)[0];
    if (near) out.push(`${path}: did you mean "${near}"?`);
  }
  if (Array.isArray(value)) value.forEach((v, i) => hints(v, schema.items, `${path}[${i}]`, out));
  const props = isObject(value) ? schema.properties : null;
  if (!props) return;
  for (const [k, v] of Object.entries(value)) {
    if (own(props, k)) hints(v, props[k], `${path}.${k}`, out);
    else if (schema.additionalProperties === false) {
      const near = closest(k, Object.keys(props), 1)[0];
      out.push(`${path}.${k}: ${near ? `did you mean ${near}?` : "leave it out."}`);
    }
  }
  if (Object.keys(value).some((k) => !own(props, k))) out.push(`Fields of ${path}: ${Object.keys(props).join(", ").slice(0, 400)}.`);
}

/**
 * @param {string} name @param {any} input @param {object} schema
 * @param {string[]} [problems] from validateSchema @param {string} [path] name of the arguments in the text
 */
export function explain(name, input, schema, problems = validateSchema(input, schema, "input"), path = "input") {
  const near = [];
  hints(input, schema, path, near);
  const missing = (schema.required || []).filter((k) => !isObject(input) || input[k] === undefined).map((k) => `${k}: ${brief(schema.properties?.[k]?.description, 100) || types(schema.properties?.[k]).join(" or ")}`);
  return [
    `Invalid input for "${name}": ${problems.slice(0, 8).join("; ")}.`,
    missing.length ? `Missing: ${missing.join("; ")}.` : "",
    ...near.slice(0, 6),
    `Corrected call (replace what stands in <…>): ${name} ${show(corrected(input, { ...schema, type: "object" }, name), 900)}`,
  ].filter(Boolean).join("\n");
}

// Tool calls that nearly work: repairs harmless mistakes, and explains the others so that the next call works. Pure.
//
//   repairCall(tool, input) -> { input, notes: [string] }         all of it for one tool; throws when the call belongs to another tool
//   repairInput(input, schema, { strict }) -> { input, notes }    "12" for 12, JSON sent as text, wrong upper or lower case, extra fields
//   explain(name, input, schema, problems) -> string              what is wrong where, what is allowed, a corrected call
//   callErrors() -> { text(…), ok(name) }                         explain(), and one example call when the same mistake comes again
//   closestTool(name, names) -> { exact, near: [string] }         "functions.AddShape" is add_shape; "add_shapes" is only near it
//
// Repairs never guess: the meaning has to be the same and the only one possible. They run BEFORE a call is approved, so the
// person always sees, and the policy always judges, what really runs. Tools that delete, send, publish or run something are
// `strict`: a field they do not know is an error there, because it may be the one that mattered.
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
const SAME = { width: "w", height: "h", w: "width", h: "height", left: "x", top: "y", file: "path", filename: "path", filepath: "path", name: "title", title: "name", cornerradius: "radius", borderradius: "radius", strokecolor: "stroke", fillcolor: "fill" };
/** Other words for a value; used when the tool knows the right one and not the other. */
const WORDS = { circle: "ellipse", oval: "ellipse", rectangle: "rect", square: "rect", centre: "center", sunrise: "golden-hour", dawn: "golden-hour", dusk: "sunset", cloudy: "overcast" };

const STRICT = /(^|_)(delete|remove|discard|reset|send|publish|push|share|post|install|commit|checkout|restore|run|command|computer|http|evaluate|clipboard)(_|$)/;
/** Tools where nothing may be left out or completed silently. */
export const isStrict = (tool) => !!tool?.alwaysAsk || STRICT.test(tool?.name || "");

/** Text that is complete JSON except for the brackets at its very end, or for commas before a bracket. */
function almostJson(t) {
  const open = [];
  let text = false;
  let out = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (text) {
      if (c === "\\") out += c + (t[++i] ?? "");
      else {
        if (c === '"') text = false;
        out += c;
      }
      continue;
    }
    if (c === '"') text = true;
    else if (c === "[" || c === "{") open.push(c === "[" ? "]" : "}");
    else if (c === "]" || c === "}") {
      if (open.pop() !== c) return null;
      out = out.replace(/,\s*$/, "");
    }
    out += c;
  }
  // only after a finished value: a cut text or number would silently become another one
  if (text || (open.length && !/["\]}]\s*$/.test(out))) return null;
  return out + open.reverse().join("");
}

function parseText(s, want, strict) {
  const t = s.trim().replace(/^```(?:json)?|```$/g, "").trim();
  if (!/^[[{]/.test(t)) return undefined;
  let v;
  try {
    v = JSON.parse(t);
  } catch {
    const more = strict ? null : almostJson(t);
    if (!more) return undefined;
    try {
      v = JSON.parse(more);
    } catch {
      return undefined;
    }
  }
  return (want.includes("array") && Array.isArray(v)) || (want.includes("object") && isObject(v)) ? v : undefined;
}

function fix(value, schema, path, notes, strict = false) {
  if (!isObject(schema) || isRef(value)) return value;
  const branches = schema.anyOf || schema.oneOf;
  if (branches && !types(schema).length) {
    if (validateSchema(value, schema).length === 0) return value;
    // the only branch a repair makes valid
    const hits = [];
    for (const b of branches) {
      const n = [];
      const v = fix(value, b, path, n, strict);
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
      const v = parseText(value, want, strict);
      if (v !== undefined) {
        note(`JSON was sent as text; used it as ${Array.isArray(v) ? "a list" : "an object"}`);
        value = v;
      }
    }
  } else if (typeof value === "number" && want.length === 1 && want[0] === "string") {
    note(`${value} is a number; used the text "${value}"`);
    value = String(value);
  }
  if (want.length === 1 && want[0] === "array" && value !== null && value !== undefined && !Array.isArray(value) && isObject(schema.items) && !/^\s*[[{]/.test(value)) {
    // "#ff0000, #00ff00": colors never contain a comma
    if (typeof value === "string" && /^\s*#[\da-f]{3,8}(\s*,\s*#[\da-f]{3,8})+\s*$/i.test(value) && types(schema.items).includes("string")) {
      note("a text with commas; used it as a list");
      return value.split(",").map((v) => v.trim());
    }
    const one = fix(value, schema.items, path, [], strict);
    if (types(schema.items).length && !validateSchema(one, schema.items).length) {
      note("a single value; used it as a list with one entry");
      value = [one];
    }
  }
  if (typeof value === "string" && Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    const hit = schema.enum.filter((e) => typeof e === "string" && plain(e) === plain(value));
    if (!hit.length && !strict && schema.enum.includes(WORDS[plain(value)])) hit.push(WORDS[plain(value)]);
    if (hit.length === 1) {
      note(`${show(value)} is written "${hit[0]}"`);
      value = hit[0];
    }
  }
  if (Array.isArray(value) && isObject(schema.items)) return value.map((v, i) => fix(v, schema.items, `${path}[${i}]`, notes, strict));
  if (isObject(value) && isObject(schema.properties)) return fixObject(value, schema, path, notes, strict);
  return value;
}

function fixObject(value, schema, path, notes, strict) {
  const props = schema.properties;
  const required = new Set(schema.required || []);
  const out = {};
  const at = (k) => (path ? `${path}.${k}` : k);
  const strange = [];
  for (const [k, v] of Object.entries(value)) {
    if (!own(props, k)) strange.push([k, v]);
    // null for a value that may be left out means "not given"
    else if (v === null && !required.has(k) && types(props[k]).length && validateSchema(null, props[k]).length) notes.push(`${at(k)}: null; left out`);
    else out[k] = fix(v, props[k], at(k), notes, strict);
  }
  for (const [k, v] of strange) {
    const same = Object.keys(props).filter((p) => plain(p) === plain(k));
    let to = same.length === 1 ? same[0] : schema.additionalProperties === false && !(strict && /^(name|title)$/i.test(k)) ? SAME[plain(k)] : null;
    if (!to && k === "id" && own(props, "ids") && typeof v === "string") to = "ids";
    if (to && own(props, to) && !own(out, to) && !own(value, to)) {
      const n = [];
      const fixed = fix(v, props[to], at(to), n, strict);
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

/** Fields that say where something happens: without one the call would run on another document. */
const AIM = /^(doc|document|file|project|page)(id|name|title|index|number)?$|^(version|rev|revision)$/;
/** Fields that say whether, how far or on what a call works (a trial, a question first, a limit, an exception): never left out, for any tool. */
const MEANING = new Set("dry dryrun trial preview simulate simulation test noop validate check confirm confirmed confirmation ask approve approved approval undo revert force overwrite replace append recursive all enabled disabled only limit max maximum min minimum top first last count exclude excluding except without skip ignore keep preserve filter where when if unless until range from to scope selection selected".split(" "));
const changesMeaning = (k) => MEANING.has(plain(k)) || k.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[\s_-]+/).some((w) => MEANING.has(w));

/** A name that could be a slip of one of these: worth asking instead of leaving out.
 *  A plain label never changes what a call does. */
const similar = (k, free) => k.length > 3 && !/^(name|title|label|description)$/i.test(k) && free.some((p) => p.length > 3 && (plain(p).includes(plain(k)) || plain(k).includes(plain(p)) || distance(plain(p), plain(k), 2) <= (k.length > 5 ? 2 : 1)));

/**
 * Leaves out fields the tool does not have, at any depth. Not one that looks like a free field (a slip), and not a second
 * value for a field that is there ("w" and "width").
 */
function dropStrange(value, schema, path, notes, aim = false) {
  if (isRef(value) || !isObject(schema)) return value;
  if (Array.isArray(value)) return isObject(schema.items) ? value.map((v, i) => dropStrange(v, schema.items, `${path}[${i}]`, notes, aim)) : value;
  if (!isObject(value) || !isObject(schema.properties)) return value;
  const props = schema.properties;
  const free = Object.keys(props).filter((p) => !own(value, p));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const twin = SAME[plain(k)];
    if (own(props, k)) out[k] = dropStrange(v, props[k], path ? `${path}.${k}` : k, notes, aim);
    else if (schema.additionalProperties !== false || changesMeaning(k) || (aim && AIM.test(plain(k))) || similar(k, free) || (twin && own(value, twin))) out[k] = v;
    else notes.push(`${path ? `${path}.` : ""}${k}: there is no such field here; left out. Fields: ${Object.keys(props).join(", ").slice(0, 200) || "none"}`);
  }
  return out;
}

/**
 * `aim`: the caller chooses among several documents (MCP), so an unknown field that names one is an error, not left out.
 * @returns {{input:any, notes:string[]}} the same input when nothing had to be changed
 */
export function repairInput(input, schema, { strict = false, aim = false } = {}) {
  if (!isObject(schema) || !validateSchema(input, schema).length) return { input, notes: [] };
  let value = input;
  const notes = [];
  // {"args": {…}} or {"input": {…}} around the arguments
  const keys = isObject(value) ? Object.keys(value) : [];
  if (keys.length === 1 && /^(args|arguments|input|params|parameters)$/.test(keys[0]) && !own(schema.properties || {}, keys[0])) {
    const inner = typeof value[keys[0]] === "string" ? parseText(value[keys[0]], ["object"], strict) : value[keys[0]];
    if (isObject(inner)) {
      notes.push(`the arguments were wrapped in "${keys[0]}"; send them directly`);
      value = inner;
    }
  }
  value = fix(value, { ...schema, type: "object" }, "", notes, strict);
  if (!strict && validateSchema(value, schema).length) {
    const left = [];
    const rest = dropStrange(value, schema, "", left, aim);
    // only when that is all that was wrong: otherwise the model sends the call again anyway and should see every problem
    if (left.length && !validateSchema(rest, schema).length) {
      value = rest;
      notes.push(...left);
    }
  }
  return notes.length ? { input: value, notes } : { input, notes: [] };
}

/**
 * A call as the tool wants it. A tool can have `accept(input) -> { input, notes }` for habits of models that a schema cannot
 * tell; it throws when the call was meant for another tool.
 */
export function repairCall(tool, input, { aim = false } = {}) {
  const own = isObject(input) ? tool.accept?.(input) : null;
  const r = repairInput(own?.input ?? input, tool.inputSchema, { strict: isStrict(tool), aim });
  return { input: r.input, notes: [...(own?.notes || []), ...r.notes] };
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
  const r = t ? repairCall(t, args) : { input: args, notes: [] };
  return { name, args: r.input, notes: [...notes, ...r.notes.map((n) => `${name}: ${n}`)] };
}

// ------------------------------------------------------------------ explain

const brief = (s, max = 60) => String(s || "").replace(/[<>]/g, "").split(/[;(]|\.(?:\s|$)|, e\.g/)[0].trim().slice(0, max);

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
      return Array.from({ length: Math.max(1, schema.minItems || 0) }, () => sample(schema.items, key));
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

/**
 * explain() for a whole conversation. A model that makes the same mistake a third time did not understand the text, so it
 * gets one call to copy instead. `ok(name)` forgets the mistakes of a tool after a call that fits.
 */
export function callErrors(limit = 3) {
  const seen = new Map(); // tool -> { key, n }
  return {
    ok: (name) => void seen.delete(name),
    /** @param {{ problems?: string[], path?: string, more?: string, call?: (input:any) => string }} [opts] `call` writes a call as the model has to send it */
    text(name, input, schema, { problems = validateSchema(input, schema, "input"), path = "input", more = "", call = (v) => `${name} ${show(v, 900)}` } = {}) {
      const key = problems.map((p) => p.split(/[\s:]/)[0]).sort().join();
      const last = seen.get(name);
      const n = last?.key === key ? last.n + 1 : 1;
      seen.set(name, { key, n });
      const right = corrected(input, { ...schema, type: "object" }, name);
      if (n >= limit) return `The same mistake for the ${n}${n === 3 ? "rd" : "th"} time: ${problems[0]}. Send exactly this call, with your own values:\n${call(right)}`;
      return [explain(name, input, schema, problems, path).replace(/\nCorrected call [^\n]*$/, ""), more, `Corrected call (replace what stands in <…>): ${call(right)}`].filter(Boolean).join("\n");
    },
  };
}

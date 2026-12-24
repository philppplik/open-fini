// JSON for people: find mistakes and repair them, look into it, and turn it into tables, types and back.
import { tr } from "../../_shared/text.js";
import { readTable, writeTable } from "../../_shared/table.js";
import {} from "../../_shared/tools.js";

const place = (text, at) => {
  const before = text.slice(0, at);
  return { line: before.split("\n").length, column: at - before.lastIndexOf("\n") };
};

/**
 * Reads JSON as people and programs write it: comments, commas at the end, single quotes, names without quotes, Python's True
 * and None. → { value, repairs: [{ line, column, text }] }. Throws an error with line and column for everything else.
 */
export function read(text) {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const repairs = [];
  const seen = new Set();
  const repaired = (at, what) => {
    if (seen.has(at + what)) return;
    seen.add(at + what);
    repairs.push({ ...place(text, at), text: what });
  };
  const fail = (what, at = i) => {
    const p = place(text, Math.min(at, text.length));
    throw Object.assign(new Error(tr("Line {line}, character {column}: {what}", { ...p, what })), p);
  };
  const space = () => {
    for (;;) {
      const m = /^\s+/.exec(text.slice(i, i + 200));
      if (m) i += m[0].length;
      else if (text.startsWith("//", i) || text[i] === "#") {
        repaired(i, tr("comment removed"));
        while (i < text.length && text[i] !== "\n") i++;
      } else if (text.startsWith("/*", i)) {
        repaired(i, tr("comment removed"));
        const end = text.indexOf("*/", i + 2);
        if (end < 0) fail(tr("this comment does not end"));
        i = end + 2;
      } else return;
    }
  };
  const string = () => {
    const start = i;
    const q = text[i++];
    const close = q === "“" ? "”" : q;
    if (q !== '"') repaired(start, tr("quotes changed to \""));
    let out = "";
    while (text[i] !== close) {
      if (i >= text.length) fail(tr("this text has no closing quote"), start);
      if (text[i] === "\n") fail(tr("this text has no closing quote"), start);
      if (text[i] !== "\\") {
        out += text[i++];
        continue;
      }
      const c = text[i + 1];
      if (c === "u") {
        const hex = text.slice(i + 2, i + 6);
        if (!/^[0-9a-f]{4}$/i.test(hex)) fail(tr("\\u needs four digits or letters from a to f"));
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
        continue;
      }
      const known = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", "/": "/", "\\": "\\", '"': '"' }[c];
      if (known === undefined) repaired(i, tr("backslash corrected"));
      out += known ?? (c === "'" ? "'" : `\\${c ?? ""}`);
      i += 2;
    }
    i++;
    return out;
  };
  const value = (depth) => {
    if (depth > 500) fail(tr("this is nested too deep"));
    space();
    const c = text[i];
    if (c === undefined) fail(tr("a value is missing at the end"));
    if (c === "{" || c === "[") {
      const list = c === "[";
      const out = list ? [] : {};
      const start = i++;
      const end = list ? "]" : "}";
      for (;;) {
        space();
        if (i >= text.length) fail(list ? tr("this [ has no matching ]") : tr("this { has no matching }"), start);
        if (text[i] === end) return i++, out;
        if (list) out.push(value(depth + 1));
        else {
          let key;
          const at = i;
          if (/["'“]/.test(text[i])) key = string();
          else {
            key = /^[\p{L}_$][\p{L}\p{N}_$-]*|^\d+/u.exec(text.slice(i, i + 200))?.[0];
            if (!key) fail(tr("a name in quotes belongs here"));
            i += key.length;
            repaired(at, tr("quotes added to the name"));
          }
          space();
          if (text[i] !== ":") fail(tr("a colon is missing after the name “{name}”", { name: key }));
          i++;
          if (Object.hasOwn(out, key)) repaired(at, tr("the name “{name}” is there twice, the last one counts", { name: key }));
          Object.defineProperty(out, key, { value: value(depth + 1), enumerable: true, configurable: true, writable: true });
        }
        const after = i;
        space();
        if (text[i] === ",") {
          const comma = i++;
          space();
          if (text[i] === end) repaired(comma, tr("comma at the end removed"));
          else if (text[i] === ",") fail(tr("a value is missing between two commas"));
        } else if (text[i] !== end) {
          if (i >= text.length) fail(list ? tr("this [ has no matching ]") : tr("this { has no matching }"), start);
          if (!/[\s"'“{[\w]/.test(text[i]) || text[i] === "}" || text[i] === "]") fail(tr("“{char}” does not belong here", { char: text[i] }));
          repaired(after, tr("missing comma added"));
        }
      }
    }
    if (/["'“]/.test(c)) return string();
    const word = /^[^\s,\]}:"']+/.exec(text.slice(i, i + 400))?.[0] ?? c;
    const at = i;
    if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(word)) {
      i += word.length;
      if (/^-?\d+$/.test(word) && !Number.isSafeInteger(Number(word))) repaired(at, tr("{word} is too long for a number and loses digits; put it in quotes", { word }));
      return Number(word);
    }
    const same = { true: true, false: false, null: null, True: true, False: false, None: null, TRUE: true, FALSE: false, undefined: null, NaN: null };
    if (Object.hasOwn(same, word)) {
      i += word.length;
      if (!["true", "false", "null"].includes(word)) repaired(at, tr("“{word}” changed to {value}", { word, value: String(same[word]) }));
      return same[word];
    }
    if (/^\+?\d*\.?\d+\.?$|^\+?\d+\.$/.test(word) && !/^0\d/.test(word)) return (i += word.length), repaired(at, tr("number corrected")), Number(word);
    return fail(tr("“{word}” is not a value. Texts need quotes.", { word: word.slice(0, 30) }));
  };
  if (!text.trim()) throw new Error(tr("Paste something first."));
  const v = value(0);
  space();
  if (i < text.length) fail(tr("something follows after the end"));
  return { value: v, repairs };
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
export const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : isObject(v) ? Object.fromEntries(Object.keys(v).sort((a, b) => a.localeCompare(b)).map((k) => [k, sorted(v[k])])) : v);

/** Values at a path such as items[0].name, items[*].price or $.items[-1]; ".." finds a name anywhere. */
export function pick(value, path) {
  let found = [value];
  let many = false;
  let rest = path.trim().replace(/^\$/, "");
  while (rest) {
    const m = /^(?:\.\.([\p{L}_$][\p{L}\p{N}_$-]*)|\.?\[\s*(?:(-?\d+)|(\*)|"([^"]*)"|'([^']*)')\s*\]|\.?(\*)|\.?([\p{L}_$][\p{L}\p{N}_$-]*|\d+))/u.exec(rest);
    if (!m) throw new Error(tr("This path is not clear from here: {rest}", { rest }));
    rest = rest.slice(m[0].length);
    const name = m[4] ?? m[5] ?? m[7];
    if (m[1]) {
      many = true;
      const out = [];
      const walk = (v) => {
        if (v === null || typeof v !== "object") return;
        for (const [k, x] of Object.entries(v)) {
          if (!Array.isArray(v) && k === m[1]) out.push(x);
          walk(x);
        }
      };
      found.forEach(walk);
      found = out;
    } else if (m[2]) found = found.flatMap((v) => (Array.isArray(v) && v.at(Number(m[2])) !== undefined ? [v.at(Number(m[2]))] : []));
    else if (m[3] || m[6]) (many = true), (found = found.flatMap((v) => (v !== null && typeof v === "object" ? Object.values(v) : [])));
    else found = found.flatMap((v) => (v !== null && typeof v === "object" && Object.hasOwn(v, name) ? [v[name]] : []));
  }
  return many ? found : found[0];
}

/** Flat columns of a record: { "address.city": … }; lists of simple values become one cell. */
function flat(v, prefix = "", out = {}) {
  if (!isObject(v)) return (out[prefix || "value"] = Array.isArray(v) ? (v.every((x) => x === null || typeof x !== "object") ? v.join("; ") : JSON.stringify(v)) : v), out;
  for (const [k, x] of Object.entries(v)) flat(x, prefix ? `${prefix}.${k}` : k, out);
  return out;
}
/** The list in a value: the value itself, or the first list inside an object such as { "items": [...] }. */
export function toTable(value) {
  const list = Array.isArray(value) ? value : isObject(value) ? Object.values(value).find((v) => Array.isArray(v) && v.some(isObject)) ?? [value] : [value];
  const records = list.map((v) => flat(v));
  const head = [...new Set(records.flatMap((r) => Object.keys(r)))];
  return [head, ...records.map((r) => head.map((h) => r[h] ?? ""))];
}

/** Table text → records. Numbers and true/false become values; 007 and long numbers stay text. */
export function fromTable(text) {
  const [head, ...rows] = readTable(text);
  if (!head) throw new Error(tr("Paste something first."));
  const cell = (s) => (s === "" ? null : /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(s) ? Number(s) : s === "true" ? true : s === "false" ? false : s);
  const names = [];
  for (const [i, h] of head.entries()) {
    const base = h.trim() || `column${i + 1}`;
    let name = base;
    for (let n = 2; names.includes(name); n++) name = `${base}_${n}`;
    names.push(name);
  }
  return rows.map((r) => {
    const out = {};
    names.forEach((n, i) => {
      const path = n.split(".");
      if (path.length < 2 || path.some((p) => !p || p === "__proto__")) return void Object.defineProperty(out, n, { value: cell(r[i] ?? ""), enumerable: true, configurable: true, writable: true });
      let at = out;
      for (const p of path.slice(0, -1)) at = isObject(at[p]) && Object.hasOwn(at, p) ? at[p] : (at[p] = {});
      at[path.at(-1)] = cell(r[i] ?? "");
    });
    return out;
  });
}

/** One description of all values of a place: { kinds:Set, fields:Map(name → {shape, count}), items, count }. */
function shape(values) {
  const s = { kinds: new Set(), fields: new Map(), objects: 0, items: null };
  const lists = [];
  for (const v of values) {
    const k = v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
    s.kinds.add(k);
    if (k === "array") lists.push(...v);
    if (k === "object") {
      s.objects++;
      for (const [n, x] of Object.entries(v)) (s.fields.get(n) ?? s.fields.set(n, []).get(n)).push(x);
    }
  }
  if (s.kinds.has("array")) s.items = shape(lists);
  for (const [n, list] of s.fields) s.fields.set(n, { shape: shape(list), always: list.length === s.objects });
  return s;
}

export function toTypes(value, root = "Root") {
  const done = [];
  const names = new Set();
  const nameOf = (n) => {
    const base = n.replace(/[^\p{L}\p{N}]+(.)?/gu, (_, c) => (c || "").toUpperCase()).replace(/^\p{Ll}/u, (c) => c.toUpperCase()).replace(/^(?=\d|$)/, "Type");
    let name = base;
    for (let i = 2; names.has(name); i++) name = `${base}${i}`;
    names.add(name);
    return name;
  };
  const type = (s, n) => {
    const parts = [...s.kinds].map((k) => {
      if (k === "array") {
        const inner = s.items.kinds.size ? type(s.items, n.replace(/ies$/, "y").replace(/([^s])s$/, "$1")) : "unknown";
        return / \| /.test(inner) ? `(${inner})[]` : `${inner}[]`;
      }
      if (k !== "object") return k;
      const name = nameOf(n);
      const at = done.push("") - 1;
      done[at] = `export interface ${name} {\n${[...s.fields].map(([f, x]) => `  ${/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(f) ? f : JSON.stringify(f)}${x.always ? "" : "?"}: ${type(x.shape, f)};`).join("\n")}\n}`;
      return name;
    });
    return parts.sort((a, b) => (a === "null") - (b === "null")).join(" | ") || "unknown";
  };
  const top = type(shape([value]), root);
  if (top !== root) done.unshift(`export type ${names.has(root) ? `${root}List` : root} = ${top};`);
  return done.join("\n\n");
}

export function toSchema(value) {
  const make = (s) => {
    const types = [...s.kinds];
    if (!types.length) return {};
    const out = { type: types.length === 1 ? types[0] : types };
    if (s.kinds.has("object")) Object.assign(out, { properties: Object.fromEntries([...s.fields].map(([n, x]) => [n, make(x.shape)])), required: [...s.fields].filter(([, x]) => x.always).map(([n]) => n) });
    if (s.items) out.items = make(s.items);
    return out;
  };
  return { $schema: "https://json-schema.org/draft/2020-12/schema", ...make(shape([value])) };
}

function yaml(v, depth = 0) {
  const pad = "  ".repeat(depth);
  const word = (s) => (/^[\p{L}_][\p{L}\p{N}_ ./-]*$/u.test(s) && !/^(true|false|null|yes|no|on|off|y|n)$|\s$/i.test(s) ? s : JSON.stringify(s));
  if (v === null || typeof v !== "object") return typeof v === "string" ? word(v) : String(v);
  const rows = Array.isArray(v) ? v.map((x) => ["-", x]) : Object.entries(v).map(([k, x]) => [`${word(k)}:`, x]);
  if (!rows.length) return Array.isArray(v) ? "[]" : "{}";
  return rows.map(([k, x]) => {
    const inner = yaml(x, depth + 1);
    if (x === null || typeof x !== "object" || !Object.keys(x).length) return `${pad}${k} ${inner}`;
    return k === "-" ? `${pad}- ${inner.trimStart()}` : `${pad}${k}\n${inner}`;
  }).join("\n");
}

const spaces = (v) => (v.indent === "tab" ? "\t" : Number(v.indent));
export function run(v) {
  if (v.to === "fromcsv") {
    const list = fromTable(v.text);
    return { text: JSON.stringify(list, null, spaces(v)), name: "data.json", notes: [{ kind: "ok", text: tr("{n, plural, one {# row} other {# rows}}", { n: list.length }) }] };
  }
  const { value: all, repairs } = read(v.text);
  const notes = repairs.length ? [{ kind: "warning", text: tr("{n, plural, one {# place} other {# places}} changed: {list}", { n: repairs.length, list: repairs.slice(0, 6).map((r) => tr("line {line}: {what}", { line: r.line, what: r.text })).join(", ") + (repairs.length > 6 ? " …" : "") }) }] : [{ kind: "ok", text: tr("The JSON is correct.") }];
  let value = v.path.trim() ? pick(all, v.path) : all;
  if (value === undefined || (v.path.trim() && Array.isArray(value) && !value.length)) return { text: "", notes: [...notes, { kind: "warning", text: tr("There is nothing at this path.") }], data: null };
  if (v.sort) value = sorted(value);
  if (v.to === "csv") {
    const rows = toTable(value);
    return { text: writeTable(rows, v.delimiter === "tab" ? "\t" : v.delimiter), name: "data.csv", notes: [...notes, { kind: "ok", text: tr("{n, plural, one {# row} other {# rows}}", { n: rows.length - 1 }) }] };
  }
  const out = { format: () => JSON.stringify(value, null, spaces(v)), small: () => JSON.stringify(value), types: () => toTypes(value), schema: () => JSON.stringify(toSchema(value), null, spaces(v)), yaml: () => yaml(value) }[v.to]();
  return { text: out, name: { types: "types.ts", yaml: "data.yaml", schema: "schema.json" }[v.to] || "data.json", notes };
}

const EXAMPLE = `{
  // Paste your own data here
  items: [
    { "name": "Tea", "price": 3.5, "tags": ["hot"] },
    { 'name': 'Juice', "price": 4, "organic": true, },
  ]
}`;
export const CONTROLS = [
  { name: "text", label: "Your data", type: "textarea", code: true, rows: 7, default: EXAMPLE, about: "JSON, or for fromcsv a table as CSV" },
  { name: "to", label: "Turn it into", type: "select", default: "format", options: [{ value: "format", label: "Tidy JSON" }, { value: "small", label: "JSON without spaces" }, { value: "csv", label: "Table (CSV)" }, { value: "yaml", label: "YAML" }, { value: "types", label: "TypeScript types" }, { value: "schema", label: "JSON Schema" }, { value: "fromcsv", label: "JSON from a table (CSV)" }] },
  { name: "path", label: "Only this part", type: "text", code: true, default: "", when: (v) => v.to !== "fromcsv", hint: "For example items[0].name, items[*].price or ..price", about: "Path of the part to use" },
  { name: "delimiter", label: "Between the columns", type: "segmented", default: ",", options: [{ value: ",", label: "Comma" }, { value: ";", label: "Semicolon" }, { value: "tab", label: "Tab" }], when: (v) => v.to === "csv" },
  { name: "sort", label: "Sort the names", type: "switch", default: false, more: true, when: (v) => v.to !== "fromcsv" },
  { name: "indent", label: "Indentation", type: "segmented", default: "2", options: [{ value: "2", label: "2" }, { value: "4", label: "4" }, { value: "tab", label: "Tab" }], more: true },
];
export const TOOLS = { run: { description: "Checks and repairs JSON (comments, trailing commas, quotes, Python values) with line numbers, formats it, picks a part by path, and converts it to CSV, YAML, TypeScript types or a JSON Schema, and CSV to JSON.", controls: CONTROLS, run } };

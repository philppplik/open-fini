// defineCapability: one function of the app, described once. The command, palette entry, assistant tool, MCP tool, CLI
// command and reference entry are derived from this definition (adapters/). See docs/adr/0039-capability-registry.md.
//
//   id        "studio.noun.verb"
//   label     English command label (= i18n key); summary: one sentence for models, the palette and the docs
//   keywords  other words people use for it ("parent page"), also from other programs
//   input     object schema (the subset in SCHEMA_KEYS); defaults live here, not in run()
//   output    object schema of the result, without the common fields { ok, summary, rev, warnings, dryRun }
//   access    read | write | destructive | external | exec
//   undo      "step": run() is one undo step (the runtime wraps it) · "none" (with undoReason) · "external"
//   dryRun    default: true for undo "step"
//   headless  default true; false needs headlessReason
//   surfaces  { command?, tool?, mcp?, cli?, aliases? } (cli: false, or a shorter name than "noun-verb")
//   examples  [{ says, input }], at least one; they run as tests
//   prepare   optional, (ctx, input) => Promise: what has to happen before the undo step, such as loading code or working out
//             a plan. It must not change the document; when the document changes meanwhile, it runs again
//   run       (ctx, input, prepared) => result; result.summary is one sentence about what happened, result.images
//             ([{ mime, data: base64 }]) become pictures for the model
import { validateSchema } from "../core/json-schema.js";

/** Access classes, from harmless to dangerous. The order matters: a class may be tightened, never loosened. */
export const ACCESS = Object.freeze(["read", "write", "destructive", "external", "exec"]);
export const UNDO = Object.freeze(["step", "none", "external"]);
export const VERBS = Object.freeze(["list", "get", "create", "update", "delete", "duplicate", "apply", "remove", "move", "convert", "check", "fix", "export", "import", "render", "override", "restore", "detach"]);
export const SCOPES = Object.freeze(["vector", "pixel", "layout", "code", "vibe", "document", "sheet", "slides", "board", "scene", "proto", "world", "sound", "design", "office", "app"]);
/** Enabled-states a command may name; adapters/command.js implements them. */
export const WHEN = Object.freeze(["doc", "pages", "page", "master", "masters"]);

const SCHEMA_KEYS = new Set(["type", "properties", "required", "additionalProperties", "enum", "items", "minItems", "maxItems", "minimum", "maximum", "minLength", "maxLength", "pattern", "description", "default", "anyOf"]);

/** The stricter of two access classes. An unknown class counts as the strictest. */
export function strictest(a, b) {
  const rank = (x) => (ACCESS.includes(x) ? ACCESS.indexOf(x) : ACCESS.length - 1);
  return ACCESS[Math.max(rank(a), rank(b))];
}

function checkSchema(s, path, fail) {
  if (!s || typeof s !== "object" || Array.isArray(s)) fail(`${path} is not a schema`);
  for (const k of Object.keys(s)) if (!SCHEMA_KEYS.has(k)) fail(`${path} uses “${k}”, which is not in the schema subset`);
  if (s.type === "object" && s.properties) {
    for (const [k, v] of Object.entries(s.properties)) checkSchema(v, `${path}.${k}`, fail);
    for (const k of s.required || []) if (!(k in s.properties)) fail(`${path} requires the unknown property ${k}`);
  }
  if (s.items) checkSchema(s.items, `${path}[]`, fail);
  for (const x of s.anyOf || []) checkSchema(x, `${path}|`, fail);
}

function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

/** A copy of `input` with the schema's defaults filled in. */
export function withDefaults(input, schema) {
  const out = { ...input };
  for (const [k, s] of Object.entries(schema.properties || {})) if (out[k] === undefined && s.default !== undefined) out[k] = structuredClone(s.default);
  return out;
}

/** Checks a definition and returns it complete and frozen. Throws a readable error for an incomplete one. */
export function defineCapability(def) {
  const fail = (msg) => {
    throw new Error(`Capability ${def?.id || "without id"}: ${msg}.`);
  };
  const m = /^([a-z]+)\.([a-z]+(?:-[a-z]+)*)\.([a-z]+)$/.exec(def?.id || "");
  if (!m) fail("the id must be studio.noun.verb");
  if (!SCOPES.includes(m[1])) fail(`unknown studio “${m[1]}”`);
  if (!VERBS.includes(m[3])) fail(`“${m[3]}” is not in the list of verbs`);
  const c = { keywords: [], headless: true, needsDoc: true, output: { type: "object", properties: {} }, ...def, studio: m[1], noun: m[2], verb: m[3] };
  if (!c.label || !c.summary) fail("label and summary are required");
  if (c.input?.type !== "object" || c.input.additionalProperties !== false) fail("input must be an object schema with additionalProperties: false");
  checkSchema(c.input, "input", fail);
  checkSchema(c.output, "output", fail);
  if (!ACCESS.includes(c.access)) fail(`unknown access “${c.access}”`);
  c.undo ??= c.access === "read" ? "none" : undefined;
  if (!UNDO.includes(c.undo)) fail("undo must be step, none or external");
  if (c.access === "read" && c.undo !== "none") fail("a read has nothing to undo");
  if (c.access === "write" && c.undo === "none" && !c.undoReason) fail("a write without undo needs an undoReason");
  c.dryRun ??= c.undo === "step";
  if (c.dryRun && c.undo !== "step") fail("a dry run needs undo: step (the runtime rolls the step back)");
  if (!c.headless && !c.headlessReason) fail("headless: false needs a headlessReason");
  if (typeof c.run !== "function") fail("run is missing");
  if (c.prepare && typeof c.prepare !== "function") fail("prepare must be a function");
  if (!c.examples?.length) fail("at least one example is required");
  for (const e of c.examples) {
    const bad = validateSchema(e.input, c.input);
    if (!e.says || bad.length) fail(`example “${e.says || ""}” does not fit the input schema: ${bad.join("; ")}`);
  }
  c.surfaces = { mcp: true, cli: c.headless, ...c.surfaces };
  const cmd = c.surfaces.command;
  if (cmd && (!/^[\w.-]+$/.test(cmd.id || "") || !WHEN.includes(cmd.when || "doc"))) fail("surfaces.command needs an id and a known “when”");
  return deepFreeze(c);
}

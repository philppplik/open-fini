// Capabilities as `ofini <studio> <noun>-<verb> <file>` commands: schema fields become flags. Pure; the terminal side
// (files, output, exit codes) is cli/lib/capability-cli.mjs.
import { CapabilityError } from "../errors.js";

const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
/** "page-create", or the shorter word a definition chooses in `surfaces.cli`. */
export const cliName = (cap) => (typeof cap.surfaces.cli === "string" ? cap.surfaces.cli : `${cap.noun}-${cap.verb}`);

const typesOf = (s) => (s.anyOf ? s.anyOf.flatMap(typesOf) : [s.type || (typeof s.enum?.[0] === "string" ? "string" : "json")]);

/** Flag table (cli/lib/args.mjs) of a capability. */
export function cliFlags(cap) {
  const req = new Set(cap.input.required || []);
  const out = {};
  for (const [k, s] of Object.entries(cap.input.properties || {})) {
    const extra = [s.enum && `one of ${s.enum.join(", ")}`, s.default !== undefined && `default ${JSON.stringify(s.default)}`, req.has(k) && "required"].filter(Boolean).join("; ");
    out[kebab(k)] = { type: typesOf(s).every((t) => t === "boolean") ? "bool" : "string", ...(typesOf(s).includes("boolean") && { optional: true }), desc: `${s.description || k}${extra ? ` (${extra})` : ""}` };
  }
  return out;
}

function parse(text, schema, flag) {
  const types = typesOf(schema);
  if (types.includes("boolean")) {
    if (text === true || text === "true") return true;
    if (text === "false" || text === "no") return false;
  }
  if ((types.includes("number") || types.includes("integer")) && String(text).trim() !== "" && Number.isFinite(Number(text))) return Number(text);
  if (types.includes("string")) return String(text);
  if (types.includes("array") && !/^\s*\[/.test(text)) return String(text).split(",").map((x) => parse(x.trim(), schema.items || { type: "string" }, flag));
  try {
    return JSON.parse(text);
  } catch {
    throw new CapabilityError("invalid_input", `--${flag} does not fit: ${types.join(" or ")} expected.`, { path: flag });
  }
}

/** Parsed flags → capability input. */
export function cliInput(cap, flags) {
  const input = {};
  for (const [k, s] of Object.entries(cap.input.properties || {})) if (flags[kebab(k)] !== undefined) input[k] = parse(flags[kebab(k)], s, kebab(k));
  return input;
}

/** One argument for a POSIX shell. In double quotes, backslash, quote, dollar and backtick keep a meaning: all are escaped. */
export const shellQuote = (v) => (/^[\w.,:-]+$/.test(v) ? v : `"${v.replace(/[\\"$`]/g, "\\$&")}"`);

/** An example of the definition as a command line. A flag that also works without a value takes it after "=". */
export function cliExample(cap, { input }, file = "file.ofini") {
  const flags = Object.entries(input).map(([k, v]) => (v === true ? `--${kebab(k)}` : `--${kebab(k)}${typesOf(cap.input.properties[k]).includes("boolean") ? "=" : " "}${shellQuote(typeof v === "object" ? JSON.stringify(v) : String(v))}`));
  return ["ofini", cap.studio, cliName(cap), file, ...flags].join(" ");
}

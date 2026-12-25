// `ofini extension list | show | run`: the tools of the extensions that ship with OpenFini, without the app. The definitions
// are the ones their panels and the assistant use (extensions/_shared/tools.js); extensions/tools.js is generated.
import { EXTENSIONS } from "../../extensions/tools.js";
import { fillValues } from "../../extensions/_shared/tools.js";
import { UsageError } from "./args.mjs";
import { CliError, EXIT } from "./project.mjs";
import { needArgs, readInput, writeOutput } from "./io.mjs";
import { table } from "./term.mjs";

export const EXTENSION_SUMMARY = "Use the tools of the built-in extensions (codes, patterns, paper, boxes, …)";

/** "code-maker" or "pattern-maker/css" → { id, name, def }. */
async function find(spec) {
  const [id, name] = String(spec).replace(/^openfini\./, "").split("/");
  if (!Object.hasOwn(EXTENSIONS, id)) throw new UsageError(`Unknown extension “${id}”. Run “ofini extension list”.`);
  const { TOOLS } = await EXTENSIONS[id].load();
  const tool = name || Object.keys(TOOLS)[0];
  if (!Object.hasOwn(TOOLS, tool)) throw new UsageError(`${id} has no tool “${tool}”. Tools: ${Object.keys(TOOLS).join(", ")}.`);
  return { id, name: tool, def: TOOLS[tool], tools: TOOLS };
}

async function list(_flags, _args, ctx) {
  const rows = [];
  for (const [id, e] of Object.entries(EXTENSIONS)) {
    const { TOOLS } = await e.load();
    rows.push({ id, name: e.name, description: e.description, tools: Object.entries(TOOLS).map(([tool, d]) => ({ tool, description: d.description, needsApp: !!d.app })) });
  }
  if (ctx.out.json) ctx.out.data({ extensions: rows });
  else ctx.out.result(table(["Extension", "Tools", "What it does"], rows.map((r) => [ctx.out.c.bold(r.id), r.tools.map((t) => t.tool + (t.needsApp ? " (app)" : "")).join(", "), r.description]), { c: ctx.out.c }));
  return EXIT.OK;
}

const optionText = (c) => (c.options ? c.options.map((o) => o.value).join("|") : c.type === "switch" ? "true|false" : c.type === "number" || c.type === "range" ? `${c.min ?? ""}..${c.max ?? ""}${c.unit ? ` ${c.unit}` : ""}` : c.type === "color" ? "#rrggbb" : "text");

async function show(_flags, args, ctx) {
  needArgs(args, 1, "extension");
  const { id, name, def, tools } = await find(args[0]);
  const { schemaOf } = await import("../../extensions/_shared/tools.js");
  if (ctx.out.json) {
    ctx.out.data({ extension: id, tool: name, tools: Object.keys(tools), description: def.description, needsApp: !!def.app, inputSchema: schemaOf(def.controls) });
    return EXIT.OK;
  }
  const c = ctx.out.c;
  ctx.out.result(`${c.bold(`${id}/${name}`)}  ${def.description}\n\n${table(["Option", "Default", "Values", "Meaning"], def.controls.filter((x) => x.name).map((x) => [c.bold(x.name), x.auto ? "" : String(x.default ?? ""), optionText(x), x.about || x.label || ""]), { c })}${Object.keys(tools).length > 1 ? `\n\nOther tools: ${Object.keys(tools).filter((t) => t !== name).map((t) => `${id}/${t}`).join(", ")}` : ""}`);
  return EXIT.OK;
}

/** name=value words and --args JSON → object; a value like @file.srt is the text of that file. */
function input(def, flags, words, ctx) {
  let values = {};
  if (flags.args) {
    try {
      values = JSON.parse(flags.args);
    } catch (e) {
      throw new UsageError(`--args is not valid JSON: ${e.message}`);
    }
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new UsageError("--args must be a JSON object.");
  }
  for (const w of words) {
    const i = w.indexOf("=");
    if (i < 1) throw new UsageError(`Write options as name=value (got “${w}”).`);
    const v = w.slice(i + 1);
    values[w.slice(0, i)] = v.startsWith("@") && v.length > 1 ? new TextDecoder().decode(readInput(ctx, v.slice(1)).bytes) : v;
  }
  const names = def.controls.map((c) => c.name).filter(Boolean);
  for (const k of Object.keys(values)) if (!names.includes(k)) throw new UsageError(`Unknown option “${k}”. Options: ${names.join(", ")}.`);
  return values;
}

async function run(flags, args, ctx) {
  needArgs(args, 1, "extension");
  const { id, name, def } = await find(args[0]);
  if (def.app) throw new CliError(`${id}/${name} works on an open document; use it in the app.`, EXIT.UNSUPPORTED);
  const values = input(def, flags, args.slice(1), ctx);
  let r;
  try {
    r = await def.run(fillValues(def.controls, values));
  } catch (e) {
    throw new CliError(e.message, EXIT.USAGE);
  }
  const notes = r.notes || [];
  const body = r.svg ?? r.text;
  const written = [];
  if (r.files) {
    if (r.files.length > 1 && flags.out && !/[\\/]$/.test(flags.out)) throw new UsageError("This makes several files: --out must be a folder ending in /.");
    for (const f of r.files) written.push(writeOutput(ctx, !flags.out ? f.name : /[\\/]$/.test(flags.out) ? flags.out + f.name : flags.out, typeof f.data === "string" ? f.data : new Uint8Array(f.data), { force: !!flags.force }));
  } else if (body !== undefined && flags.out) written.push(writeOutput(ctx, flags.out, body, { force: !!flags.force }));
  const failed = notes.some((n) => n.kind === "error");
  if (ctx.out.json) ctx.out.data({ extension: id, tool: name, ...(written.length ? { written } : body !== undefined && { [r.svg ? "svg" : "text"]: body }), ...(r.width && { width: r.width, height: r.height, unit: r.unit || "px" }), ...(r.data !== undefined && { data: r.data }), notes });
  else {
    if (body !== undefined && !flags.out) ctx.out.result(body);
    else for (const w of written) if (w !== "-") ctx.out.result(`Wrote ${w}`);
    if (body === undefined && !r.files && r.data !== undefined) ctx.out.result(JSON.stringify(r.data, null, 2));
    for (const n of notes) if (n.kind === "ok") ctx.out.hint(n.text); else ctx.out.warn(n.text);
  }
  return failed ? EXIT.PROBLEMS : EXIT.OK;
}

export const EXTENSION_COMMANDS = {
  list: { summary: "List the extensions and their tools", usage: "ofini extension list", flags: {}, run: list, examples: ["ofini extension list --json"] },
  show: { summary: "Show the options of a tool", usage: "ofini extension show <extension>[/tool]", flags: {}, run: show, examples: ["ofini extension show code-maker", "ofini extension show pattern-maker/css"] },
  run: { summary: "Run a tool; drawings are SVG", usage: "ofini extension run <extension>[/tool] [name=value…] [--args <json>] [--out <file>]", flags: { args: { type: "string", desc: "Options as a JSON object" }, out: { type: "string", short: "o", desc: "Output file, folder (ending in /) or - for standard output" }, force: { type: "bool", short: "f", desc: "Overwrite existing files" } }, run, examples: ["ofini extension run code-maker kind=ean13 number=400638133393 -o code.svg", "ofini extension run paper-maker kind=calendar year=2027 month=3 -o march.svg", "ofini extension run pattern-maker/css kind=waves"] },
};

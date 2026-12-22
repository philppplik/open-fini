// `ofini <studio> <noun>-<verb> <file>`: the commands derived from the capability registry (app/src/capabilities,
// docs/adr/0039-capability-registry.md). The function, its options and its examples come from the definition; here are
// only files, output and exit codes. "ofini layout page create" works like "ofini layout page-create".
import { CapabilityRegistry } from "../../app/src/capabilities/registry.js";
import { cliExample, cliFlags, cliInput, cliName } from "../../app/src/capabilities/adapters/cli.js";
import { runCapability } from "../../app/src/capabilities/run.js";
import { CapabilityError, errorResult, errorText } from "../../app/src/capabilities/errors.js";
import layout from "../../app/src/capabilities/defs/layout/index.js";
import { UsageError } from "./args.mjs";
import { CliError, EXIT, projectKind, readOfini, writeOfini } from "./project.mjs";
import { needArgs, readInput, replaceFile, writeOutput } from "./io.mjs";

const WRITE = {
  out: { type: "string", short: "o", desc: "Write the changed document here" },
  "in-place": { type: "bool", desc: "Replace the file (atomically)" },
  "dry-run": { type: "bool", desc: "Only report what would change" },
  force: { type: "bool", short: "f", desc: "Overwrite existing files" },
};
const CODES = { invalid_input: EXIT.USAGE, needs_window: EXIT.UNSUPPORTED, unsupported: EXIT.UNSUPPORTED };

async function run(cap, flags, args, ctx) {
  needArgs(args, 1, "file");
  if (args.length > 1) throw new UsageError(`Only one file at a time (got ${args.length}).`);
  const reads = cap.access === "read";
  const dry = !!flags["dry-run"];
  if (!reads && !dry && !flags.out && !flags["in-place"]) throw new UsageError("Choose where the changed document goes: --out <file>, --in-place, or --dry-run to only check.");
  if (flags.out && flags["in-place"]) throw new UsageError("Use either --in-place or --out, not both.");
  if (flags["in-place"] && args[0] === "-") throw new UsageError("--in-place cannot be used with standard input; use --out.");
  const file = readInput(ctx, args[0]);
  const { doc, entries, newer } = readOfini(file.bytes, file.name);
  if (projectKind(doc) !== "design") throw new CliError(`${args[0]} is a ${projectKind(doc)} file; “ofini ${cap.studio}” works on Vector, Pixel and Layout documents.`, EXIT.UNSUPPORTED);
  if (newer && !reads && !dry) throw new CliError(`${args[0]} was written by a newer OpenFini; update ofini before you change it.`, EXIT.UNSUPPORTED);
  try {
    const r = await runCapability(cap, { doc, app: null }, cliInput(cap, flags), { dryRun: dry });
    let written = null;
    if (!reads && !dry) {
      const bytes = writeOfini(doc, entries);
      written = flags["in-place"] ? replaceFile(ctx, file.path, bytes) : writeOutput(ctx, flags.out, bytes, { force: !!flags.force });
    }
    const { rev: _rev, ...data } = r; // counts changes of an open document; a file has none
    if (ctx.out.json) ctx.out.data({ ...data, ...(written && { written }) });
    else if (written !== "-") {
      ctx.out.result(`${r.summary || "Done."}${dry && !reads ? ctx.out.c.dim(" (dry run, nothing written)") : ""}`);
      if (reads) for (const list of Object.values(r).filter(Array.isArray)) for (const x of list) ctx.out.result(`  ${typeof x === "object" ? Object.entries(x).map(([k, v]) => `${ctx.out.c.dim(`${k}=`)}${typeof v === "object" ? v?.name || JSON.stringify(v) : v}`).join("  ") : x}`);
    }
    for (const w of r.warnings || []) ctx.out.warn(w);
    return EXIT.OK;
  } catch (err) {
    if (!(err instanceof CapabilityError)) throw err;
    if (ctx.out.json) ctx.out.data(errorResult(err));
    else ctx.out.error(errorText(err));
    return CODES[err.code] ?? EXIT.PROBLEMS;
  }
}

function group(defs, summary) {
  const registry = new CapabilityRegistry(defs);
  const subcommands = {};
  for (const cap of registry.list({ surface: "cli" })) {
    const reads = cap.access === "read";
    subcommands[cliName(cap)] = {
      summary: cap.summary,
      usage: `ofini ${cap.studio} ${cliName(cap)} <file.ofini> [options]${reads ? "" : " (--out <file> | --in-place | --dry-run)"}`,
      flags: { ...cliFlags(cap), ...(reads ? {} : WRITE) },
      examples: cap.examples.map((e) => `${cliExample(cap, e)}${reads ? "" : " --in-place"}`),
      run: (flags, args, ctx) => run(cap, flags, args, ctx),
    };
  }
  return { summary, subcommands };
}

export const LAYOUT_SUMMARY = "Pages and master pages of a layout: list, add, copy, move, apply";
export const LAYOUT_COMMANDS = group(layout, LAYOUT_SUMMARY).subcommands;

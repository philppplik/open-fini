// `ofini <studio> <noun>-<verb> <file>`: the commands derived from the capability registry (app/src/capabilities,
// docs/adr/0039-capability-registry.md). The function, its options and its examples come from the definition; here are
// only files, output and exit codes. "ofini layout page create" works like "ofini layout page-create".
import { CapabilityRegistry } from "../../app/src/capabilities/registry.js";
import { cliExample, cliFlags, cliInput, cliName } from "../../app/src/capabilities/adapters/cli.js";
import { runCapability } from "../../app/src/capabilities/run.js";
import { CapabilityError, errorResult, errorText } from "../../app/src/capabilities/errors.js";
import layout from "../../app/src/capabilities/defs/layout/index.js";
import sound from "../../app/src/capabilities/defs/sound/index.js";
import world from "../../app/src/capabilities/defs/world/index.js";
import { UsageError } from "./args.mjs";
import { CliError, EXIT, projectKind, readOfini, writeOfini } from "./project.mjs";
import { needArgs, readInput, replaceFile, writeOutput } from "./io.mjs";
import { SOUND_COMMANDS as SONG_COMMANDS } from "./sound.mjs";
import { openWorld, saveWorld, TEXTURES, WORLD_COMMANDS as SCENE_COMMANDS } from "./world.mjs";

const WRITE = {
  out: { type: "string", short: "o", desc: "Write the changed document here" },
  "in-place": { type: "bool", desc: "Replace the file (atomically)" },
  "dry-run": { type: "bool", desc: "Only report what would change" },
  force: { type: "bool", short: "f", desc: "Overwrite existing files" },
};
const CODES = { invalid_input: EXIT.USAGE, needs_window: EXIT.UNSUPPORTED, unsupported: EXIT.UNSUPPORTED };

/** Files per studio: open(ctx, cap, path, check) → { path, doc, save(flags) → written path }. */
const OFINI = (fits, says) => ({
  open(ctx, cap, path, changes) {
    const file = readInput(ctx, path);
    const { doc, entries, newer } = readOfini(file.bytes, file.name);
    if (projectKind(doc) !== fits) throw new CliError(`${path} is a ${projectKind(doc)} file; “ofini ${cap.studio}” works on ${says}.`, EXIT.UNSUPPORTED);
    if (newer && changes) throw new CliError(`${path} was written by a newer OpenFini; update ofini before you change it.`, EXIT.UNSUPPORTED);
    const save = (flags) => {
      const bytes = writeOfini(doc, entries);
      return flags["in-place"] ? replaceFile(ctx, file.path, bytes) : writeOutput(ctx, flags.out, bytes, { force: !!flags.force });
    };
    return { doc, save };
  },
});
const DESIGN = OFINI("design", "Vector, Pixel and Layout documents");
const SOUND = OFINI("sound", "songs of the Sound Studio");
const WORLD = {
  async open(ctx, cap, path, changes) {
    const { doc, state, input } = await openWorld(ctx, path, changes);
    return { doc, save: (flags) => saveWorld(ctx, { doc, state, input }, flags) };
  },
};

async function run(cap, files, flags, args, ctx) {
  needArgs(args, 1, "file");
  if (args.length > 1) throw new UsageError(`Only one file at a time (got ${args.length}).`);
  const reads = cap.access === "read";
  const dry = !!flags["dry-run"];
  if (!reads && !dry && !flags.out && !flags["in-place"]) throw new UsageError("Choose where the changed document goes: --out <file>, --in-place, or --dry-run to only check.");
  if (flags.out && flags["in-place"]) throw new UsageError("Use either --in-place or --out, not both.");
  if (flags["in-place"] && args[0] === "-") throw new UsageError("--in-place cannot be used with standard input; use --out.");
  const { doc, save } = await files.open(ctx, cap, args[0], !reads && !dry);
  try {
    const r = await runCapability(cap, { doc, app: null }, cliInput(cap, flags), { dryRun: dry });
    let written = null;
    if (!reads && !dry) written = await save(flags);
    const { rev: _rev, ...data } = r; // counts changes of an open document; a file has none
    if (ctx.out.json) ctx.out.data({ ...data, ...(written && { written }) });
    else if (written !== "-") {
      ctx.out.result(`${r.summary || "Done."}${dry && !reads ? ctx.out.c.dim(" (dry run, nothing written)") : ""}`);
      if (reads && typeof r.text === "string") ctx.out.result(r.text);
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

/** The first sentence, for lists of commands. */
const short = (text) => text.split(/(?<=[^.]\.)\s(?=[A-Z])/)[0];

function group(defs, summary, files, writeFlags = WRITE) {
  const registry = new CapabilityRegistry(defs);
  const subcommands = {};
  for (const cap of registry.list({ surface: "cli" })) {
    const reads = cap.access === "read";
    subcommands[cliName(cap)] = {
      summary: short(cap.summary),
      details: short(cap.summary) === cap.summary ? undefined : cap.summary.split(/(?<=\.) /),
      usage: `ofini ${cap.studio} ${cliName(cap)} <file.ofini> [options]${reads ? "" : " (--out <file> | --in-place | --dry-run)"}`,
      flags: { ...cliFlags(cap), ...(reads ? {} : writeFlags) },
      examples: cap.examples.map((e) => `${cliExample(cap, e)}${reads ? "" : " --in-place"}`),
      run: (flags, args, ctx) => run(cap, files, flags, args, ctx),
    };
  }
  return { summary, subcommands };
}

export const LAYOUT_SUMMARY = "Pages and master pages of a layout: list, add, copy, move, apply";
export const LAYOUT_COMMANDS = group(layout, LAYOUT_SUMMARY, DESIGN).subcommands;
/** The file commands of world.mjs and the building commands of the registry. */
export const WORLD_COMMANDS = { ...SCENE_COMMANDS, ...group(world, "", WORLD, { ...WRITE, ...TEXTURES }).subcommands };
/** The file commands of sound.mjs and those of the registry. */
export const SOUND_COMMANDS = { ...SONG_COMMANDS, ...group(sound, "", SOUND).subcommands };

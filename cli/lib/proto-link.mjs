// `ofini proto link`: the Code studio link of a Proto design against a project folder on disk (docs/cli.md ▸ Proto,
// docs/concepts/proto-studio.md §10.2 and §10.3, task T14). The same sync engine as the app (app/src/engine/proto/
// link.js and regions.js): the DTCG tokens file is synced both ways (three-way per token against the state stored in
// the design), tokens.css is regenerated next to it, and the linked layers are written as code between guarded
// markers; code outside the markers is never changed, regions edited by hand are kept, and conflicts are reported (exit
// code 1) unless --prefer decides tokens and --overwrite decides regions. The design keeps the link and the sync state,
// so it is written back (--in-place or --out) unless --dry-run.
import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, rmSync, statSync } from "node:fs";
import { resolve, dirname, relative, sep, isAbsolute } from "node:path";
import { apply, applyAll } from "../../app/src/engine/proto/ops.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { exportCode, FORMATS } from "../../app/src/engine/proto/codegen/index.js";
import * as L from "../../app/src/engine/proto/link.js";
import { resolveRegion } from "../../app/src/engine/proto/regions.js";
import { UsageError } from "./args.mjs";
import { CliError, EXIT } from "./project.mjs";
import { readInput, writeOutput, replaceFile, needArgs, plural } from "./io.mjs";
import { readProto, assertWritable, protoBytes, findNodes } from "./proto-model.mjs";

const TEXT_EXT = /\.(html?|css|m?js|jsx|tsx?|json|swift|svg|md|txt)$/i;

/** A project folder: read and write by project-relative path, never outside the folder. */
function folder(ctx, root) {
  const abs = resolve(ctx.cwd, root);
  if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new CliError(`${root}: not a folder.`, EXIT.IO);
  const at = (p) => {
    const full = resolve(abs, p);
    const rel = relative(abs, full);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new CliError(`${p}: outside the project folder.`, EXIT.USAGE);
    return full;
  };
  return {
    read(p) {
      const f = at(p);
      if (!existsSync(f)) return null;
      const b = readFileSync(f);
      return TEXT_EXT.test(p) ? b.toString("utf8") : new Uint8Array(b);
    },
    write(p, data) {
      const f = at(p);
      mkdirSync(dirname(f), { recursive: true });
      const tmp = `${f}.ofini-tmp-${process.pid}`;
      try {
        writeFileSync(tmp, data);
        renameSync(tmp, f);
      } catch (e) {
        rmSync(tmp, { force: true });
        throw new CliError(`${p}: cannot write (${e.code || e.message}).`, EXIT.IO);
      }
    },
  };
}

export async function cmdLink(flags, args, ctx) {
  needArgs(args, 2, "the design and the project folder");
  if (flags.format && !FORMATS.includes(flags.format)) throw new UsageError(`--format must be one of ${FORMATS.join(", ")}.`);
  if (flags.prefer && !["design", "file"].includes(flags.prefer)) throw new UsageError("--prefer must be design or file.");
  if (flags["in-place"] && flags.out) throw new UsageError("Use either --in-place or --out, not both.");
  const status = !!flags.status;
  const dry = status || !!flags["dry-run"];
  if (!dry && !flags["in-place"] && !flags.out) throw new UsageError("The design keeps the link and the sync state: choose --in-place, --out <file>, or --dry-run (or --status).");
  const input = readInput(ctx, args[0], { name: flags.name });
  const state = readProto(input.bytes, input.name);
  if (!dry) assertWritable(state);
  const proj = folder(ctx, args[1]);
  let model = state.model;
  // the link: the design's own, updated by the flags
  const cur = L.linkOf(model);
  const set = {};
  if (!cur) set.project = { name: args[1].replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "project", path: resolve(ctx.cwd, args[1]) };
  if (flags.tokens !== undefined) set.tokensFile = String(flags.tokens).replace(/\\/g, "/");
  else if (!cur) set.tokensFile = L.LINK_DEFAULTS.tokensFile;
  if (flags.dir !== undefined) set.dir = String(flags.dir).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (flags.format) set.format = flags.format;
  if (flags["no-css"]) set.css = false;
  if (flags.node) set.links = Object.fromEntries(findNodes(model, flags.node).map((id) => [id.split("/")[0], {}]));
  else if (!cur) set.links = Object.fromEntries(Object.values(model.nodes).filter((n) => n.parent == null && ["frame", "component", "set"].includes(n.type)).map((n) => [n.id, {}]));
  if (Object.keys(set).length) {
    try {
      model = apply(model, L.linkOp(set)).model;
    } catch (e) {
      throw new UsageError(e.message);
    }
  }
  const link = L.linkOf(model);
  const changes = [];
  const conflicts = [];
  let tokens = { state: "off" };
  // tokens
  if (link.tokensFile) {
    const fileText = proj.read(link.tokensFile);
    const plan = L.planTokens({ model, fileText, prefer: flags.prefer || null });
    if (plan.error) throw new CliError(`${link.tokensFile}: ${plan.error}`, EXIT.PROBLEMS);
    const before = model;
    const ops = L.tokenOps(plan);
    if (ops.length) model = applyAll(model, ops).model;
    if (plan.fileText != null) {
      changes.push({ path: link.tokensFile, status: fileText == null ? "created" : "updated" });
      if (!dry) proj.write(link.tokensFile, plan.fileText);
    }
    const text = plan.fileText ?? fileText;
    model = apply(model, L.linkOp({ "sync.tokens": L.nextSyncState(before, model, text ? JSON.parse(text) : {}, plan) })).model;
    for (const c of plan.conflicts) conflicts.push({ kind: "token", path: c.path, design: c.design?.$value ?? null, file: c.file?.$value ?? null });
    tokens = { state: plan.conflicts.length ? "conflict" : "synced", pulled: plan.pull, pushed: plan.push, deleted: plan.deletes.map((d) => d.path) };
    const css = L.planCompanion(model, (p) => proj.read(p));
    if (css) {
      changes.push({ path: css.path, status: css.status });
      if (css.write && !dry && css.status !== "conflict") proj.write(css.path, css.text);
    }
  }
  // generated files
  const files = await L.planFiles(model, { read: (p) => proj.read(p), exportCode });
  for (const f of files.files) {
    let text = f.text;
    let st = f.status;
    if (f.status === "conflict" && flags.overwrite) {
      for (const r of f.results) if (r.status === "conflict") text = resolveRegion(text, f.path, r.id, "design", r.design);
      st = "updated";
    } else for (const r of f.results) if (r.status === "conflict") conflicts.push({ kind: "region", path: f.path, id: r.id });
    changes.push({ path: f.path, status: st, problems: f.problems.map((p) => p.message) });
    if (!dry && (f.write || text !== f.text)) proj.write(f.path, text ?? f.bytes);
  }
  const v = validate(model);
  if (!v.ok) throw new CliError(`the linked design is not valid: ${v.errors.slice(0, 3).map((p) => p.message).join("; ")}`, EXIT.INTERNAL);
  let written = null;
  if (!dry) written = flags["in-place"] ? replaceFile(ctx, input.path, protoBytes(state, model, input.path)) : writeOutput(ctx, flags.out, protoBytes(state, model, flags.out), { force: !!flags.force });
  const summary = { design: args[0], project: args[1], written, dryRun: dry, tokensFile: link.tokensFile || null, dir: link.dir, format: link.format, layers: link.ids, tokens, files: changes, conflicts };
  if (ctx.out.json) ctx.out.data(summary);
  else {
    const { c } = ctx.out;
    const col = { created: c.green, updated: c.green, unchanged: c.dim, edited: c.yellow, stale: c.dim, detached: c.yellow, conflict: c.red };
    ctx.out.result(`${dry ? c.dim(status ? "status" : "dry run") : `${c.green("synced")} ${args[1]}`}: ${plural(link.ids.length, "linked layer")}, ${link.format} in ${link.dir || "."}/${link.tokensFile ? `, tokens ${link.tokensFile}` : ""}`);
    if (tokens.state !== "off") ctx.out.print(`  tokens: ${tokens.pushed.length} to the file, ${tokens.pulled.length} to the design${tokens.deleted.length ? `, ${tokens.deleted.length} deleted` : ""}`);
    for (const f of changes) ctx.out.print(`  ${(col[f.status] || ((x) => x))(f.status.padEnd(9))} ${f.path}`);
    for (const k of conflicts) ctx.out.print(`  ${c.red("conflict")}  ${k.kind === "token" ? `token ${k.path}: design ${JSON.stringify(k.design)}, file ${JSON.stringify(k.file)} (decide with --prefer)` : `${k.path} region ${k.id} edited by hand and changed in the design (keep it, or --overwrite)`}`);
    if (written && written !== "-") ctx.out.print(`  design: ${written}`);
  }
  return conflicts.length ? EXIT.PROBLEMS : EXIT.OK;
}

export const LINK_COMMAND = {
  summary: "Link a design to a project folder: sync the DTCG tokens file both ways and write the linked layers as guarded code",
  usage: "ofini proto link <design> <project-folder> [--tokens <path>] [--dir <folder>] [--format <f>] [--node <ids>] [--prefer design|file] [--overwrite] (--in-place | --out <file> | --dry-run | --status)",
  flags: {
    name: { type: "string", desc: "File name to assume for standard input (-)" },
    tokens: { type: "string", desc: "Project path of the DTCG tokens file (default tokens/tokens.json; empty: no tokens sync)" },
    dir: { type: "string", desc: "Folder for the generated code inside the project (default proto)" },
    format: { type: "string", short: "t", desc: `${FORMATS.join(", ")} (default html)` },
    node: { type: "string", desc: "The layers to write as code (ids or names, comma-separated; default: every top-level frame and component)" },
    prefer: { type: "string", desc: "Which side wins a token changed on both sides (otherwise a conflict, exit code 1)" },
    overwrite: { type: "bool", desc: "Replace regions edited by hand that also changed in the design (otherwise a conflict, exit code 1)" },
    "no-css": { type: "bool", desc: "Do not write tokens.css next to the tokens file" },
    status: { type: "bool", short: "s", desc: "Only report what a sync would do (writes nothing)" },
    out: { type: "string", short: "o", desc: "Write the design with the link and sync state here" },
    "in-place": { type: "bool", desc: "Replace the design file (atomically)" },
    "dry-run": { type: "bool", short: "n", desc: "Check only; write nothing" },
    force: { type: "bool", short: "f", desc: "Overwrite an existing --out file" },
  },
  details: ["Code outside the @ofini-proto markers is never changed; a file without markers is left alone (reported as detached).", "The design stores the link and the state of the last tokens sync; the app's Code studio link uses the same state."],
  run: cmdLink,
  examples: ["ofini proto link app.ofini web/ --in-place", "ofini proto link app.ofini web/ --status --json", "ofini proto link app.ofini web/ --tokens src/tokens.json --dir src/proto -t react --in-place", "ofini proto link app.ofini web/ --prefer file --overwrite --in-place"],
};

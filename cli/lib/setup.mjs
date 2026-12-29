// `ofini setup`: the installation of the two commands (`ofini`, `openfini`) that comes with the desktop app. The work
// is done by the installed program (cli/native/src/setup.rs); from a clone of the repository there is nothing to set up.
import { UsageError } from "./args.mjs";
import { CliError, EXIT } from "./project.mjs";

const ACTIONS = ["status", "install", "repair", "remove", "refresh"];

/** What each state means, in one line, for the terminal. */
const STATES = {
  installed: "Installed",
  managed: "Installed by the system's package manager",
  missing: "Not installed: run “ofini setup install”",
  broken: "Incomplete: run “ofini setup repair”",
  outdated: "From another version of the app: run “ofini setup repair”",
  conflict: "Another program uses one of these names",
  move: "Move OpenFini to the Applications folder first",
  portable: "This copy does not belong to an installed OpenFini app",
};

/** The status of the installation, or null when Node.js runs the command from the repository. */
export function installation(action = "status", dryRun = false) {
  return globalThis.__OFINI_SETUP__ ? globalThis.__OFINI_SETUP__(action, dryRun) : null;
}

/** Rows for `ofini doctor`: { severity, code, message }. */
export function installationRows(s) {
  if (!s) return [{ severity: "ok", code: "install", message: "Runs with Node.js from the repository (not the installed program)" }];
  const good = s.state === "installed" || s.state === "managed" || s.state === "portable";
  const rows = [{ severity: good ? "ok" : "warning", code: "install", message: `${STATES[s.state] || s.state}${s.state === "portable" ? "" : ` (${s.dir})`}` }];
  if ((s.state === "installed" || s.state === "managed") && !s.onPath) rows.push({ severity: "warning", code: "path", message: `${s.dir} is not on your PATH. Add it in the settings of your shell` });
  if (s.other) rows.push({ severity: "warning", code: "path", message: `A terminal finds another ofini first: ${s.other}` });
  if (s.app) rows.push({ severity: "ok", code: "app", message: `OpenFini app: ${s.app}` });
  return rows;
}

export async function cmdSetup(flags, args, ctx) {
  const action = args[0] || "status";
  if (!ACTIONS.includes(action)) throw new UsageError(`Unknown action “${action}”. Actions: ${ACTIONS.slice(0, 4).join(", ")}.`);
  if (args.length > 1) throw new UsageError(`Unexpected argument “${args[1]}”.`);
  const s = installation(action, !!flags["dry-run"]);
  if (!s) throw new CliError("This ofini runs with Node.js from the repository. The command that comes with the OpenFini app has a setup.", EXIT.UNSUPPORTED);
  if (ctx.out.json) ctx.out.data(s);
  else {
    const { c } = ctx.out;
    if (s.steps?.length) ctx.out.print(s.steps.map((x) => `  ${flags["dry-run"] ? c.dim("would") : c.green("done:")} ${x}`).join("\n"));
    for (const r of installationRows(s)) ctx.out.result(`${r.severity === "ok" ? c.green("ok   ") : c.yellow("warn ")} ${r.message}`);
    if (s.method === "windows" && s.steps?.length && !flags["dry-run"]) ctx.out.hint("Open a new terminal to use the change.");
    if (s.error) ctx.out.error(s.error.message);
  }
  return s.error ? EXIT.IO : 0;
}

/** Files are opened by the installed program itself (cli/native/src/route.rs); only what it leaves arrives here. */
export const OPEN_COMMAND = {
  summary: "Open files or a folder in the app: projects, pictures, videos, music, Office files",
  usage: "ofini open <file...>",
  flags: {},
  examples: ["ofini open poster.ofini", "ofini open holiday.mp4", "ofini open song.mp3", "ofini open ."],
  async run(_flags, args) {
    if (!args.length) throw new UsageError("Which file? Example: ofini open holiday.mp4");
    throw new CliError("This ofini runs with Node.js from the repository. The command that comes with the OpenFini app opens files.", EXIT.UNSUPPORTED);
  },
};

export const SETUP_COMMAND = {
  summary: "Check, repair or remove the installed commands (ofini, openfini)",
  usage: "ofini setup [status|install|repair|remove] [--dry-run]",
  flags: { "dry-run": { type: "bool", desc: "Only show what would change" } },
  examples: ["ofini setup", "ofini setup repair --dry-run", "ofini setup remove"],
};

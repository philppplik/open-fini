// Terminal tool (group "Terminal"): run_command. Desktop app only, OFF by default (Settings ▸ Artificial intelligence ▸
// Terminal). No shell: the program is run directly with its arguments, only in a folder the person opened and trusts,
// with a time limit and an output cap. The desktop app describes the command first and says whether the person has to
// agree (Settings ▸ Security and privacy ▸ Programs and terminal; every time by default); the approval holds for exactly
// that command and the scripts behind it (src-tauri/src/proc_cmds.rs). Output streams into a live panel with a Stop
// button. Nothing here can type into a person's terminal, give trust or change those settings.
// Program lists: ../terminal-policy.js.
import { tool, S } from "./helpers.js";
import { vibeStore } from "../store.js";

const programs = () => import("../../platform/programs.js");

/** Starts a described command; resolves { code, reason, stdout, stderr, truncated }. */
async function runDescribed(ticket, approved, { timeoutMs, maxOutputBytes, signal, onOutput, title }) {
  const { startProgram } = await programs();
  const panel = await import("../../ui/vibe/terminal-panel.js").then((m) => m.openTerminalPanel({ title, kill: () => kill() })).catch(() => null);
  const out = { stdout: "", stderr: "" };
  let size = 0;
  let run = null;
  let stopped = !!signal?.aborted;
  const kill = () => {
    stopped = true; // also when Stop comes before the program has an id
    return run?.stop();
  };
  signal?.addEventListener("abort", kill, { once: true });
  try {
    if (stopped) throw new Error("Aborted by the user.");
    run = await startProgram("proc_run_described", { ticket, approved, timeoutMs, maxOutput: maxOutputBytes }, {
      onData(stream, text) {
        size += text.length;
        out[stream] += text;
        panel?.write(stream, text);
        onOutput?.(text);
      },
    });
    if (stopped) run.stop();
    const end = await run.done;
    panel?.exit(end.code, end.reason);
    return { ...end, ...out, truncated: size >= maxOutputBytes };
  } catch (e) {
    panel?.exit(null, "failed", String(e?.message || e));
    throw e;
  } finally {
    signal?.removeEventListener("abort", kill);
  }
}

export function terminalTools(app) {
  const described = new Map(); // input → the description the person saw, used once
  const declined = new Set(); // folders the person did not trust in this session: not asked again by the assistant
  const keyOf = (a) => JSON.stringify([a.argv, a.cwd || "", a.timeoutMs || 0]);

  /** Checks the lists, finds the workspace, asks for trust and lets the desktop app describe the command. */
  async function describe(a) {
    const tp = await import("../terminal-policy.js");
    const why = tp.checkCommand(a.argv, tp.normalizeTerminal(vibeStore.settings.terminal));
    if (why) throw new Error(why);
    const { programsAvailable, findWorkspace, requestTrust, mayStart, call } = await programs();
    if (!programsAvailable()) throw new Error("Commands can only run in the OpenFini desktop app.");
    const roots = [...(app.openedFolders || [])];
    const cwd = tp.resolveCwd(a.cwd, roots);
    const root = roots.filter((r) => tp.isInside(cwd, r)).sort((x, y) => y.length - x.length)[0];
    const w = await findWorkspace(root);
    if (!w) throw new Error("Open the folder with File ▸ Open Folder first.");
    if (!(await mayStart(w))) {
      if (declined.has(w.id)) throw new Error("The user did not allow programs in this folder. Do not ask again; continue without running commands.");
      if (!(await requestTrust(w))) {
        declined.add(w.id);
        throw new Error("The user did not allow programs in this folder.");
      }
    }
    return { ...(await call("proc_describe", { workspace: w.id, argv: a.argv, cwd })), root };
  }

  return [
    tool("run_command", "Runs ONE program with arguments (argv, no shell: no pipes, redirects, variables or globs) in a folder the user opened, for builds, tests, linters, git and package managers. Desktop app only, off until the user enables it, only programs on the user's allow list, and calls need approval unless the user chose otherwise. Everything the program starts ends with it. Returns exit code and output (capped).", {
      argv: { type: "array", items: { type: "string" }, minItems: 1, description: "Program and arguments, e.g. [\"npm\", \"test\"]" },
      cwd: S.str("Working folder: absolute, or relative to the first opened folder (default: the first opened folder)"),
      timeoutMs: S.num("Time limit in ms (default from settings, at most 600000)", { minimum: 1000, maximum: 600000 }),
    }, ["argv"], async (a, c) => {
      const tp = await import("../terminal-policy.js");
      const p = tp.normalizeTerminal(vibeStore.settings.terminal);
      const key = keyOf(a);
      const d = described.get(key) || (await describe(a));
      const seen = described.delete(key);
      if (seen) {
        // others can have changed files between the question and the start
        const { findWorkspace, mayStart } = await programs();
        const now = await findWorkspace(d.root);
        if (!now || !(await mayStart(now))) throw new Error("Other people changed files that decide what runs in this folder. Call run_command again, so that the user is asked.");
      }
      const timeoutMs = Math.min(a.timeoutMs || p.timeoutMs, 600000);
      // reaching this point with a description means the approval was given; without one the desktop app refuses
      const r = await runDescribed(d.ticket, seen && d.ask, { timeoutMs, maxOutputBytes: p.maxOutputBytes, signal: c?.signal, title: d.command, onOutput: (x) => c?.report?.(x.slice(-200)) });
      const clip = (s) => (s.length > 20000 ? `… ${s.slice(-20000)}` : s);
      return { exitCode: r.code, timedOut: r.reason === "timeout", ...(r.reason === "exposed" ? { stopped: "The program opened a port that other devices can reach, which the user's settings forbid. Bind it to 127.0.0.1." } : r.reason === "stopped" ? { stopped: "The user stopped the program." } : {}), stdout: clip(r.stdout), stderr: clip(r.stderr), truncated: r.truncated, cwd: d.folder };
    }, {
      needsApproval: async (a) => {
        if (!vibeStore.settings.terminal?.enabled) return false; // the run reports that terminal access is off
        const d = await describe(a);
        described.set(keyOf(a), d);
        return d.ask && `Run this program on your computer?\n${d.command}\nin ${d.folder}${d.scripts.length ? `\nIt runs what ${d.scripts.join(" and ")} says.` : ""}${d.remember ? "\nThe same command runs without a question until it changes." : ""}`;
      },
      alwaysAsk: true,
    }),
  ];
}

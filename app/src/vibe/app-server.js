// The development server of a Node app (appdata/templates.js): installing its packages, starting, stopping, its state and the
// errors in its output. Desktop app only; every program runs in the process host (src-tauri/src/proc_cmds.rs), in a folder
// the person opened and trusts, and Stop ends the whole process tree. See docs/security.md ▸ "Programs and the terminal".
//
// Public API
//   serverFor(web) -> AppServer           one per project
//     state: "off" | "installing" | "starting" | "running" | "failed", url, log, note
//     describe(what) -> { ticket, ask, command, folder, scripts, remember }    what the person is asked (assistant)
//     run(what, via)                      "install" resolves when it ended, "dev" when the server answers or fails
//     stop(), takeErrors() -> Problem[]   errors since the last call
//     on("change")
//   personStart(web)                      the Start button: trust, then install when needed, then the server
//   COMMANDS                              the only two commands this module starts
// Invariants
//   * The commands are fixed here. What they do is in package.json; the host binds an approval to that file's content.
//   * Packages are installed without their install scripts.
import { Emitter } from "../core/util.js";
import { t } from "../i18n/index.js";
import { errorsFromLog } from "./feedback.js";

export const COMMANDS = { install: ["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund"], dev: ["npm", "run", "dev"] };
const MAX_LOG = 200_000;
const START_TIME = 60_000;
const MAX_OUTPUT = 100_000_000; // the host lowers it to its own limit; later output is dropped, the server keeps running
const programs = () => import("../platform/programs.js");

export class AppServer extends Emitter {
  constructor(web, api = programs) {
    super();
    this.web = web;
    this.api = api;
    this.state = "off";
    this.url = "";
    this.log = "";
    this.note = "";
    this.seen = 0; // how much of the log was looked at for errors
    this.cut = 0; // characters dropped at the front of the log
    this.proc = null;
  }

  #set(state, note = "") {
    this.state = state;
    this.note = note;
    if (state !== "running") this.url = "";
    this.emit("change", state);
  }

  #write(text) {
    this.log += text;
    if (this.log.length > MAX_LOG) {
      const n = this.log.length - MAX_LOG;
      this.log = this.log.slice(n);
      this.cut += n;
    }
    this.emit("log", text);
  }

  /** The trusted workspace of the project, or an error that says what is missing. */
  async #workspace() {
    const { programsAvailable, findWorkspace, requestTrust, mayStart } = await this.api();
    if (!programsAvailable()) throw new Error(t("Apps with a server run on your computer. That needs the OpenFini desktop app."));
    const root = this.web.disk?.root;
    const w = root && (await findWorkspace(root));
    if (!w) throw new Error(t("This app must be in a folder on your computer before it can run. Use “Save to a Folder…”."));
    if (!(await mayStart(w)) && !(await requestTrust(w))) throw new Error(t("Programs are not allowed in this folder."));
    return { id: w.id, root };
  }

  async describe(what) {
    const w = await this.#workspace();
    return (await this.api()).call("proc_describe", { workspace: w.id, argv: COMMANDS[what], cwd: w.root });
  }

  /** Runs one of the two commands. `via`: { ticket, approved } of the assistant, or nothing for the person. */
  async run(what, via = null) {
    if (this.proc) {
      if (what === "dev" && this.state === "running") return { url: this.url };
      throw new Error(t("The app is already starting."));
    }
    const { startProgram } = await this.api();
    await this.web.settle?.(); // every file is on disk
    if (via) {
      // others can have changed files between the question and the start
      const { findWorkspace, mayStart } = await this.api();
      const now = await findWorkspace(this.web.disk?.root);
      if (now && !(await mayStart(now))) throw new Error(t("Others changed files that decide what runs. Start it again."));
    }
    const w = via ? null : await this.#workspace();
    this.#set(what === "install" ? "installing" : "starting");
    this.#write(`\n$ ${COMMANDS[what].join(" ")}\n`);
    this.seen = this.cut + this.log.length;
    let ready;
    const up = new Promise((r) => (ready = r));
    let port = 0;
    const found = () => {
      // the address the server prints, but only on this computer; the port must be one of this process
      const m = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})/.exec(this.log.slice(Math.max(0, this.seen - this.cut)).replace(/\x1b\[[0-9;]*m/g, ""));
      const p = m ? Number(m[1]) : port;
      if (what === "dev" && p && this.state === "starting") {
        this.#set("running");
        this.url = `http://127.0.0.1:${p}/`;
        this.emit("change", "running");
        ready({ url: this.url });
      }
    };
    const events = {
      onData: (_, text) => {
        this.#write(text);
        found();
      },
      onPort: (p) => {
        if (p.open === false || p.exposed) return;
        port ||= p.port;
        setTimeout(found, 1500); // the printed address is better when there is one
      },
    };
    let proc;
    try {
      proc = via ? await startProgram("proc_run_described", { ticket: via.ticket, approved: via.approved, timeoutMs: what === "dev" ? 0 : 600000, maxOutput: MAX_OUTPUT }, events) : await startProgram("proc_run", { workspace: w.id, argv: COMMANDS[what], cwd: w.root, timeoutMs: what === "dev" ? 0 : 600000, maxOutput: MAX_OUTPUT }, events);
    } catch (err) {
      this.#set("failed", String(err?.message || err));
      throw err;
    }
    this.proc = proc;
    const ended = proc.done.then((end) => {
      if (this.proc === proc) this.proc = null;
      const ok = end.reason === "ended" && end.code === 0;
      const note = end.reason === "exposed" ? t("The server was stopped, because other devices could reach it.") : end.reason === "timeout" ? t("Stopped after the time limit") : ok || end.reason === "stopped" ? "" : t("The program ended with code {code}.", { code: end.code ?? "?" });
      this.#set(note ? "failed" : "off", note);
      return { ended: true, code: end.code, reason: end.reason, note };
    });
    if (what === "install") return ended;
    let timer;
    const late = new Promise((r) => (timer = setTimeout(() => r({ waiting: true }), START_TIME)));
    const r = await Promise.race([up, ended, late]);
    clearTimeout(timer);
    return r;
  }

  async stop() {
    await this.proc?.stop();
  }

  /** Errors in the output since the last call; each part of the log is looked at once. */
  takeErrors() {
    const text = this.log.slice(Math.max(0, this.seen - this.cut));
    this.seen = this.cut + this.log.length;
    return errorsFromLog(text);
  }
}

const servers = new WeakMap();
export function serverFor(web) {
  if (!servers.has(web)) servers.set(web, new AppServer(web));
  return servers.get(web);
}

/** Installed packages show up among the folders the project leaves out (ADR 0040). */
export const hasPackages = (web) => !!web.info?.skipped.some((p) => /^node_modules\/?$/.test(p));

export async function personStart(web) {
  const s = serverFor(web);
  await web.sync?.();
  if (!hasPackages(web) || s.state === "failed") {
    const r = await s.run("install");
    if (r.note || r.reason === "stopped") return r;
  }
  return s.run("dev");
}

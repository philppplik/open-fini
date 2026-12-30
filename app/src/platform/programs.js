// The page's side of the desktop app's process host (src-tauri/src/proc_cmds.rs, workspace.rs; docs/security.md ▸
// "Programs and the terminal"). Loaded on demand; the browser build starts nothing.
//
// Public API
//   programsAvailable() -> boolean
//   findWorkspace(path) -> { id, path, trusted } | null    a folder the person opened, known to the desktop app
//   requestTrust(workspace) -> boolean                     asks in a native dialog unless it is trusted already
//                                                          and names files of others in a room that decide what runs
//   noteGuestFiles(root, [{ path, who: [names] }])         others changed such files: see below
//   mayStart(workspace) -> boolean                         trusted, or the person switched the trust question off
//   programsRun(root) -> boolean                           something runs in this folder, above or below
//   startProgram(command, args, { onData, onPort, onBytes }) -> { id, key, done, stop }
//   splitMessage(message) -> { stream, bytes } | { event }  (pure, tested)
// Invariants
//   * Output arrives as raw bytes behind one byte for the stream. `onData(stream, text)` gets decoded text, `onBytes`
//     the bytes; a character split between two messages is put together again.
//   * `done` resolves once with { code, reason } after all output: reason "ended" | "stopped" | "timeout" | "exposed".

import { t } from "../i18n/index.js";
import { kvGetRaw, kvSetRaw } from "../core/storage.js";

const native = () => globalThis.window?.__TAURI__?.core;
export const programsAvailable = () => !!(native()?.invoke && native()?.Channel);
export const call = (command, args) => native().invoke(command, args);
const locale = () => globalThis.document?.documentElement?.lang || "en";

export const findWorkspace = (path) => call("workspace_find", { path });
const allowed = async (w) => w.trusted || !(await call("proc_policy")).policy.trust;
const askPerson = async (o) => (await import("../ui/dialogs.js")).confirmDialog(o);
export async function requestTrust(w, ask = askPerson) {
  const notes = await notesFor(w.path);
  if (notes.length) {
    const who = [...new Set(notes.flatMap((n) => n.files.flatMap((f) => f.who)))].join(", ");
    const files = notes.flatMap((n) => n.files.map((f) => shownIn(w.path, n.root, f.path)));
    const ok = await ask({
      title: t("Start programs with changes of others?"),
      message: `${t("{who} changed files that decide what runs in this folder:", { who })}\n\n${files.slice(0, 12).join("\n")}${files.length > 12 ? "\n…" : ""}\n\n${t("Programs run with your rights. OpenFini knows such files by their names and cannot judge ordinary source files, which can do harm as well. Look at the changes first if you are not sure.")}`,
      ok: t("Start anyway"),
      cancel: t("Do not start"),
      danger: true,
    });
    if (!ok) return false;
  }
  const yes = (await allowed((await findWorkspace(w.path)) || w)) || (await call("workspace_trust", { id: w.id, locale: locale() }));
  if (yes && notes.length) await agree(notes, w.path); // only now: after a no the next question names them again
  return yes;
}
export const mayStart = async (w) => !(await notesFor(w.path)).length && allowed(w);

// What others changed: [{ root, at, files: [{ path, who }], ok: folders whose person agreed }]. A program in a folder above
// or below reads these files too, so every folder around asks, each once.
const NOTES = "guest-files";
const plain = (p) => p.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
export const sameTree = (a, b) => {
  const [x, y] = [plain(a), plain(b)];
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
};
const shownIn = (folder, root, path) => (plain(folder) === plain(root) ? path : `${root.replace(/[\\/]+$/, "")}/${path}`.replace(/^\\\\\?\\/, "").replace(/\\/g, "/"));
let kept = []; // when the browser keeps nothing
const readNotes = async () => (await kvGetRaw(NOTES)) || kept;
const notesFor = async (path) => (await readNotes()).filter((n) => sameTree(n.root, path) && !n.ok.includes(plain(path)));
let turn = Promise.resolve();
/** One change of the notes after the other. */
const changeNotes = (fn) => (turn = turn.catch(() => {}).then(async () => kvSetRaw(NOTES, (kept = fn(await readNotes())))));
/** A note that got more files since the question (`at`) stays open. */
const agree = (asked, path) => changeNotes((all) => all.map((n) => (asked.some((a) => a.root === n.root && a.at === n.at) ? { ...n, ok: [...n.ok, plain(path)] } : n)));

/**
 * Others in a room changed files that decide what runs: takes back the trust of this folder and of every folder that
 * contains it or lies in it, which also ends what is running there, and keeps the names for the question. Resolves false
 * when no program can run here. `ifOpen`: only when programs may run in one of these folders.
 */
export async function noteGuestFiles(root, files, { ifOpen = false } = {}) {
  const w = programsAvailable() && (await findWorkspace(root));
  if (!w) return false;
  if (ifOpen && (await call("proc_policy")).policy.trust && !(await call("workspace_trusted")).some((x) => sameTree(x.path, w.path))) return false;
  await changeNotes((all) => {
    const old = all.find((n) => n.root === w.path);
    const open = old && !old.ok.length ? old.files.filter((b) => !files.some((f) => f.path === b.path)) : [];
    return [...all.filter((n) => n !== old).slice(-199), { root: w.path, at: `${Date.now()}-${Math.random()}`, files: [...open, ...files], ok: [] }];
  });
  await call("workspace_untrust", { id: w.id, related: true });
  return true;
}
/** Does a program run in this folder or one around it? */
export async function programsRun(root) {
  const w = programsAvailable() && (await findWorkspace(root));
  if (!w) return false;
  const ids = new Set([w.id, ...(await call("workspace_trusted")).filter((x) => sameTree(x.path, w.path)).map((x) => x.id)]);
  return (await call("proc_list")).some((r) => ids.has(r.workspace));
}
/** Saves the settings; looser ones are confirmed natively. Resolves with the settings that hold afterwards. */
export const savePolicy = (policy) => call("proc_policy_set", { policy, locale: locale() });

/** Takes a message of the host apart. */
export function splitMessage(m) {
  if (m instanceof ArrayBuffer || ArrayBuffer.isView(m)) {
    const b = m instanceof ArrayBuffer ? new Uint8Array(m) : new Uint8Array(m.buffer, m.byteOffset, m.byteLength);
    return { stream: b[0] ? "stderr" : "stdout", bytes: b.subarray(1) };
  }
  return { event: m };
}

export async function startProgram(command, args, { onData, onPort, onBytes, stopCommand = "proc_stop" } = {}) {
  if (!programsAvailable()) throw new Error("Programs can only run in the OpenFini desktop app.");
  const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
  let finish;
  const done = new Promise((r) => (finish = r));
  const channel = new (native().Channel)();
  channel.onmessage = (m) => {
    const { stream, bytes, event } = splitMessage(m);
    if (bytes) {
      onBytes?.(bytes);
      const text = onData && decoders[stream].decode(bytes, { stream: true });
      if (text) onData(stream, text);
    } else if (event?.kind === "port") onPort?.({ port: event.port, exposed: event.exposed, open: event.open });
    else if (event?.kind === "exit") finish({ code: event.code ?? null, reason: event.reason });
  };
  const res = await call(command, { ...args, channel });
  const { id, key } = typeof res === "object" ? res : { id: res };
  return { id, key, done, stop: () => call(stopCommand, { id }) };
}

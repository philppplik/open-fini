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
//   startProgram(command, args, { onData, onPort, onBytes }) -> { id, key, done, stop }
//   splitMessage(message) -> { stream, bytes } | { event }  (pure, tested)
// Invariants
//   * Output arrives as raw bytes behind one byte for the stream. `onData(stream, text)` gets decoded text, `onBytes`
//     the bytes; a character split between two messages is put together again.
//   * `done` resolves once with { code, reason } after all output: reason "ended" | "stopped" | "timeout" | "exposed".

import { t } from "../i18n/index.js";
import { kvGetRaw, kvSetRaw, kvDelete } from "../core/storage.js";

const native = () => globalThis.window?.__TAURI__?.core;
export const programsAvailable = () => !!(native()?.invoke && native()?.Channel);
export const call = (command, args) => native().invoke(command, args);
const locale = () => globalThis.document?.documentElement?.lang || "en";

export const findWorkspace = (path) => call("workspace_find", { path });
const allowed = async (w) => w.trusted || !(await call("proc_policy")).policy.trust;
export async function requestTrust(w) {
  const list = await guestFiles(w.path);
  if (list.length) {
    const { confirmDialog } = await import("../ui/dialogs.js");
    const who = [...new Set(list.flatMap((f) => f.who))].join(", ");
    const files = list.map((f) => f.path);
    const ok = await confirmDialog({
      title: t("Start programs with changes of others?"),
      message: `${t("{who} changed files that decide what runs in this folder:", { who })}\n\n${files.slice(0, 12).join("\n")}${files.length > 12 ? "\n…" : ""}\n\n${t("Programs run with your rights. Look at the files first if you are not sure.")}`,
      ok: t("Start anyway"),
      cancel: t("Do not start"),
      danger: true,
    });
    if (!ok) return false;
    await kvDelete(noteKey(w.path));
    if (await allowed(await findWorkspace(w.path) || w)) return true;
  }
  return w.trusted && !list.length ? true : call("workspace_trust", { id: w.id, locale: locale() });
}
export const mayStart = async (w) => !(await guestFiles(w.path)).length && allowed(w);

const noteKey = (path) => `guest-files:${path}`;
const guestFiles = async (path) => (await kvGetRaw(noteKey(path))) || [];
/**
 * Others in a room changed files that decide what runs: takes the trust back, which also ends what is running, and keeps
 * the names for the question. Resolves false when no program can run in this folder anyway.
 */
export async function noteGuestFiles(root, files) {
  const w = programsAvailable() && (await findWorkspace(root));
  if (!w) return false;
  const before = await guestFiles(w.path);
  await kvSetRaw(noteKey(w.path), [...before.filter((b) => !files.some((f) => f.path === b.path)), ...files]);
  await call("workspace_untrust", { id: w.id });
  return true;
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

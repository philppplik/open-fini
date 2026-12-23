// The page's side of the desktop app's process host (src-tauri/src/proc_cmds.rs, workspace.rs; docs/security.md ▸
// "Programs and the terminal"). Loaded on demand; the browser build starts nothing.
//
// Public API
//   programsAvailable() -> boolean
//   findWorkspace(path) -> { id, path, trusted } | null    a folder the person opened, known to the desktop app
//   requestTrust(workspace) -> boolean                     asks in a native dialog unless it is trusted already
//   mayStart(workspace) -> boolean                         trusted, or the person switched the trust question off
//   startProgram(command, args, { onData, onPort, onBytes }) -> { id, key, done, stop }
//   splitMessage(message) -> { stream, bytes } | { event }  (pure, tested)
// Invariants
//   * Output arrives as raw bytes behind one byte for the stream. `onData(stream, text)` gets decoded text, `onBytes`
//     the bytes; a character split between two messages is put together again.
//   * `done` resolves once with { code, reason } after all output: reason "ended" | "stopped" | "timeout" | "exposed".

const native = () => globalThis.window?.__TAURI__?.core;
export const programsAvailable = () => !!(native()?.invoke && native()?.Channel);
export const call = (command, args) => native().invoke(command, args);
const locale = () => globalThis.document?.documentElement?.lang || "en";

export const findWorkspace = (path) => call("workspace_find", { path });
export const requestTrust = (w) => (w.trusted ? Promise.resolve(true) : call("workspace_trust", { id: w.id, locale: locale() }));
export const mayStart = async (w) => w.trusted || !(await call("proc_policy")).policy.trust;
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

// One door to the native commands that only the main window may call: computer use (docs/vibe-computer-use.md,
// docs/multi-window.md). A second window (popout-<n>) runs the whole app, its assistant too, but has no permission for
// them. It asks the main window, which calls for it, so permission, pause and stop stay in one place.
//
// Public API
//   isMainWindow() → boolean                 true in the main window, in browsers and in tests
//   nativeCall(cmd, args) → Promise          here in the main window, through the main window elsewhere; errors are plain
//   openInMain(tab)                          shows a page of the AI settings in the main window
//   serveDoor(app)                           main window: answers the others (ui/popout.js, once at boot)
//   mayAsk(cmd, args, grant) → args | null   pure: what a second window may ask for, and with which arguments
// Invariants: only the commands in ASK pass; changing lists, resuming, the log and the MCP server stay in the main
// window. The main window checks again that a person approved an action, and that the asking window exists.
import { NativeRefusal, plainly } from "./native-refusal.js";

const CHANNEL = "openfini-native";
const ANSWER_MS = 5000; // until the main window says it heard; what follows may wait for the person
const LABEL = /^popout-\d{1,4}$/;
const tauri = () => globalThis.window?.__TAURI__;
const label = () => {
  try {
    return tauri()?.window?.getCurrentWindow?.()?.label || "main";
  } catch {
    return "main";
  }
};
export const isMainWindow = () => label() === "main";

// command → its arguments
const ASK = {
  computer_status: [],
  computer_grant_request: ["scope", "minutes", "locale"], // never "without asking": that is chosen in the settings
  computer_stop: [],
  computer_pause: [],
  computer_displays: [],
  computer_windows: [],
  computer_screenshot: ["display", "region", "maxPx"],
  computer_cursor: [],
  computer_input: ["action", "confirmed"],
};
const LOW = new Set(["move", "click", "scroll"]);

export function mayAsk(cmd, args, grant, lowKeys = () => false) {
  if (!Object.hasOwn(ASK, cmd)) return null;
  const clean = {};
  for (const k of ASK[cmd]) if (args?.[k] !== undefined) clean[k] = args[k];
  if (cmd !== "computer_input" || clean.confirmed === true) return clean;
  const type = clean.action?.type;
  return grant?.autoLowRisk && (LOW.has(type) || (type === "key" && lowKeys(clean.action.keys))) ? clean : null;
}

// ---------------------------------------------------------------------------------- the asking window

let channel = null;
const waiting = new Map();
let next = 0;

function open() {
  if (channel) return channel;
  channel = new BroadcastChannel(CHANNEL);
  channel.unref?.(); // Node (tests)
  channel.onmessage = ({ data: m }) => {
    const w = m?.to === label() && waiting.get(m.id);
    if (!w) return;
    clearTimeout(w.timer);
    if (m.type === "heard") return;
    waiting.delete(m.id);
    if (m.type === "done") w.resolve(m.value);
    else w.reject(new Error(String(m.error)));
  };
  return channel;
}

function ask(message) {
  return new Promise((resolve, reject) => {
    const id = `${label()}:${++next}`;
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new NativeRefusal({ code: "main-gone", by: "openfini", app: "", cmd: message.cmd || "", raw: "" }));
    }, ANSWER_MS);
    waiting.set(id, { resolve, reject, timer });
    open().postMessage({ ...message, id, from: label() });
  });
}

export function nativeCall(cmd, args = {}) {
  const main = isMainWindow();
  return plainly(() => (main ? tauri().core.invoke(cmd, args) : ask({ type: "call", cmd, args })), { cmd, main });
}

/** Resolves when the main window shows the page; rejects when it does not answer. */
export const openInMain = (tab) => ask({ type: "settings", tab });

// ---------------------------------------------------------------------------------- the main window

export function serveDoor(app) {
  if (!tauri()?.core?.invoke || !isMainWindow() || typeof BroadcastChannel === "undefined") return null;
  const door = new BroadcastChannel(CHANNEL);
  door.unref?.();
  const known = async (from) => typeof from === "string" && LABEL.test(from) && !!(await tauri().webviewWindow?.WebviewWindow?.getByLabel(from));
  door.onmessage = async ({ data: m }) => {
    if (!m || typeof m.id !== "string" || !["call", "settings"].includes(m.type) || !(await known(m.from).catch(() => false))) return;
    const answer = (x) => door.postMessage({ ...x, id: m.id, to: m.from });
    answer({ type: "heard" });
    try {
      if (m.type === "settings") {
        const me = tauri().window.getCurrentWindow();
        for (const step of ["unminimize", "show", "setFocus"]) await me[step]?.().catch(() => {});
        if (["computer", "mcp", "files"].includes(m.tab)) app.emit("dialog", { id: "preferences", section: "ai", tab: m.tab });
        return answer({ type: "done", value: true });
      }
      const invoke = tauri().core.invoke;
      let lowKeys;
      let grant = null;
      if (m.cmd === "computer_input" && m.args?.confirmed !== true) {
        const { actionRisk } = await import("../vibe/computer-policy.js");
        lowKeys = (keys) => actionRisk({ action: "key", text: keys }) === "low";
        grant = (await invoke("computer_status")).grant;
      }
      const args = mayAsk(m.cmd, m.args, grant, lowKeys);
      if (!args) throw /* i18n-ignore: read by explain() */ `Command ${m.cmd} not allowed on window ${m.from}`;
      answer({ type: "done", value: await invoke(m.cmd, args) });
    } catch (e) {
      answer({ type: "failed", error: String(e?.message || e) });
    }
  };
  return door;
}

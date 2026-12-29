// One door to the native commands that only the main window may call: computer use (docs/vibe-computer-use.md,
// docs/multi-window.md). A second window (popout-<n>) runs the whole app, its assistant too, but has no permission for
// them. It asks the main window, which calls for it, so permission, pause and stop stay in one place.
//
// Public API
//   isMainWindow() → boolean                 true in the main window, in browsers and in tests
//   nativeCall(cmd, args) → Promise          here in the main window, through the main window elsewhere; errors are plain
//   openInMain(tab)                          shows a page of the AI settings in the main window
//   showMain()                               second window: shows the main window, or opens it again when it was closed
//   explainHere(error) → refusal | null      a raw text of the desktop side, read for this window (and kept in the log)
//   technical(refusal?) → string             facts for a report: version, window, step, code, original text
//   serveDoor(app)                           main window: answers the others (ui/popout.js, once at boot)
//   mayAsk(cmd, args, grant) → args | null   pure: what a second window may ask for, and with which arguments
// Invariants: only the commands in ASK pass; changing lists, resuming, the log and the MCP server stay in the main
// window. The main window checks again that a person approved an action. Questions go through the native side, which adds
// the label of the asking window (never a BroadcastChannel: scripts of the assistant and custom tools run in workers of
// the app's own address, and a page cannot prove which window it is).
import { log } from "../core/log.js";
import { NativeRefusal, plainly, explain, RAW } from "./native-refusal.js";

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

/** Asks through the native side (src-tauri/src/native_door.rs), which adds this window's label. */
function ask(message) {
  const { Channel, invoke } = tauri().core;
  return new Promise((resolve, reject) => {
    const gone = () => reject(new NativeRefusal({ code: "main-gone", by: "openfini", app: "", cmd: message.cmd || "", raw: "" }));
    const timer = setTimeout(gone, ANSWER_MS);
    const answers = new Channel();
    answers.onmessage = (m) => {
      clearTimeout(timer);
      if (m.type === "gone") gone();
      else if (m.type === "done") resolve(m.value);
      else if (m.type === "failed") reject(new Error(String(m.error)));
    };
    invoke("native_door_ask", { message, answers }).catch((e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

export function nativeCall(cmd, args = {}) {
  const main = isMainWindow();
  return plainly(() => (main ? tauri().core.invoke(cmd, args) : ask({ type: "call", cmd, args })), { cmd, main });
}

export const showMain = () => tauri().core.invoke("native_door_main_window");

export const explainHere = (error) => explain(error, { main: isMainWindow() });

/** A tool that let a raw permission text through: the reason as data, so the assistant does not repeat the call. */
export const refusedForAssistant = (error) => (RAW.test(String(error?.message ?? error ?? "")) ? new NativeRefusal(explainHere(error)).forAssistant : "");

/** Nothing about the person or their documents: what a report needs to tell which window and which step it was. */
export async function technical(refusal = null) {
  const T = tauri();
  const get = async (f) => {
    try {
      return await f();
    } catch {
      return null;
    }
  };
  const windows = await get(async () => (await T.webviewWindow.getAllWebviewWindows()).map((w) => w.label));
  return JSON.stringify({ openfini: await get(() => T.app.getVersion()), window: label(), windows, address: globalThis.location?.origin, agent: globalThis.navigator?.userAgent, ...(refusal ? { step: refusal.cmd || null, code: refusal.code, by: refusal.by, original: refusal.raw || null } : {}) }, null, 1);
}

/** Resolves when the main window shows the page; rejects when it does not answer. */
export const openInMain = (tab) => ask({ type: "settings", tab });

// ---------------------------------------------------------------------------------- the main window

export async function serveDoor(app) {
  const T = tauri();
  if (!T?.core?.Channel || !isMainWindow()) return;
  const { invoke } = T.core;
  const questions = new T.core.Channel();
  questions.onmessage = async ({ key, from, message: m }) => {
    const answer = (x, last = true) => invoke("native_door_answer", { key, answer: x, last }).catch(() => {});
    if (!LABEL.test(from) || !m || !["call", "settings"].includes(m.type)) return answer({ type: "failed", error: /* i18n-ignore: read by explain() */ `not allowed on window ${from}` });
    answer({ type: "heard" }, false);
    try {
      if (m.type === "settings") {
        const me = T.window.getCurrentWindow();
        for (const step of ["unminimize", "show", "setFocus"]) await me[step]?.().catch(() => {});
        if (["computer", "mcp", "files"].includes(m.tab)) app.emit("dialog", { id: "preferences", section: "ai", tab: m.tab });
        return answer({ type: "done", value: true });
      }
      let lowKeys;
      let grant = null;
      if (m.cmd === "computer_input" && m.args?.confirmed !== true) {
        const { actionRisk } = await import("../vibe/computer-policy.js");
        lowKeys = (keys) => actionRisk({ action: "key", text: keys }) === "low";
        grant = (await invoke("computer_status")).grant;
      }
      const args = mayAsk(m.cmd, m.args, grant, lowKeys);
      if (!args) throw /* i18n-ignore: read by explain() */ `Command ${m.cmd} not allowed on window ${from}`;
      answer({ type: "done", value: await invoke(m.cmd, args) });
    } catch (e) {
      answer({ type: "failed", error: String(e?.message || e) });
    }
  };
  await invoke("native_door_open", { questions }).catch((e) => log.warn("platform", `Second windows cannot ask the main window: ${e?.message || e}`));
}

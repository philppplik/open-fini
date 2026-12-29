// What a refused native action means in plain words (pure: no DOM, no Tauri; tests/vibe/native-refusal.test.js).
// The desktop side answers a refused call with a raw text ("Command computer_status not allowed by ACL", "os error 5").
// Nobody can act on that, so it is read here once: what was refused, by whom, and the one thing that helps.
//
// Public API
//   explain(raw, { cmd, main }) → { code, by, app, raw } | null     null: not a refusal, the text says enough itself
//   class NativeRefusal extends Error { refusal, forAssistant }     message: the plain sentence (tm() translates it)
//   refusalText(refusal) → { title, text, by, fix, fixLabel }       translated, for a card or a message
//   refusalIn(text) → refusal | null                                finds the data again in the result of a tool call; null when it passes by itself
//   RAW                                                             texts a person must never see on their own
import { log } from "../core/log.js";
import { t, N_ } from "../i18n/index.js";

export const RAW = /not allowed by ACL|not allowed on window|^Command \S+ not (found|allowed)|can only be (driven|controlled) from the main window/i;

const BY = {
  openfini: N_("Refused by OpenFini"),
  you: N_("Refused by your own setting"),
  windows: N_("Refused by Windows"),
  macos: N_("Refused by macOS"),
  policy: N_("Refused by a rule of this computer"),
};
const FIX = {
  main: N_("Open the main window"),
  "show-main": N_("Open the main window"),
  update: N_("Check for updates"),
  computer: N_("Open the computer use settings"),
  mcp: N_("Open the MCP server settings"),
  files: N_("Open the local files settings"),
  "mac-screen": N_("Open System Settings"),
  "mac-accessibility": N_("Open System Settings"),
};

// code: [who, title, text, fix, may the assistant try again on its own]
const TEXT = {
  window: ["openfini", N_("This window may not do that"), N_("Only the main window of OpenFini may use the computer and run the MCP server. Go on in the main window."), "main"],
  "main-gone": ["openfini", N_("The main window is not there"), N_("This window asks the main window before it uses the computer or shows its settings. The main window is closed or busy. Open it, then try again."), "show-main"],
  build: ["openfini", N_("This version of OpenFini cannot do that"), N_("The desktop app does not know this step or does not allow it. That is a fault in OpenFini, not in your settings. A newer version may have the repair."), "update"],
  off: ["you", N_("Computer use is off"), N_("Turn on “Allow the assistant to use this computer” first."), "computer"],
  unsupported: ["openfini", N_("Not available on this system"), N_("Computer use works in the desktop app on Windows and macOS only."), null],
  declined: ["you", N_("You did not allow computer use"), N_("The assistant goes on without it. If you want it after all, start a session in the settings."), "computer"],
  asking: ["openfini", N_("A question is still open"), N_("OpenFini already asks for your permission in a system dialog. Answer it first; it may be behind another window."), null],
  "no-session": ["openfini", N_("No computer use session"), N_("There is no session, or its time is over. Start a new one in the settings."), "computer"],
  "view-only": ["you", N_("You allowed viewing only"), N_("The assistant may see the screen but not use the mouse and keyboard. To change that, stop the session and start one with control."), "computer"],
  paused: ["you", N_("Computer use is paused"), N_("You moved the mouse, pressed Esc or chose Pause. Press Resume when the assistant may go on."), "computer"],
  budget: ["openfini", N_("The session reached its limit"), N_("A session allows a limited number of actions. Start a new session to go on."), "computer"],
  busy: ["openfini", N_("Too many steps at once"), N_("OpenFini slows the assistant down so that you can follow. It goes on by itself."), null, true],
  own: ["openfini", N_("OpenFini does not operate itself"), N_("The assistant may never click in OpenFini's own windows, so that it cannot approve its own steps."), null, true],
  "deny-list": ["openfini", N_("“{app}” is protected"), N_("Password managers, security settings and the apps on your list are never shown or operated. You can change your own list in the settings."), "computer"],
  "allow-list": ["you", N_("“{app}” is not on your list"), N_("You chose which apps the assistant may operate, and this one is not among them. Add it to the list, or leave the list empty for every app."), "computer"],
  elevated: ["windows", N_("“{app}” runs as administrator"), N_("Windows does not let OpenFini use the mouse and keyboard there. Do this step yourself, or start the app without administrator rights."), null],
  "sign-in": ["openfini", N_("Sign-in and payment stay with you"), N_("The window in front looks like a sign-in or payment page. Enter these details yourself, then let the assistant go on."), null],
  "locked-screen": ["windows", N_("Windows does not let OpenFini reach the screen"), N_("This happens on the lock screen, while Windows asks for administrator rights, and in some remote sessions. Finish that first, then try again."), "computer"],
  "mac-screen": ["macos", N_("macOS does not allow screen recording yet"), N_("Switch OpenFini on under Privacy & Security ▸ Screen & System Audio Recording, then quit OpenFini and open it again."), "mac-screen"],
  "mac-accessibility": ["macos", N_("macOS does not allow mouse and keyboard yet"), N_("Switch OpenFini on under Privacy & Security ▸ Accessibility."), "mac-accessibility"],
  "folder-scope": ["you", N_("This folder is not shared"), N_("The assistant may only use folders you chose. Add the folder in the settings."), "files"],
  "folder-read": ["you", N_("This folder is shared for reading only"), N_("Allow writing for this folder in the settings if the assistant may change files there."), "files"],
  "folder-system": ["windows", N_("Windows refuses access to this place"), N_("The folder is protected, or belongs to another account or to Windows. Choose another folder, such as one in Documents. If “Controlled folder access” is on in Windows Security, allow OpenFini there."), "files"],
  "in-use": ["windows", N_("Another program uses this file"), N_("Close the file in the other program, then try again."), null, true],
  blocked: ["policy", N_("This computer does not allow that program"), N_("A rule of Windows or of your organization blocks it. Only the person who manages this computer can change that."), null],
  port: ["windows", N_("The port is taken"), N_("Another program uses the port of the MCP server, or Windows reserves it. Choose another port, or leave the field empty."), "mcp"],
};

const RULES = [
  [/The MCP server could not open port/i, "port"],
  [/os error (1260|4551|225|577)\b/i, "blocked"],
  [/os error (32|33)\b/i, "in-use"],
  [/os error 5\b|forbidden path/i, "folder-system"],
  [/There is no computer use session|session has ended/i, "no-session"],
  [/is view only|view-only session/i, "view-only"],
  [/is paused|use paused|was stopped or paused/i, "paused"],
  [/reached its limit of/i, "budget"],
  [/Too many screenshots|Actions are coming too fast|actions in a minute/i, "busy"],
  [/request is already waiting/i, "asking"],
  [/(just declined|declined or stopped) computer use/i, "declined"],
  [/Computer use is switched off/i, "off"],
  [/on Windows and macOS only/i, "unsupported"],
  [/That is an OpenFini window|OpenFini is in front, so/i, "own"],
  [/is on the deny list/i, "deny-list"],
  [/is not on the user's list of allowed apps/i, "allow-list"],
  [/runs with administrator rights/i, "elevated"],
  [/looks like a sign-in or payment page/i, "sign-in"],
  [/macOS has not allowed OpenFini to record/i, "mac-screen"],
  [/macOS has not allowed OpenFini to control/i, "mac-accessibility"],
  [/screen could not be captured \(.*System Settings/i, "mac-screen"],
  [/mouse and keyboard cannot be used \(.*System Settings/i, "mac-accessibility"],
  [/screen could not be captured|mouse could not be moved|mouse and keyboard cannot be used/i, "locked-screen"],
  [/outside the folders you granted|not inside a granted folder/i, "folder-scope"],
  [/granted for reading only/i, "folder-read"],
];

/** `main`: the call came from the main window, where a missing permission is a fault of the build. */
export function explain(raw, { cmd = "", main = true } = {}) {
  const text = String(raw?.message ?? raw ?? "");
  cmd ||= /Command ([\w:|]+) not /.exec(text)?.[1] || "";
  const make = (code) => ({ code, by: TEXT[code][0], app: /^“([^”]{1,120})” /.exec(text)?.[1] || "", cmd, raw: text.slice(0, 300) });
  if (RAW.test(text)) return make(main || /^Command \S+ not found/i.test(text) ? "build" : "window");
  const rule = RULES.find(([re]) => re.test(text));
  return rule ? make(rule[1]) : null;
}

export function refusalText(r) {
  const [by, title, text, fix] = TEXT[r.code];
  return { title: t(title, { app: r.app }), text: t(text), by: t(BY[by]), fix, fixLabel: fix ? t(FIX[fix]) : "" };
}

const MARK = "Refusal: ";
export class NativeRefusal extends Error {
  constructor(refusal) {
    const [by, title, text, , again] = TEXT[refusal.code];
    const detail = refusal.raw && !RAW.test(refusal.raw) ? `\nDetail: ${refusal.raw}` : "";
    const plain = title.replace("{app}", () => refusal.app);
    super(`${plain}. ${text}`);
    this.name = "NativeRefusal";
    this.refusal = refusal;
    const data = { code: refusal.code, by, ...(refusal.app ? { app: refusal.app } : {}), ...(refusal.cmd ? { step: refusal.cmd } : {}), retry: !!again };
    this.forAssistant = `Refused: ${this.message}${detail}\n${again ? /* i18n-ignore: for the assistant */ "Wait a moment or act differently, then continue." : /* i18n-ignore: for the assistant */ "Do not send this call again until the user has solved it. Tell them in one sentence, and continue with what works without it."}\n${MARK}${JSON.stringify(data)}`;
  }
}

/** Runs `call`; a refusal becomes a NativeRefusal, any other failure an Error with its text. */
export async function plainly(call, info) {
  try {
    return await call();
  } catch (e) {
    if (e instanceof NativeRefusal) throw e;
    const refusal = explain(e, info);
    if (refusal) log.warn("platform", `Refused (${refusal.code}): ${refusal.cmd || "?"}: ${refusal.raw}`);
    if (refusal) throw new NativeRefusal(refusal);
    throw e instanceof Error ? e : new Error(typeof e === "string" ? e : e?.message || String(e));
  }
}

export function refusalIn(text) {
  const m = /^Refusal: (\{.*\})$/m.exec(String(text || ""));
  if (!m) return null;
  try {
    const d = JSON.parse(m[1]);
    return Object.hasOwn(TEXT, d.code) && !TEXT[d.code][4] ? { code: d.code, by: TEXT[d.code][0], app: String(d.app || "").slice(0, 120), cmd: /^[\w:|]{1,60}$/.test(d.step) ? d.step : "" } : null;
  } catch {
    return null;
  }
}

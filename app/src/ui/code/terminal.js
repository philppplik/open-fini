// Terminal tab of the Code studio's bottom panel (lazy: loaded the first time the tab is shown). Holds the open shells
// (./terminal-view.js) and consoles without a shell (./terminal-console.js) in one header row: tabs appear with the
// second one, servers that are up as links to open them. Programs run in the desktop app's process host
// (src-tauri/src/proc.rs) once the person trusts the folder; the browser build says why there is no terminal.
// Docs: docs/code-studio.md ▸ "Terminal", docs/security.md ▸ "Programs and the terminal", ADR 0025 and 0037.
import { h, empty } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconButton } from "../controls.js";
import { showContextMenu } from "../menus.js";
import { localSources } from "../open-folder.js";
import { programsAvailable, findWorkspace, requestTrust, mayStart, call } from "../../platform/programs.js";
import { pickShell } from "./terminal-model.js";

const CONSOLE = { id: "console", label: N_("Console (no shell)") };

/** The folder the project was opened from (desktop), if it was opened in this session. */
function projectRoot(ws) {
  const src = localSources.get(ws.web);
  if (src?.kind !== "path") return null;
  return ws.app.openedFolders?.has(src.path) ? src.path : null;
}

/** @param {{ onHead: () => void }} o called when the header row (see `head`) has to be drawn again */
export function createTerminal(ws, { onHead = () => {} } = {}) {
  const { app } = ws;
  const notice = h("div.of-term-start");
  const views = h("div.of-term-views");
  const el = h("div.of-terms", notice, views);
  const tabs = []; // { view, label, ports: Map(port → exposed) }
  let active = null;
  let starting = false;
  let shells = null;

  // ------------------------------------------------------------ states without a terminal

  function say(icon, text, ...buttons) {
    empty(notice);
    notice.append(h("sl-icon", { name: icon, "aria-hidden": "true" }), h("span", text), ...buttons);
    notice.hidden = false;
  }
  const action = (label, run, variant = "default") => {
    const b = h("sl-button", { size: "small", variant }, label);
    b.addEventListener("click", run);
    return b;
  };

  /** The workspace of the project, or null after showing what is missing. */
  async function workspace() {
    if (!programsAvailable()) {
      say("info-circle", t("The terminal needs the OpenFini desktop app: a browser cannot start programs on your computer. Use the Console tab for the page's own output."));
      return null;
    }
    const root = projectRoot(ws);
    const w = root && (await findWorkspace(root));
    if (!w) {
      say("folder2-open", t("Commands run in the folder this project was opened from. Open the project folder with File ▸ Open Folder to use the terminal."), action(t("Open Folder…"), () => app.run("file.openFolder")));
      return null;
    }
    return { ...w, root };
  }

  /** Shows the right state; opens the first terminal by itself where programs are allowed. */
  async function show() {
    if (tabs.length) return select(active || tabs[0]);
    if (starting) return;
    try {
      const w = await workspace();
      if (!w || tabs.length) return;
      if (await mayStart(w)) return await open();
      say("shield-lock", t("Programs from this folder may not run yet."), action(t("Start terminal…"), () => open(), "primary"));
    } catch (err) {
      failed(err);
    }
  }
  const failed = (err) => say("exclamation-triangle", t("Failed: {error}", { error: String(err?.message || err) }), action(t("Try again"), () => open()));

  // ------------------------------------------------------------ tabs

  async function open(shellId = app.prefs.terminalShell) {
    if (starting) return;
    starting = true;
    try {
      const w = await workspace();
      if (!w) return;
      if (!(await mayStart(w)) && !(await requestTrust(w))) return;
      shells ||= await call("proc_shells");
      const shell = shellId === CONSOLE.id ? CONSOLE : pickShell(shells, shellId) || CONSOLE;
      const tab = { label: shell.label, ports: new Map() };
      const began = Date.now();
      const listeners = new Set(); // a port can be open on several addresses
      const onPort = ({ port, exposed, open: up }) => {
        listeners[up ? "add" : "delete"](`${port} ${exposed}`);
        if (listeners.has(`${port} true`) || listeners.has(`${port} false`)) tab.ports.set(port, listeners.has(`${port} true`));
        else tab.ports.delete(port);
        if (up && exposed) app.toast(t("Port {port} can be reached from other devices in your network.", { port }), "warning", 6000);
        onHead();
      };
      if (shell === CONSOLE) {
        const { createConsole } = await import("./terminal-console.js");
        tab.view = createConsole({ workspace: w.id, root: w.root, onPort, onChange: () => (tab.view.busy || (listeners.clear(), tab.ports.clear()), onHead()) });
      } else {
        const { createTerminalView } = await import("./terminal-view.js");
        tab.view = await createTerminalView({
          workspace: w.id,
          shell,
          onPort,
          onEnd: (end) => {
            if (end.reason === "ended" && end.code && Date.now() - began < 2000) app.toast(t("The shell ended right away with exit code {code}.", { code: end.code }), "warning", 6000);
            close(tab);
          },
          hasFile: (path) => !!fileOf(path, w.root),
          openFile: (l) => openAt(fileOf(l.path, w.root), l.line, l.col),
          openLink: (url) => import("../links.js").then((m) => m.openLink(url, { app })),
          confirmPaste: async (text) => (await import("../dialogs.js")).confirmDialog({ title: t("Paste several lines?"), message: t("The shell runs pasted lines at once:\n\n{text}", { text: text.length > 600 ? `${text.slice(0, 600)}…` : text }), ok: t("Paste") }),
        });
      }
      tabs.push(tab);
      notice.hidden = true;
      views.append(tab.view.el);
      select(tab);
      try {
        await tab.view.start?.();
      } catch (err) {
        close(tab);
        throw err;
      }
      app.setPref("terminalShell", shell.id);
      onHead();
    } catch (err) {
      failed(err);
    } finally {
      starting = false;
    }
  }

  function select(tab) {
    active = tab;
    for (const x of tabs) x.view.el.hidden = x !== tab;
    onHead();
    requestAnimationFrame(() => active === tab && tab.view.focus());
  }

  function close(tab) {
    const i = tabs.indexOf(tab);
    if (i < 0) return;
    tabs.splice(i, 1);
    tab.view.dispose();
    tab.view.el.remove();
    if (active === tab) active = null;
    if (tabs.length) select(active || tabs[Math.min(i, tabs.length - 1)]);
    else {
      say("terminal", t("No terminal is open."), action(t("New terminal"), () => open(), "primary"));
      onHead();
    }
  }

  // ------------------------------------------------------------ files in the output

  function fileOf(path, root) {
    const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
    const rel = path.toLowerCase().startsWith(`${r.toLowerCase()}/`) ? path.slice(r.length + 1) : path.replace(/^\.\//, "");
    return ws.web.text(rel) != null ? rel : null;
  }
  function openAt(path, line, col) {
    if (!path) return;
    const lines = (ws.web.text(path) || "").split("\n");
    const from = lines.slice(0, line - 1).reduce((n, s) => n + s.length + 1, 0) + Math.min(col - 1, lines[line - 1]?.length || 0);
    ws.openFile(path, { focus: true, from, to: from, keepPage: true });
  }

  // ------------------------------------------------------------ header row

  async function shellMenu(e, b) {
    const r = b.getBoundingClientRect();
    try {
      shells ||= await call("proc_shells");
    } catch (err) {
      return failed(err);
    }
    showContextMenu(app, r.left, r.bottom + 4, [
      ...[...shells, CONSOLE].map((s) => ({ label: s === CONSOLE ? t(CONSOLE.label) : s.label, run: () => open(s.id) })),
      "-",
      { label: t("Security settings…"), run: () => import("../settings-dialog.js").then((m) => m.settingsDialog(app, "security")) },
    ], { label: t("New terminal") });
  }

  /** Fills the header: `left` gets the tabs (from the second on) and running servers, `right` the buttons. */
  function head(left, right) {
    empty(left);
    empty(right);
    if (tabs.length > 1) {
      left.append(h("div.of-term-tabs", { role: "tablist", "aria-label": t("Terminals") }, tabs.map((x) => {
        const name = x.label === CONSOLE.label ? t(CONSOLE.label) : x.label;
        const b = h("button.of-term-tab", { type: "button", role: "tab", "aria-selected": String(x === active) }, name);
        b.addEventListener("click", () => select(x));
        return b;
      })));
    }
    for (const [port, exposed] of active?.ports || []) {
      const b = h("button.of-term-port", { type: "button", class: exposed ? "exposed" : "", "data-tip": exposed ? t("Open in the browser. Other devices in your network can reach it too.") : t("Open in the browser") }, t("localhost:{port}", { port }), h("sl-icon", { name: "box-arrow-up-right" }));
      b.addEventListener("click", () => import("../links.js").then((m) => m.openLink(`http://localhost:${port}/`, { app, confirmed: true })));
      left.append(b);
    }
    if (!programsAvailable()) return;
    if (active?.view.find) right.append(iconButton({ icon: "search", label: "Find in terminal", onClick: () => active?.view.find() }));
    if (active) right.append(iconButton({ icon: "trash3", label: "Clear terminal", onClick: () => active?.view.clear() }));
    right.append(iconButton({ icon: "plus-lg", label: "New terminal", onClick: shellMenu }));
    if (active) right.append(iconButton({ icon: "x-lg", label: "Close terminal and end its programs", onClick: () => active && close(active) }));
  }

  return { el, show, head, open };
}

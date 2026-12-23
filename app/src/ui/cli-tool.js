// Settings ▸ Command line (desktop app only): whether a terminal finds `ofini` and `openfini`, with install, repair and
// remove. The work is done by the program that ships with the app (`ofini setup`, cli/native/src/setup.rs) through
// src-tauri/src/clitool.rs; this pane shows its answer.
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { button } from "./controls.js";
import { confirmDialog } from "./dialogs.js";
import { iconEl } from "./toolbox.js";

const invoke = (action) => window.__TAURI__.core.invoke("cli_setup", { action });

/** What a state means and what the user can do about it. Pure (tests/ui/cli-tool.test.js). */
export function describe(s) {
  if (!s || s.state === "portable") return { ok: false, text: N_("This copy of OpenFini has no command line tool. The installers from the release page include it."), actions: [] };
  const package_ = s.method === "msi" || s.state === "managed"; // an administrator or the package manager owns the files
  if (package_ && (s.state === "installed" || s.state === "managed")) return { ok: true, text: N_("Installed together with OpenFini."), actions: [] };
  if (package_) return { ok: false, text: N_("The installation is incomplete. Run the OpenFini installer again to repair it."), actions: [] };
  switch (s.state) {
    case "installed":
      return s.onPath
        ? { ok: true, text: N_("Installed. Open a new terminal and type “ofini help”."), actions: ["repair", "remove"] }
        : { ok: false, text: N_("Installed, but its folder is not on your PATH. Add it in the settings of your shell, or type the full path."), actions: ["repair", "remove"] };
    case "missing":
      return { ok: false, text: N_("Not installed yet. Install it to use OpenFini from a terminal and with coding agents."), actions: ["install"] };
    case "move":
      return { ok: false, text: N_("Move OpenFini to the Applications folder and start it from there. Then you can install the command line tool."), actions: [] };
    case "outdated":
      return { ok: false, text: N_("From another version of OpenFini. Repair brings it up to date."), actions: ["repair", "remove"] };
    case "conflict":
      return { ok: false, text: N_("Another program already uses one of these names, so OpenFini leaves it alone. Remove or rename it first."), actions: [] };
    default:
      return { ok: false, text: N_("The installation is incomplete."), actions: ["repair", "remove"] };
  }
}

const LABELS = { install: N_("Install command line tool"), repair: N_("Repair"), remove: N_("Remove") };

const row = (label, hint, ctl = null) => h("div.of-set__row", h("div", h("div.of-set__label", label), hint ? h("div.of-set__hint", hint) : null), ctl ? h("div.of-set__ctl", ctl) : null);

/** The pane; it fills in when the program has answered. */
export function cliPane(app) {
  const host = h("div", { "aria-live": "polite" }, h("p.of-hint", t("Checking…")));

  const act = async (action) => {
    if (action === "remove" && !(await confirmDialog({ title: t("Remove the command line tool"), message: t("Terminals and coding agents can no longer run ofini and openfini. The OpenFini app itself stays. You can install the commands again here."), ok: t("Remove"), danger: true }))) return;
    for (const b of host.querySelectorAll("sl-button, button")) b.disabled = true;
    try {
      const s = await invoke(action);
      if (s?.error && s.error.code !== "cancelled") app.toast(t("That did not work: {message}", { message: s.error.message }), "danger", 8000);
      show(s);
    } catch (err) {
      app.toast(t("That did not work: {message}", { message: err?.message || String(err) }), "danger", 8000);
      load();
    }
  };

  function show(s) {
    const d = describe(s);
    const rows = [row(h("span", iconEl(d.ok ? "check-circle" : "info-circle"), " ", t("Status")), t(d.text), d.actions.length ? h("div", { style: "display:flex;gap:8px" }, ...d.actions.map((a) => button(LABELS[a], () => act(a), { variant: a === "install" ? "primary" : "default" }))) : null)];
    if (s && s.state !== "portable") {
      rows.push(row(t("Version"), s.version));
      if (s.state !== "missing" && s.state !== "move") rows.push(row(t("Location"), s.commands.map((c) => h("div", c.path))));
      if (s.other) rows.push(row(t("Another ofini comes first"), t("A terminal finds this one before it: {path}", { path: s.other })));
    }
    host.replaceChildren(h("div.of-set__group", rows), h("div.of-set__group",
      row(t("What it does"), t("ofini creates, converts, checks and exports files without opening a window. openfini does the same, and opens the app when you give it a file or nothing at all.")),
      row(t("Coding agents"), t("Claude Code, Codex, Cursor and OpenCode can use your designs through “ofini mcp”. Settings ▸ Artificial intelligence ▸ MCP server has the details."))));
  }

  const load = () => invoke("status").then(show, () => show(null));
  if (platform.isDesktop) load();
  else show(null);
  return host;
}

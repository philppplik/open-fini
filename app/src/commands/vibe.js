// Vibe Studio commands (the workspace itself is loaded lazily; these only act once it exists).
import { t, N_ } from "../i18n/index.js";
export function registerVibeCommands(app) {
  const vibe = () => app.vibe;
  const live = (a) => a.studio === "vibe" && !!a.vibe?.vs?.chat;
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, studios: ["vibe"], enabled: live, ...extra });
  def("vibe.newChat", "New Chat", () => vibe().session.newChat(), { shortcut: "Mod+Alt+N", icon: "pencil-square" });
  def("vibe.undoRun", "Undo Last AI Run", () => import("../ui/vibe/undo-ui.js").then((m) => m.undoRuns(app, vibe().session)), { enabled: (a) => live(a) && !a.vibe.session.running && a.vibe.session.runs.length > 0, icon: "arrow-counterclockwise" });
  def("vibe.stop", "Stop", () => vibe().session.abort(), { shortcut: "Escape", enabled: (a) => live(a) && a.vibe.session.running });
  // voice control (vibe/voice-control.js, loaded on first use; docs/vibe-voice.md)
  const voice = (opts) => (a) => import("../vibe/voice-control.js").then((m) => m.openVoice(a, opts));
  app.registerCommand("voice.talk", { label: "Talk to OpenFini", icon: "mic", shortcut: "Mod+Alt+V", run: voice() });
  app.registerCommand("voice.dictate", { label: "Dictate into a Text Field", icon: "input-cursor-text", run: voice({ dictate: true }) });
  app.registerCommand("voice.close", { label: "Close Voice Control", icon: "x-lg", enabled: (a) => !!a.voice, run: (a) => a.voice.close() });
  // global kill switch: every chat, quick action and sub-agent (works in every studio)
  app.registerCommand("vibe.stopAll", { label: "Stop All AI Tasks", icon: "stop-fill", run: (a) => a.toast(t("Stopped {n, plural, one {# AI task} other {# AI tasks}}.", { n: a.vibeHub?.stopAll() || 0 }), "primary", 1600), enabled: (a) => !!a.vibeHub?.running.length });
  for (const [id, label] of [["canvas", "Canvas"], ["activity", "Activity"], ["models", N_("Models and Connections")], ["tools", N_("Tools and MCP")], ["skills", "Skills"], ["knowledge", N_("Knowledge and Memory")]]) {
    def(`vibe.tab${id[0].toUpperCase()}${id.slice(1)}`, () => t("Show {label}", { label: t(label) }), () => vibe().vs.openTab(id));
  }
}

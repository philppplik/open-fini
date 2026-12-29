// Settings ▸ Artificial intelligence: hosts the Vibe panels that used to be side-panel tabs (Models, Tools and MCP,
// Skills, Knowledge, Memory), one per page of the settings (ui/settings-nav.js ▸ PAGES). The panel factories are reused unchanged; they get a
// `vs`-like object that works even before Vibe Studio was opened (the hub is created on demand).
//
// Public API
//   aiSettingsPanel(app, tab) → HTMLElement
//   AI_TABS                                     the ids of the panels
//   openLocalModels(app)                        … at "Private AI on this device"
//   openAiSettings(app, tab)                    opens Settings at Artificial intelligence ▸ tab
// Invariants: one panel instance per tab and app (they subscribe to vibeStore once); remounting just moves the element.
import { h } from "../../core/util.js";
import { t, tm } from "../../i18n/index.js";
import { vibeStore } from "../../vibe/store.js";
import { getVibeHub } from "../../vibe/hub.js";

export const AI_TABS = ["models", "local", "tools", "web", "terminal", "files", "computer", "mcp", "skills", "knowledge", "memory", "voice", "logging"].map((id) => ({ id }));

const LOADERS = {
  models: () => import("./panel-models.js").then((m) => m.createModelsPanel),
  local: () => import("./local-models-ui.js").then((m) => (vs) => ({ el: m.createLocalModels(vs) })),
  tools: () => import("./panel-tools.js").then((m) => m.createToolsPanel),
  web: () => import("./panel-web.js").then((m) => m.createWebPanel),
  terminal: () => import("./panel-terminal.js").then((m) => m.createTerminalPanel),
  files: () => import("./panel-files.js").then((m) => m.createFilesPanel),
  computer: () => import("./panel-computer.js").then((m) => m.createComputerPanel),
  mcp: () => import("./settings-mcp-server.js").then((m) => m.createMcpServerPanel),
  skills: () => import("./panel-skills.js").then((m) => m.createSkillsPanel),
  knowledge: () => import("./panel-knowledge.js").then((m) => m.createKnowledgePanel),
  memory: () => import("./panel-memory.js").then((m) => m.createMemoryPanel),
  voice: () => import("./panel-voice.js").then((m) => m.createVoicePanel),
  logging: () => import("./panel-ailog.js").then((m) => m.createLogPanel),
};

const MAIN_ONLY = new Set(["computer", "mcp"]); // the native side takes their commands from the main window only
const cache = new WeakMap(); // app → { panels: Map, vs }

/** Opens Settings ▸ Artificial intelligence at one page. */
export function openAiSettings(app, tab = "models") {
  app.emit("dialog", { id: "preferences", section: "ai", tab });
}

/** Opens the settings at "Private AI on this device" (local-models-ui.js). */
export const openLocalModels = (app) => openAiSettings(app, "local");

/** Resolves once Vibe Studio's chat exists (opening the studio when needed). */
export async function whenChat(app) {
  if (app.studio !== "vibe") app.setStudio("vibe");
  for (let i = 0; i < 100 && !app.vibe?.vs?.chat; i++) await new Promise((r) => setTimeout(r, 30));
  return app.vibe?.vs?.chat || null;
}

function settingsVs(app) {
  const hub = getVibeHub(app);
  const closeSettings = () => document.querySelector("sl-dialog.of-settings")?.hide();
  return {
    app,
    hub,
    session: hub.view,
    get chat() {
      return app.vibe?.vs?.chat || null;
    },
    openTab(id) {
      closeSettings();
      whenChat(app).then(() => app.vibe?.vs?.openTab(id));
    },
    skills: () => hub.view.ctx?.skills || [],
  };
}

/** One panel; it is shown in place of "Loading…" as soon as it is there. */
export function aiSettingsPanel(app, tab) {
  let st = cache.get(app);
  if (!st) cache.set(app, (st = { panels: new Map(), vs: null }));
  const root = h("div.of-vset", h("div.of-empty", t("Loading…")));
  (async () => {
    try {
      await vibeStore.load();
      if (MAIN_ONLY.has(tab) && globalThis.window?.__TAURI__ && !(await import("../../platform/native-door.js")).isMainWindow()) {
        root.replaceChildren((await import("./native-help.js")).sideWindowCard(app, tab));
        return;
      }
      st.vs ||= settingsVs(app);
      if (!st.panels.has(tab)) st.panels.set(tab, (await LOADERS[tab]())(st.vs));
      const p = st.panels.get(tab);
      root.replaceChildren(p.el);
      p.show?.();
    } catch (err) {
      root.replaceChildren(h("div.of-empty", tm(err?.message || String(err))));
    }
  })();
  return root;
}

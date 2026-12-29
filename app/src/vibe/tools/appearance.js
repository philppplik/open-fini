// Tools for appearance and help: color themes, tours and the command list. They never run commands on the user's
// behalf (there is deliberately no generic "run_command"): the assistant can only tell the user what exists.
import { tool, S } from "./helpers.js";
import { listThemes, getTheme } from "../../ui/themes.js";
import { ACCENTS } from "../../ui/appearance.js";
import { SURFACE_STYLES, STYLE_DEFS } from "../../ui/glass.js";
import { rankCommands } from "../../ui/command-search.js";
import { TOURS } from "../../ui/tour-steps.js";

/** What the assistant is told; the guide itself is ui/guide. */
function showMe(app, input, { answerFor }, { startGuide }) {
  const { guide, dropped = [], near = [] } = answerFor(app, input);
  if (!guide) {
    return { ok: false, found: false, near: near.map((x) => ({ control: x.id, label: x.label })), ...(dropped.length && { doNotExist: dropped }), note: "Nothing is shown. Tell the person that there is no guide for this and that Ctrl+K searches all commands. Do not guess. If controls of `near` really do it, call show_me again with the question and steps: [{ control: \"cmd:…\", say: \"one short sentence in the person's language\" }]." };
  }
  startGuide(app, guide);
  return { ok: true, showing: guide.title, steps: guide.steps.length, ...(dropped.length && { leftOut: dropped, note: "These controls do not exist, so their steps were left out: say so." }), hint: "The pointer leads the person now; they click by themselves. Answer with one short sentence and do nothing else." };
}

export function appearanceTools(app) {
  const state = () => ({
    theme: app.prefs.themeId || "default",
    mode: app.prefs.theme,
    accent: app.prefs.accent === "custom" ? app.prefs.accentCustom : app.prefs.accent || "violet",
    highContrast: !!app.prefs.highContrast,
    surface: SURFACE_STYLES.includes(app.prefs.surfaceStyle) ? app.prefs.surfaceStyle : "solid",
  });
  return [
    tool("list_themes", "Lists the color themes of the interface (each has a light and a dark variant), the available accent colors, the surface styles (solid, glass, sea glass) and what is currently selected. Call before set_theme.", {}, [], () => ({
      themes: listThemes().map((t) => ({ id: t.id, name: t.name, group: t.group, description: t.description })),
      accents: ACCENTS.map((a) => ({ id: a.id, label: a.label, color: a.color })),
      modes: ["dark", "light", "auto"],
      surfaces: SURFACE_STYLES.map((id) => ({ id, name: STYLE_DEFS[id].name, description: STYLE_DEFS[id].description })),
      current: state(),
    }), { readOnly: true }),

    tool("set_theme", "Changes how OpenFini itself looks: color theme, dark/light/auto mode, accent color and surface style (solid, glass, sea). Only affects the interface, never the document. Omit what should stay unchanged.", {
      theme: S.str("Theme id from list_themes"),
      mode: S.str("dark, light or auto (follow the system)", { enum: ["dark", "light", "auto"] }),
      surface: S.str("Surface style of the panels: solid (default), glass (frosted) or sea (matte, tinted by the accent). Blur switches off automatically in Low-power mode and High contrast.", { enum: SURFACE_STYLES }),
      seaTint: S.str("Sea glass tint: accent (follow the accent, default), teal (classic) or a hue 0-359 as a number string, e.g. \"210\".", { }),
      accent: S.str("An accent id from list_themes (use \"violet\" for the theme's own accent) or a #rrggbb color"),
    }, [], (a) => {
      if (a.theme == null && a.mode == null && a.accent == null && a.surface == null && a.seaTint == null) throw new Error("Pass at least one of theme, mode, accent, surface or seaTint.");
      if (a.surface != null) {
        if (!SURFACE_STYLES.includes(a.surface)) throw new Error(`Unknown surface “${a.surface}”. Use one of ${SURFACE_STYLES.join(", ")}.`);
        app.setPref("surfaceStyle", a.surface);
      }
      if (a.seaTint != null) {
        const v = String(a.seaTint).trim().toLowerCase();
        if (v === "accent" || v === "teal") app.setPref("seaTint", v);
        else if (/^\d{1,3}$/.test(v) && Number(v) <= 359) {
          app.setPref("seaHue", Number(v));
          app.setPref("seaTint", "custom");
        } else throw new Error("seaTint must be accent, teal or a hue 0-359.");
      }
      if (a.theme != null) {
        if (!getTheme(a.theme)) throw new Error(`Unknown theme “${a.theme}”. Available: ${listThemes().map((t) => t.id).join(", ")}.`);
        app.setPref("themeId", a.theme);
      }
      if (a.mode != null) app.setPref("theme", a.mode);
      if (a.accent != null) {
        if (/^#[0-9a-f]{6}$/i.test(a.accent)) {
          app.setPref("accentCustom", a.accent);
          app.setPref("accent", "custom");
        } else if (ACCENTS.some((x) => x.id === a.accent)) app.setPref("accent", a.accent);
        else throw new Error(`Unknown accent “${a.accent}”. Use one of ${ACCENTS.map((x) => x.id).join(", ")} or a #rrggbb color.`);
      }
      return { ok: true, current: state() };
    }),

    tool("start_tour", "Opens a guided tour of the interface for the user (coach marks on the real buttons and panels). Use it when the user is new or asks where something is.", {
      tour: S.str("welcome (the interface), or the studio to tour: vector, pixel, layout, code, vibe. Default: the current studio.", { enum: Object.keys(TOURS) }),
    }, [], async (a) => {
      const key = a.tour || (TOURS[app.studio] ? app.studio : "welcome");
      if (!TOURS[key]) throw new Error(`Unknown tour “${key}”. Available: ${Object.keys(TOURS).join(", ")}.`);
      const m = await import("../../ui/onboarding.js");
      m.runTour(app, key); // runs in the background; the user steps through it
      return { ok: true, tour: key, note: "The tour is now showing. The user can skip it with Esc." };
    }, { readOnly: true }),

    tool("show_me", "For \"How do I …?\" and \"Where is …?\": a pointer leads the person through the interface, they click.", {
      question: S.str("Their question"),
      steps: { type: "array", description: "Only when its answer asks for them" },
    }, ["question"], async (a) => showMe(app, a, await import("../../ui/guide/ask.js"), await import("../../ui/guide/show.js")), { readOnly: true, keywords: ["how do I", "where is", "show me how", "explain the interface", "wie geht", "wo ist", "zeig mir"] }),

    tool("list_commands", "Lists the commands of OpenFini that can run right now with their keyboard shortcuts, optionally filtered by a search phrase. Use it to tell users what exists and how to reach it (menu, shortcut, or Ctrl+K command palette). You cannot run them yourself.", {
      query: S.str("Search phrase, for example \"export\" or \"align\""),
      limit: S.num("Maximum number of results (default 25)", { minimum: 1, maximum: 100 }),
    }, [], async (a) => {
      const { paletteEntries } = await import("../../ui/command-palette.js");
      const ranked = rankCommands(paletteEntries(app), a.query || "", { studio: app.studio, recent: app.prefs.recentCommands || [], limit: Math.min(100, a.limit || 25) });
      return { studio: app.studio, commands: ranked.map((c) => ({ id: c.id, label: c.label, section: c.section, shortcut: c.shortcut || null })), note: "The user can press Ctrl+K (Cmd+K on macOS) or F1 to search and run any command." };
    }, { readOnly: true }),
  ];
}

// Settings: one dialog for every studio. A sidebar of sections on the left, the open section on the right.
// The schema below drives the controls; every entry maps to a real preference (core/app.js defaultPrefs).
import { h, empty, formatBytes } from "../core/util.js";
import { isDialogOpen, openDialog, confirmDialog, shortcutsContent } from "./dialogs.js";
import { segmented, numField, button } from "./controls.js";
import { iconEl } from "./toolbox.js";
import { ACCENTS } from "./appearance.js";
import { themeGallery } from "./theme-gallery.js";
import { surfaceGallery } from "./surface-gallery.js";
import { platform } from "../platform/index.js";
import { FILE_TYPES, defaultAppsInstructions } from "../platform/file-types.js";
import { kvGet, kvDelete, getRecents, clearSession } from "../core/storage.js";
import { securitySection, troubleshootingSection } from "./security-center.js";
import { collabSection } from "./collab/settings-section.js";
import { openLink } from "./links.js";
import { updateRows } from "./update-check.js";
import { withCustomization, resetButton, sectionResetButton } from "./customize/sections.js";
import { studiosSettings } from "./studio-settings.js";
import { groupSections, settingsPages, resolvePage, searchIndex, searchSettings } from "./settings-nav.js";
import { t, detected } from "../i18n/index.js";
import { usableKinds } from "../catalog/kinds.js";
import { LOCALES, localeInfo } from "../i18n/locales.js";

// Schema texts are English source strings (extracted by scripts/i18n-extract.mjs, see IMPLICIT there) and are translated
// when the dialog renders, so a language switch re-renders them. Dynamic texts use t() directly.
const tr = (s) => (typeof s === "string" && s ? t(s) : s);

const sw = (key, label, hint, extra = {}) => ({ type: "switch", key, label, hint, ...extra });
const seg = (key, label, options, hint, extra = {}) => ({ type: "segmented", key, label, options, hint, ...extra });
const num = (key, label, min, max, step, unit, hint) => ({ type: "number", key, label, min, max, step, unit, hint });

/** Sections of the settings dialog. `keywords` feed the search box. */
export function settingsSections(app) {
  return withCustomization(app, [
    {
      id: "general",
      label: "General",
      icon: "sliders",
      lead: "How OpenFini starts, saves and closes.",
      keywords: "startup restore session autosave save close confirm language",
      groups: [
        {
          title: "Start-up",
          items: [
            sw("restoreSession", "Restore my last session", "Reopen the documents you had open when you quit, from the copy autosaved on this device."),
            sw("launchScreen", "Show launch screen", "Shows the OpenFini card with a progress bar while the app starts. Off: the window appears right away and fills in as it loads. Takes effect at the next start."),
            sw("showWelcome", "Show the welcome window at start", "It appears when nothing is restored and no file was opened. You can always open it from the OpenFini menu."),
            { type: "select", key: "emptyStart", label: "When nothing is open", hint: "What you see at start instead of the welcome window.", when: () => app.prefs.showWelcome === false, options: () => [{ value: "", label: t("Empty workspace") }, ...usableKinds(app.prefs).filter((k) => k.id !== "vibe").map((k) => ({ value: k.id, label: t("Empty {kind}", { kind: t(k.short) }) }))] },
            sw("showRecent", "Show recent files", "Lists the files you opened or saved lately. They are only a shortcut list; nothing leaves this device."),
            num("recentLimit", "Number of recent files to remember", 0, 50, 1, "", "0 turns the list off and removes the stored copies. Lowering it trims the list now."),
            sw("recentPictures", "Small pictures of recent files", "OpenFini draws them on this device from what you open and save. They show what is in your files, stay on this device, and are encrypted while the app lock is on. Off: the stored pictures are deleted."),
            { type: "language" },
            { type: "segmented", key: "sheetLanguage", label: "Number and function language", hint: "How spreadsheets write numbers, dates and functions: 3.5 and =SUM(A1,B1) or 3,5 and =SUMME(A1;B1). Files are the same either way.", options: [{ value: "auto", label: "Automatic: like the app", text: "Automatic" }, { value: "en", label: "English", text: "English" }, { value: "de", label: "German", text: "German" }] },
          ],
        },
        {
          title: "Saving",
          items: [
            sw("autosave", "Autosave to this device", "Keeps a recovery copy of every open document in this browser or app profile. It never replaces your file."),
            { ...num("autosaveSeconds", "Autosave delay", 2, 120, 1, "s", "How long after your last change the recovery copy is written."), when: () => app.prefs.autosave },
            sw("confirmClose", "Ask before closing unsaved documents", "Turn this off only if you rely on autosave and Save All."),
            sw("saveOriginalFormat", "Save opened files in their original format when possible", "A .txt, .md or .docx you opened with File ▸ Open is saved as the same kind of file. When your edits need more than that format can hold, OpenFini asks before switching to .ofini. Off: Save always writes .ofini."),
          ],
        },
        {
          title: "Files",
          items: [
            { type: "action", label: "Save all documents", hint: "Writes every open document with unsaved changes.", button: "Save All", run: () => app.run("file.saveAll") },
            { type: "action", label: "Open a folder", hint: "Opens a whole project folder: a website becomes a Code studio project, design files open as documents.", button: "Open Folder…", run: () => app.run("file.openFolder") },
          ],
        },
        {
          title: "Open with OpenFini",
          items: [
            { type: "info", label: "File types", text: t("OpenFini can open {types} from your system's Open with menu{where}.", { types: FILE_TYPES.flatMap((ft) => ft.ext.map((e) => "." + e)).join(" "), where: platform.isDesktop ? t(" (offered by the installer; .ofini and .ofext open on double click, other types are never taken over)") : t(" once it is installed as an app in a Chromium based browser") }) },
            { type: "info", label: "Make OpenFini the default", text: defaultAppsInstructions(platform.os) },
          ],
        },
      ],
    },
    {
      id: "studios",
      label: "Studios",
      icon: "layout-three-columns",
      lead: "Choose which studios the header shows (up to five) and their order. The rest stay in the More menu.",
      keywords: "studios header more order reorder visible show hide vector pixel layout code vibe office shortcut alt tab switch follow document",
      groups: [
        {
          title: "Tabs",
          items: [sw("studioFollowsTab", "Switch studio with the active tab", "Each document tab remembers the studio you last used it in. Clicking the tab brings that studio back, for example the Code studio for a website and the Pixel studio for a photo. Off: the studio only changes when you choose one.")],
        },
      ],
      custom: () => studiosSettings(app),
    },
    {
      id: "appearance",
      label: "Appearance",
      icon: "palette",
      lead: "Theme, color and density of the interface in every studio.",
      keywords: "theme dark light color accent density compact scale zoom size glass blur transparency frosted sea background surface window material mica acrylic vibrancy opacity desktop",
      groups: [
        {
          title: "Theme",
          items: [
            seg("theme", "Mode", [{ value: "dark", label: "Dark", text: "Dark" }, { value: "light", label: "Light", text: "Light" }, { value: "auto", label: "Match system", text: "System" }], "Every color theme has a dark and a light variant."),
            { type: "accent", label: "Accent color", hint: "Overrides the accent of the theme. The first swatch uses the theme's own accent." },
          ],
        },
        { title: "Color theme", items: [{ type: "themes" }] },
        { title: "Surface style", items: [{ type: "surfaces" }] },
        {
          title: "Layout",
          items: [
            seg("density", "Density", [{ value: "compact", label: "Compact", text: "Compact" }, { value: "default", label: "Default", text: "Default" }, { value: "spacious", label: "Spacious", text: "Spacious" }], "Height of the header, tabs, context bar and status bar."),
            num("uiScale", "Interface scale", 80, 160, 5, "%", "Makes the whole interface larger or smaller. The canvas zoom is separate."),
          ],
        },
      ],
    },
    {
      id: "accessibility",
      label: "Accessibility",
      icon: "universal-access",
      lead: "Make OpenFini easier to see, read and use.",
      keywords: "contrast motion animation focus tooltips hints large text keyboard screen reader",
      groups: [
        {
          title: "Vision",
          items: [
            sw("highContrast", "High contrast", "Stronger borders and text colors in every studio."),
            num("uiScale", "Interface scale", 80, 160, 5, "%", "Larger controls and text. 125% is a good start for high-resolution displays."),
          ],
        },
        {
          title: "Motion and focus",
          items: [
            seg("reduceMotion", "Reduce motion", [{ value: "auto", label: "Follow the system", text: "System" }, { value: "on", label: "Always reduce", text: "On" }, { value: "off", label: "Never reduce", text: "Off" }], "Turns off transitions and animations."),
            sw("focusRings", "Always show focus outlines", "Draws a clear outline around the control you reach with the keyboard."),
            sw("showHints", "Show tooltips", "Names and shortcuts when you hover over a tool or button."),
          ],
        },
        {
          title: "Assistive technology",
          items: [{ type: "info", label: "Screen readers", text: "Menus, dialogs, panels and the code editor are keyboard operable and labeled. The drawing canvas itself is pointer-driven: use the Layers panel, the Navigator in the Code studio and the Settings panel for keyboard-only work. See docs/roadmap.md for the known gaps." }],
        },
      ],
    },
    {
      id: "onboarding",
      label: "Onboarding and help",
      icon: "mortarboard",
      lead: "Tours, hints and the command palette.",
      keywords: "tour welcome hints tips tutorial help whats new command palette reset",
      groups: [
        {
          title: "Tours and hints",
          items: [
            sw("tours", "Offer tours", "Shows a small invitation the first time you start OpenFini and the first time you open each studio."),
            sw("contextHints", "Show hints in empty panels", "Short explanations where a panel has nothing to show yet."),
            { type: "action", label: "Welcome tour", hint: "A one-minute walk through the interface.", button: "Take the tour", run: () => app.run("help.tour") },
            { type: "action", label: "Studio tour", hint: "A short tour of the studio you are in.", button: "Tour this studio", run: () => app.run("help.studioTour") },
            { type: "action", label: "Reset tours", hint: "Makes every tour and the What's new notice appear again.", button: "Reset", run: () => app.run("help.resetTours") },
          ],
        },
        {
          title: "Finding things",
          items: [
            { type: "info", label: "Command palette", text: "Press Ctrl+K (Cmd+K on macOS) or F1 to search every command. Shift+F1 turns on What's this?: click anything to see what it does." },
            { type: "action", label: "What's new", hint: "Highlights of this version.", button: "Show", run: () => app.run("help.whatsNew") },
          ],
        },
      ],
    },
    {
      id: "canvas",
      label: "Canvas and editing",
      icon: "bounding-box",
      lead: "Behavior of the Vector, Pixel and Layout canvases.",
      keywords: "rulers clip content history undo memory low power performance",
      groups: [
        {
          title: "Canvas",
          items: [
            sw("rulers", "Show rulers", "Rulers along the canvas edges; drag from them to make guides."),
            sw("toolPill", "Show the tool pill", "A small pill at the bottom of the canvas with the actions of the current state: Deselect and Invert for a selection, Apply and Cancel for crop, Finish for a path."),
            { type: "segmented", key: "clipContent", label: "Clip content to the page", hint: "Whether artwork outside the page is hidden. Automatic follows the studio: shown in Vector, clipped in Pixel and Layout.", options: [{ value: "auto", label: "Automatic", text: "Auto" }, { value: "on", label: "Always clip", text: "On" }, { value: "off", label: "Never clip", text: "Off" }], get: () => (app.prefs.clipContent == null ? "auto" : app.prefs.clipContent ? "on" : "off"), set: (v) => app.setPref("clipContent", v === "auto" ? null : v === "on") },
          ],
        },
        {
          title: "Performance",
          items: [
            seg("lowPower", "Low-power mode", [{ value: "auto", label: "Detect automatically", text: "Auto" }, { value: "on", label: "Always on", text: "On" }, { value: "off", label: "Always off", text: "Off" }], "Renders at standard resolution, skips shadows and live effect previews while dragging, and keeps less undo history. Ideal for older devices."),
            num("historyMB", "Undo history memory", 8, 1024, 8, "MB", "Older steps are dropped when the history grows beyond this."),
          ],
        },
      ],
    },
    {
      id: "code",
      label: "Code studio",
      icon: "code-slash",
      lead: "The code editor and the website preview.",
      keywords: "editor tab size word wrap font format save preview scripts website syntax theme colors highlighting suggestions autocomplete completion intellisense snippets hover color picker swatch path",
      groups: [
        {
          title: "Editor",
          items: [
            seg("codeTabSize", "Tab size", [{ value: 2, label: "2 spaces", text: "2" }, { value: 4, label: "4 spaces", text: "4" }, { value: 8, label: "8 spaces", text: "8" }], "Applies to editor tabs you open from now on."),
            sw("codeWordWrap", "Wrap long lines"),
            num("codeFontSize", "Font size", 10, 24, 1, "px"),
            sw("codeFormatOnSave", "Format the open file when saving", "HTML, CSS, JavaScript, JSON and Markdown use the built-in formatter."),
            sw("codeFormatOnPaste", "Format pasted code", "Re-indents a pasted block of HTML, CSS, JavaScript or JSON to fit its surroundings."),
            sw("codeUseTabs", "Indent with tabs when formatting"),
            num("codeLineWidth", "Formatter line width", 40, 240, 10, "", "Long HTML start tags wrap one attribute per line beyond this width."),
            { type: "action", label: "Formatting options", hint: "Presets (Prettier-like, Standard-like, compact, spacious) and per-language options for HTML, CSS and JavaScript, with a live sample; also the minifier.", button: "Open…", run: () => app.run("code.formatOptions") },
            seg("codeQuoteStyle", "Attribute quotes", [{ value: "keep", label: "Keep", text: "Keep" }, { value: "double", label: "Double", text: '"' }, { value: "single", label: "Single", text: "'" }], "HTML formatter only; never changes a value that contains the chosen quote."),
            sw("codeSyncHighlight", "Sync highlighting between preview and code", "Hovering or selecting an element highlights its source lines; the caret in a CSS rule outlines the elements it matches."),
          ],
        },
        { title: "Syntax colors", items: [{ type: "custom", label: "Syntax color theme", render: () => codeEditorBlock("syntaxThemeSettings", app) }] },
        {
          title: "Suggestions",
          items: [
            sw("codeSuggest", "Code suggestions", "Completions for tags, properties, classes, files and your snippets. Off also turns off Ctrl+Space."),
            { ...sw("codeSuggestOnType", "Show suggestions while typing", "Off: suggestions open only with Ctrl+Space."), when: () => app.prefs.codeSuggest !== false },
            { ...num("codeSuggestDelay", "Suggestion delay", 0, 2000, 50, "ms", "How long typing pauses before suggestions open."), when: () => app.prefs.codeSuggest !== false && app.prefs.codeSuggestOnType !== false },
            { ...sw("codeSuggestWords", "Suggest words from the file", "Names already used in the open file, ranked after the language's own suggestions."), when: () => app.prefs.codeSuggest !== false },
            { ...sw("codeSuggestProject", "Suggest names from the project", "Classes and ids of your pages in CSS selectors, querySelector() and getElementById(), and the colors your stylesheets already use."), when: () => app.prefs.codeSuggest !== false },
            { type: "custom", label: "Your snippets", render: () => codeEditorBlock("snippetSettings", app) },
          ],
        },
        {
          title: "Hover and swatches",
          items: [
            sw("codeHoverColors", "Color picker on hover", "Hover a color value to see it and change it with a picker; the value keeps its notation (hex, rgb() or hsl())."),
            sw("codeColorSwatches", "Inline color swatches", "A small swatch in front of every color value. Click it to open the picker."),
            sw("codeHoverPaths", "File preview on hover", "Hover a local path (src, href, url(), import) to preview the file and open it. Ctrl+click (Cmd+click) opens it directly."),
          ],
        },
        {
          title: "Folders and files on disk",
          items: [
            sw("codeDiskFolders", "Edit opened folders on disk", "Off opens a copy inside the document; the folder is never changed."),
            sw("codeAutoSave", "Save files automatically", "Writes your edits to the folder a moment after you stop typing. Off: File ▸ Save writes them."),
            sw("codeShowAllFiles", "List all files", "Also shows what .gitignore names, installed packages and build output. Applies to folders you open from now on."),
            sw("aiReadSecrets", "Assistant may read files with keys", "Off keeps .env, private keys and similar files of an opened folder out of what is sent to the AI provider."),
            sw("codeLinkedFiles", "Load the files of a single page", "A page opened alone shows with its styles, scripts, images and fonts. The app asks before it reads outside the page's folder."),
            sw("codeLinkedWeb", "Load linked files from the web", "Only over https and without cookies. The servers see your IP address, as in a browser."),
          ],
        },
        {
          title: "Source control and publishing",
          items: [
            { type: "text", key: "gitName", label: "Commit author name", placeholder: "Your name", hint: "Used for commits made in Source Control. Stored on this device, not in the document." },
            { type: "text", key: "gitEmail", label: "Commit author email", placeholder: "you@example.com", inputType: "email", hint: "Part of every commit; use a no-reply address if you will publish the history." },
            { type: "info", label: "Tokens and passwords", text: "Remote and publish tokens are stored privately on this device (sealed with your key vault passphrase when the vault is on) and sent only to the service you configured — never saved in documents." },
          ],
        },
        {
          title: "Website preview",
          items: [
            sw("previewScripts", "Run JavaScript in the preview", "Off shows the page without its scripts (safer for projects you did not write). Navigation and editing keep working."),
            { type: "info", label: "Isolation", text: "The preview runs in a sandboxed frame that cannot read OpenFini, its storage or your other documents." },
            num("codePreviewPort", "Local preview server port", 0, 65535, 1, "", "Used by Open in Browser in the desktop app. 0 picks 5520 or any free port."),
            sw("codePreviewSpa", "Single-page app fallback", "Unknown paths without a file extension show the entry page, as client-side routers expect."),
            sw("codePreviewLan", "Allow other devices in the network", "Warning: anyone in the same network who knows the address can open the preview. Off keeps it on this computer only."),
          ],
        },
        {
          title: "LaTeX",
          items: [
            seg("latexEngine", "TeX engine", ["auto", "latexmk", "pdflatex", "xelatex", "lualatex", "tectonic"].map((v) => ({ value: v, label: v === "auto" ? "Automatic" : v, text: v === "auto" ? "Auto" : v })), t("The desktop app compiles with a TeX distribution installed on this computer (TeX Live, MiKTeX, MacTeX or Tectonic).")),
            { type: "text", key: "latexRemoteUrl", label: "Remote compile service", placeholder: "https://…", hint: "Optional, for the web version only. Your LaTeX files are sent to this address to compile. Leave empty to never send them anywhere." },
          ],
        },
      ],
    },
    {
      id: "ai",
      label: "Artificial intelligence",
      icon: "stars",
      lead: "Control over AI features.",
      keywords: "ai artificial intelligence assistant model privacy data vibe models connections provider api key tools mcp skills knowledge memory",
      groups: [
        {
          title: "AI features",
          items: [
            { type: "note", text: "Vibe Studio and the right-click AI functions work with the AI providers you connect yourself (OpenRouter, OpenAI, Anthropic, DeepSeek, xAI, Gemini, local models and more). Nothing leaves this device until you turn the switch on and add a connection." },
            sw("aiEnabled", "Enable AI features", "When on, your messages — and what the assistant reads through tools, such as layer names, screenshots of the page or project files — are sent to the provider you selected. Off by default."),
            { type: "action", label: "Vibe Studio", hint: "Chat with the assistant; the Canvas and Activity panels sit beside the chat.", button: "Open Vibe Studio", run: () => app.setStudio("vibe") },
            { type: "info", label: "Where your keys live", text: "API keys are stored in this browser's or app's private storage and sent only to the provider's address. You can protect them with a passphrase under Models and connections below." },
            { type: "action", label: "AI data", hint: "Deletes chats, connections and keys, skills, custom tools, MCP servers, memory and the knowledge index.", button: "Delete…", danger: true, run: async () => { if (await confirmDialog({ title: "Delete AI data", message: "Delete all Vibe chats, API keys, skills, tools, MCP servers, memory and knowledge from this device?", ok: "Delete", danger: true })) { const { vibeStore } = await import("../vibe/store.js"); await vibeStore.load(); await vibeStore.clearAll(); app.toast(t("AI data deleted."), "success", 1800); } } },
          ],
        },
        { title: "Chat appearance", items: [{ type: "custom", label: "Chat bubbles", render: () => bubbleSettingsHost(app) }] },
      ],
    },
    securitySection(app),
    collabSection(app),
    troubleshootingSection(app),
    {
      id: "shortcuts",
      label: "Keyboard shortcuts",
      icon: "keyboard",
      lead: "Every shortcut at a glance. Use the command palette (Ctrl+Shift+P) in the Code studio to run any command by name.",
      keywords: "keys shortcut hotkey keyboard",
      custom: () => shortcutsContent(app),
      groups: [],
    },
    {
      id: "labs",
      label: "Labs",
      icon: "stars",
      lead: "Previews of features that are still being built. They may change, and files made with them may need a newer version later.",
      keywords: "labs preview experimental beta world 3d proto prototype interface design figma fig import sound audio music beat podcast whiteboard explain handwriting",
      groups: [
        {
          title: "Studios",
          items: [sw("labsProto", "Proto Studio", "Design application interfaces and prototypes on a canvas that is real HTML and CSS. The studio appears in the More menu and in File ▸ New. Turning it off takes effect at the next start."), sw("labsWorld", "World Studio", "Build, light and render 3D scenes. The studio appears in the More menu and in File ▸ New. Turning it off takes effect at the next start."), sw("labsSound", "Sound Studio", "Make beats and songs with drum pads, a step grid, ten kits and sixty patterns. An early look: recording, a mixer and sound file import are still to come. The studio appears in the More menu and in File ▸ New. Turning it off takes effect at the next start.")],
        },
        {
          title: "Whiteboard",
          items: [sw("labsExplain", "Explain on the Whiteboard", "Vibe explains something on the whiteboard: it writes by hand and draws step by step, and you can pause, go back and play it again. Seven ready explanations play without AI. Choose Explain… in the Insert menu.")],
        },
        {
          title: "World Studio",
          items: [
            seg("worldKeymap", "Viewport keys", [{ value: "blender", label: "Blender-like", text: "Blender-like" }, { value: "simple", label: "Simple", text: "Simple" }], "Blender-like uses G, R and S to move, rotate and scale with the pointer; Simple uses W, E and R for gizmos."),
            seg("worldRenderer", "Renderer", [{ value: "auto", label: "Automatic", text: "Automatic" }, { value: "webgl2", label: "WebGL 2", text: "WebGL 2" }], "Automatic uses WebGPU when it is available, else WebGL 2. Applies to scenes opened afterwards."),
          ],
        },
        {
          title: "Imports",
          items: [sw("labsFigImport", "Figma File Import", "Import Figma .fig files into the Proto Studio (File ▸ Import into Proto, or drop them on the canvas). Read only and best effort: the format has no public specification, so some parts may be missing or differ. OpenFini never saves .fig files.")],
        },
      ],
    },
    {
      id: "extensions",
      label: "Extensions",
      icon: "puzzle",
      lead: "Add-ons that extend OpenFini in every studio. They run in sandboxes with only the permissions you approve.",
      keywords: "extension plugin add-on sdk developer sandbox permissions",
      groups: [],
      custom: () => {
        const host = h("div");
        import("./extensions/manager.js").then((m) => host.replaceChildren(m.extensionsSettingsPane(app)));
        return host;
      },
    },
    ...(platform.isDesktop ? [{
      id: "commandline",
      label: "Command line",
      icon: "terminal",
      lead: "Use OpenFini from a terminal and with coding agents: the commands ofini and openfini.",
      keywords: "cli command line terminal shell ofini openfini path install repair remove agent mcp claude codex cursor opencode",
      groups: [],
      custom: () => {
        const host = h("div");
        import("./cli-tool.js").then((m) => host.replaceChildren(m.cliPane(app)));
        return host;
      },
    }] : []),
    {
      id: "about",
      label: "About",
      icon: "info-circle",
      lead: "OpenFini — a lightweight, open-source creative suite.",
      keywords: "version license about update",
      groups: [],
      custom: () => aboutPane(app),
    },
  ]);
}

/** A Code studio editor settings block (ui/code/editor-settings.js, loaded on demand). */
function codeEditorBlock(exportName, app) {
  const host = h("div");
  import("./code/editor-settings.js").then((m) => host.replaceChildren(m[exportName](app)));
  return host;
}

/** Chat bubble settings with a live preview (lazy: ui/vibe/bubble-settings.js). */
function bubbleSettingsHost(app) {
  const host = h("div.of-set__bubbles");
  import("./vibe/bubble-settings.js").then((m) => host.replaceChildren(m.bubbleSettingsPane(app)));
  return host;
}

/** A panel of the assistant's settings (models, tools, voice …), loaded on demand. */
function aiPanelHost(app, tab) {
  const host = h("div.of-set__aihost");
  import("./vibe/settings-ai.js").then((m) => host.replaceChildren(m.aiSettingsPanel(app, tab)));
  return host;
}

function aboutPane(app) {
  const version = h("span", "…");
  fetch("./build-info.json").then((r) => (r.ok ? r.json() : null)).then((j) => (version.textContent = j ? t("{version} (build {build})", { version: j.version, build: String(j.buildId).split("-").pop() }) : t("development build"))).catch(() => (version.textContent = t("development build")));
  return h(
    "div.of-set__group",
    h("div.of-set__row", h("div.of-set__label", t("Version")), h("div.of-set__ctl", version)),
    ...updateRows(app, { button }),
    h("div.of-set__row", h("div.of-set__label", t("License")), h("div.of-set__ctl", "MIT")),
    h("div.of-set__row", h("div.of-set__label", t("Source code")), h("div.of-set__ctl", button("github.com/philppplik/open-fini", () => openLink("https://github.com/philppplik/open-fini")))),
    h("div.of-set__row", h("div.of-set__label", t("Documentation")), h("div.of-set__ctl", button(t("Open"), () => openLink("https://github.com/philppplik/open-fini#readme")))),
    h("p.of-set__hint", t("OpenFini is an independent project. It is not affiliated with, endorsed by or derived from any commercial product. Product names are trademarks of their owners.")),
  );
}

// ------------------------------------------------------------------ language

/** Language picker: Automatic + every entry of i18n/locales.js. Switching is live (no reload). */
function languageRow(app) {
  const d = detected();
  const sel = h("sl-select", { size: "small", value: app.prefs.language || "auto", "aria-label": t("Language"), hoist: true });
  sel.append(h("sl-option", { value: "auto" }, t("Automatic (system language)")));
  for (const l of LOCALES) sel.append(h("sl-option", { value: l.code }, l.name));
  sel.addEventListener("sl-change", () => app.setPref("language", sel.value));
  const how = { override: t("set by the ?lang= address parameter"), pref: t("your choice"), browser: t("from your browser or system"), os: t("from your operating system"), default: t("default") }[d.source];
  const hint = h("div.of-set__hint", t("Showing {language} ({how}). Texts without a translation stay in English.", { language: localeInfo(d.locale).name, how }), " ", button(t("Help translate"), () => openLink("https://github.com/philppplik/open-fini/blob/main/docs/i18n.md")));
  return h("div.of-set__row", h("div", h("div.of-set__label", t("Language")), hint), h("div.of-set__ctl", sel));
}

// ------------------------------------------------------------------ rendering

function control(app, item, rerender) {
  const get = item.get || (() => app.prefs[item.key]);
  const set = item.set || ((v) => app.setPref(item.key, v));
  switch (item.type) {
    case "switch": {
      const s = h("sl-switch", { size: "small", "aria-label": tr(item.label) });
      s.checked = !!get();
      s.addEventListener("sl-change", () => {
        set(s.checked);
        rerender();
      });
      return s;
    }
    case "segmented":
      return segmented(item.options.map((o) => ({ ...o, label: tr(o.label), text: tr(o.text) })), get(), (v) => { set(v); rerender(); }).el;
    case "select": {
      const sel = h("select", { "aria-label": tr(item.label) }, item.options().map((o) => h("option", { value: o.value, selected: o.value === (get() ?? "") }, o.label)));
      sel.addEventListener("change", () => set(sel.value));
      return sel;
    }
    case "text": {
      const inp = h("sl-input", { size: "small", value: String(get() ?? ""), placeholder: tr(item.placeholder) || "", type: item.inputType || "text", "aria-label": tr(item.label) });
      inp.addEventListener("sl-change", () => set(inp.value.trim()));
      return inp;
    }
    case "number": {
      const f = numField({ value: Number(get()), min: item.min, max: item.max, step: item.step, precision: 0, unit: item.unit && tr(item.unit), wide: true, onChange: (v) => set(Math.round(v)) });
      return f.el;
    }
    case "accent": {
      const wrap = h("div.of-set__swatches");
      const cur = app.prefs.accent || "violet";
      for (const a of ACCENTS) {
        const b = h("button.of-set__swatch", { type: "button", title: t(a.label), "aria-label": t(a.label), "aria-pressed": String(cur === a.id), style: { background: a.color || "linear-gradient(135deg, var(--of-accent), var(--of-accent-strong))" } });
        b.addEventListener("click", () => {
          app.setPref("accent", a.id);
          for (const x of wrap.children) x.setAttribute("aria-pressed", String(x === b));
        });
        wrap.append(b);
      }
      // any color: a native color picker; choosing one switches the accent to "custom"
      const picker = h("input.of-set__swatch.of-set__swatch--custom", { type: "color", title: t("Custom color"), "aria-label": t("Custom color"), value: /^#[0-9a-f]{6}$/i.test(app.prefs.accentCustom || "") ? app.prefs.accentCustom : "#7c3aed" });
      picker.setAttribute("aria-pressed", String(cur === "custom"));
      picker.addEventListener("input", () => {
        app.setPref("accentCustom", picker.value);
        app.setPref("accent", "custom");
        for (const x of wrap.children) x.setAttribute("aria-pressed", String(x === picker));
      });
      wrap.append(picker);
      return wrap;
    }
    case "action": {
      const b = button(tr(item.button), () => item.run(), { variant: item.danger ? "danger" : "default" });
      if (item.danger) b.classList.add("of-btn--danger");
      return b;
    }
    default:
      return null;
  }
}

function row(app, item, rerender) {
  if (item.type === "note") return h("div.of-set__note", tr(item.text));
  if (item.type === "language") return languageRow(app);
  if (item.type === "custom") return item.render(app, rerender); // self-contained block (security center)
  if (item.type === "themes") return themeGallery(app);
  if (item.type === "surfaces") return surfaceGallery(app);
  if (item.type === "info") return h("div.of-set__row", h("div", h("div.of-set__label", tr(item.label)), h("div.of-set__hint", tr(item.text))));
  if (item.type === "storage") {
    const v = h("span", "…");
    navigator.storage?.estimate?.().then((e) => (v.textContent = e?.usage != null ? t("{size} used by OpenFini on this device", { size: formatBytes(e.usage) }) : t("unknown"))).catch(() => (v.textContent = t("unknown")));
    return h("div.of-set__row", h("div", h("div.of-set__label", t("Storage")), h("div.of-set__hint", t("Autosave, recent files and added fonts live in this browser or app profile."))), h("div.of-set__ctl", v));
  }
  const ctl = control(app, item, rerender);
  return h("div.of-set__row", h("div", h("div.of-set__label", tr(item.label)), item.hint ? h("div.of-set__hint", tr(item.hint)) : null), h("div.of-set__ctl", ctl, resetButton(app, item, rerender)));
}

const NAV_KEY = "of-settings-nav"; // { page, open: [section ids] }: where the user was, on this device only
let shown = null; // the open dialog
const readNav = () => {
  try {
    const v = JSON.parse(localStorage.getItem(NAV_KEY) || "{}");
    return { page: typeof v.page === "string" ? v.page : null, open: Array.isArray(v.open) ? v.open : [] };
  } catch {
    return { page: null, open: [] };
  }
};

/**
 * The settings. `sectionId` and `tab` name the place ("ai" and "web", or "ai.web"); without them the last page opens.
 * `find`: English label of a setting to scroll to and highlight.
 */
export function settingsDialog(app, sectionId = null, { tab = null, find = null } = {}) {
  // a link inside the open dialog moves it instead of opening a second one
  if (shown && isDialogOpen("settings")) return shown.go(sectionId, tab, find);
  const pages = settingsPages(settingsSections(app));
  const saved = readNav();
  let current = (resolvePage(pages, sectionId, tab) || (sectionId ? null : resolvePage(pages, saved.page)) || resolvePage(pages, "general") || pages[0]).id;
  const pageOf = (id) => pages.find((p) => p.id === id);
  const open = new Set(sectionId ? [] : saved.open);
  open.add(pageOf(current).section);
  const remember = () => {
    try {
      localStorage.setItem(NAV_KEY, JSON.stringify({ page: current, open: [...open] }));
    } catch {
      /* the place is optional */
    }
  };

  const nav = h("nav.of-set__nav", { "aria-label": t("Settings sections") });
  const body = h("div.of-set__body", { role: "region", "aria-label": t("Settings") });
  const search = h("input.of-set__search", { type: "search", placeholder: t("Search settings"), "aria-label": t("Search settings"), spellcheck: false });
  // the search box lives OUTSIDE the re-rendered list: rebuilding it per keystroke dropped the focus after one letter
  const tabs = h("div.of-set__tabs");
  const found = h("div.of-set__status", { role: "status" });
  nav.append(search, found, tabs);
  const root = h("div.of-set", nav);
  let query = "";

  function select(id, { focus = false, find: label = null } = {}) {
    current = id;
    open.add(pageOf(id).section);
    remember();
    root.classList.add("is-page"); // narrow windows show the list or the page
    const inList = tabs.contains(document.activeElement);
    if (!query) renderNav();
    if (inList && !query) tabs.querySelector('[aria-current="page"]')?.focus(); // the list was drawn again
    renderBody();
    if (label) locate(label);
    else if (focus && narrow()) body.querySelector(".of-set__back")?.focus();
  }
  const narrow = () => getComputedStyle(back).display !== "none";
  const back = h("button.of-set__back", { type: "button" }, iconEl("arrow-left"), h("span", t("All settings")));
  back.addEventListener("click", () => {
    root.classList.remove("is-page");
    (tabs.querySelector('[aria-current="page"]') || tabs.querySelector(".of-set__tab"))?.focus();
  });

  // ---------------------------------------------------------------- the list: a tree with one tab stop
  function item(label, { icon = null, page = null, sub = false, expands = null }) {
    const active = page === current;
    const holds = expands && pageOf(current).section === expands;
    const isOpen = expands && open.has(expands);
    const b = h("button.of-set__tab", {
      type: "button", role: "treeitem", title: label, tabindex: "-1",
      class: [sub ? "of-set__tab--sub" : "", active || (holds && !isOpen) ? "active" : ""].filter(Boolean).join(" "),
      "aria-current": active ? "page" : undefined, "aria-expanded": expands ? String(isOpen) : undefined, "aria-level": sub ? "2" : "1", "aria-selected": String(active),
    }, icon ? iconEl(icon) : null, h("span", label), expands ? iconEl("chevron-right") : null);
    b.dataset.nav = page || expands;
    b.addEventListener("click", () => (expands ? toggle(expands) : select(page, { focus: true })));
    return b;
  }
  function toggle(section) {
    if (open.has(section)) {
      open.delete(section);
      remember();
      renderNav();
    } else {
      open.add(section);
      // in a wide window the first page opens with its section; a narrow one shows the pages to choose from
      if (!narrow() && pageOf(current).section !== section) select(pages.find((p) => p.section === section).id);
      else {
        remember();
        renderNav();
      }
    }
    tabs.querySelector(`[data-nav="${CSS.escape(section)}"]`)?.focus();
  }
  function renderNav() {
    const top = tabs.scrollTop;
    empty(tabs);
    found.textContent = "";
    if (query) return renderHits();
    tabs.setAttribute("role", "tree");
    tabs.setAttribute("aria-label", t("Settings sections"));
    const sections = [...new Map(pages.map((p) => [p.section, { id: p.section, label: p.parent || p.label, icon: p.icon, pages: pages.filter((x) => x.section === p.section) }])).values()];
    for (const g of groupSections(sections)) {
      const box = h("div.of-set__navgroup", { role: "group", "aria-label": tr(g.title) }, h("div.of-set__group-title", { "aria-hidden": "true" }, tr(g.title)));
      for (const s of g.sections) {
        if (!s.pages[0].parent) {
          box.append(item(tr(s.label), { icon: s.icon, page: s.pages[0].id }));
          continue;
        }
        const head = item(tr(s.label), { icon: s.icon, expands: s.id });
        box.append(head);
        if (!open.has(s.id)) continue;
        const sub = h("div.of-set__sub", { role: "group", id: `of-set-sub-${s.id}`, "aria-label": tr(s.label) });
        head.setAttribute("aria-owns", sub.id);
        for (const p of s.pages) {
          if (p.caption) sub.append(h("div.of-set__caption", { "aria-hidden": "true" }, tr(p.caption)));
          sub.append(item(tr(p.label), { page: p.id, sub: true }));
        }
        box.append(sub);
      }
      tabs.append(box);
    }
    tabs.scrollTop = top;
    const here = tabs.querySelector('[aria-current="page"]') || tabs.querySelector(".of-set__tab.active") || tabs.querySelector(".of-set__tab");
    here.tabIndex = 0;
    requestAnimationFrame(() => tabs.contains(here) && here.scrollIntoView({ block: "nearest" }));
  }
  const rows = () => [...tabs.querySelectorAll(".of-set__tab")];
  const go = (b) => {
    if (!b) return;
    for (const x of rows()) x.tabIndex = x === b ? 0 : -1;
    b.focus();
  };
  tabs.addEventListener("focusin", (e) => e.target.matches(".of-set__tab") && rows().forEach((x) => (x.tabIndex = x === e.target ? 0 : -1)));
  tabs.addEventListener("keydown", (e) => {
    const b = e.target.closest(".of-set__tab");
    if (!b || e.ctrlKey || e.metaKey || e.altKey) return;
    const list = rows();
    const i = list.indexOf(b);
    const expanded = b.getAttribute("aria-expanded");
    if (e.key === "ArrowDown") go(list[i + 1]);
    else if (e.key === "ArrowUp") i ? go(list[i - 1]) : search.focus();
    else if (e.key === "Home") go(list[0]);
    else if (e.key === "End") go(list.at(-1));
    else if (e.key === "ArrowRight" && expanded === "false") toggle(b.dataset.nav);
    else if (e.key === "ArrowRight" && expanded === "true") go(list[i + 1]);
    else if (e.key === "ArrowLeft" && expanded === "true") toggle(b.dataset.nav);
    else if (e.key === "ArrowLeft" && b.classList.contains("of-set__tab--sub")) go(list.slice(0, i).reverse().find((x) => x.hasAttribute("aria-expanded")));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---------------------------------------------------------------- search
  let index = null;
  function renderHits() {
    index ||= searchIndex(pages, tr);
    const hits = searchSettings(index, query);
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", t("Search results"));
    found.textContent = hits.length ? t("{n, plural, one {# setting found} other {# settings found}}", { n: hits.length }) : t("No settings match “{query}”.", { query });
    if (!hits.length) tabs.append(h("div.of-set__empty", found.textContent));
    hits.forEach((e, i) => {
      const b = h("button.of-set__tab.of-set__hit", { type: "button", tabindex: i ? "-1" : "0", title: e.hint || e.label }, h("span", h("b", e.label), h("small", e.isPage ? e.hint || t("Page") : e.path)));
      b.addEventListener("click", () => select(e.page, { focus: true, find: e.isPage ? null : e.source }));
      tabs.append(b);
    });
    tabs.scrollTop = 0;
  }
  /** Scrolls to a setting, marks it for a moment and focuses its control. Panels load late, so it waits for them. */
  let looking = 0;
  async function locate(source) {
    const run = ++looking;
    const names = [source, tr(source)];
    const byText = () => [...body.querySelectorAll(".of-set__label, h3, h4, strong, summary, label > span, legend, sl-switch, sl-checkbox")].find((el) => names.some((n) => el.textContent.trim().startsWith(n)));
    for (let i = 0; i < 60 && run === looking && body.isConnected; i++) {
      const el = [...body.querySelectorAll("[data-setting]")].find((x) => x.dataset.setting === source) || byText() || (i > 24 ? body.querySelector(".of-vset .of-vcard") : null); // hidden until its feature is on: show the switch
      if (!el) {
        await new Promise((r) => setTimeout(r, 50));
        continue;
      }
      const target = el.closest(".of-set__row, .of-vfield, .of-vcard__head") || el;
      target.scrollIntoView({ block: "center" });
      // blocks above that load later push the setting away: keep it in place until the user scrolls
      const keep = new ResizeObserver(() => target.isConnected && target.scrollIntoView({ block: "center" }));
      for (const x of body.children) keep.observe(x);
      const stop = () => keep.disconnect();
      for (const type of ["wheel", "pointerdown", "keydown"]) body.addEventListener(type, stop, { once: true, passive: true });
      setTimeout(stop, 2400);
      target.classList.add("is-hit");
      setTimeout(() => target.classList.remove("is-hit"), 2400);
      const field = "sl-switch, sl-select, sl-input, sl-checkbox, input, select, textarea, button";
      const ctl = target.matches(field) ? target : target.querySelector(field);
      if (!ctl) return;
      // a Shoelace control takes the focus only once it is drawn
      if (ctl.localName.includes("-")) await customElements.whenDefined(ctl.localName).then(() => ctl.updateComplete);
      if (run === looking) ctl.focus({ preventScroll: true });
      return;
    }
  }

  function renderBody() {
    empty(body);
    const p = pageOf(current);
    body.append(back, h("div.of-set__head", h("div", p.parent ? h("div.of-set__crumb", tr(p.parent)) : null, h("h2", tr(p.label))), sectionResetButton(app, p, renderBody)));
    if (p.lead) body.append(h("p.of-set__lead", tr(p.lead)));
    if (p.custom) body.append(p.custom());
    if (p.panel) body.append(aiPanelHost(app, p.panel));
    for (const g of p.groups) {
      const items = g.items.filter((i) => !i.when || i.when());
      if (!items.length) continue;
      const built = items.map((i) => {
        const el = row(app, i, renderBody);
        if (el?.dataset && i.label) el.dataset.setting = i.label;
        return el;
      });
      // a page with one group of the same name needs no second title
      body.append(h("section.of-set__group", { "aria-label": tr(g.title) }, g.title === p.label && p.groups.length === 1 ? null : h("h3", tr(g.title)), built));
    }
    body.scrollTop = 0;
  }
  search.addEventListener("input", () => {
    query = search.value.trim().toLowerCase();
    renderNav();
  });
  search.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      go(tabs.querySelector('.of-set__tab[tabindex="0"]'));
    } else if (e.key === "Enter" && query) tabs.querySelector(".of-set__hit")?.click();
    else if (e.key === "Escape" && search.value) {
      e.preventDefault();
      search.value = query = "";
      renderNav();
    }
  });
  if (sectionId) root.classList.add("is-page");
  shown = {
    root,
    go(section, tabId, label) {
      const p = resolvePage(pages, section, tabId);
      if (!p) return;
      search.value = query = "";
      select(p.id, { focus: true, find: label });
    },
  };
  renderNav();
  renderBody();
  // keep the controls in step when a preference changes elsewhere (for example the View menu)
  const off = app.on("prefs", (key) => {
    if (!document.body.contains(body)) return off();
    if (key === "*") renderBody(); // reset to defaults
  });
  const offLang = app.on("locale", () => {
    // live language switch: the dialog frame and the sections re-render in the new language
    if (!document.body.contains(body)) return offLang();
    search.placeholder = t("Search settings");
    search.setAttribute("aria-label", t("Search settings"));
    nav.setAttribute("aria-label", t("Settings sections"));
    body.setAttribute("aria-label", t("Settings"));
    back.lastChild.textContent = t("All settings");
    index = null;
    renderNav();
    renderBody();
  });
  // no dialog header/footer: the sidebar runs flush from the top to the bottom edge, so the close button and the Done
  // button live inside the content column instead
  let closeDlg = () => {};
  const closeBtn = h("sl-icon-button.of-set__close", { name: "x-lg", label: t("Close") });
  closeBtn.addEventListener("click", () => closeDlg());
  const done = h("sl-button", { variant: "primary", size: "medium" }, t("Done"));
  done.addEventListener("click", () => closeDlg());
  root.append(h("div.of-set__main", body, h("div.of-set__foot", done)), closeBtn);
  ({ close: closeDlg } = openDialog({ key: "settings", title: t("Settings"), body: root, width: 980, cls: "of-settings", noHeader: true }));
  if (find) locate(find);
}

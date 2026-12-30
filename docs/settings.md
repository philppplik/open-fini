# Settings and the application menu

Click the **OpenFini** logo in the header (or press `Mod+,`) for the application menu: *About*, *Settings…*,
*Save All*, *Close All*, *Open Folder…*, *Keyboard Shortcuts*, *Documentation* and *Report an Issue…*.

*Settings…* opens one dialog for **every studio**: a sidebar of sections on the left, the open section on the right,
and a search box that lists single settings from every section; a click or Enter opens the page and highlights the setting. The sidebar groups the sections under headings (App, Studios and tools, AI, Collaboration and privacy, Advanced; `app/src/ui/settings-nav.js`); the list scrolls inside the sidebar (the search box stays pinned on top) and the content pane scrolls separately. *Code studio*, *Artificial intelligence* and *Security and privacy* open into pages; the section of the current page is open, and page and open sections are remembered on this device. One Tab reaches the list, the arrow keys move in it, right and left open and close a section. On narrow windows the list comes first and *All settings* leads back from a page. Changes apply immediately and are stored on this
device (`localStorage`); *Security and privacy ▸ Reset all settings* restores the defaults.

| Section | What it controls |
| --- | --- |
| **General** | Restore the last session on start, the [welcome window](welcome-window.md) at start and what to see instead, recent files and their small pictures, autosave and its delay, ask before closing unsaved documents, **save opened files in their original format when possible** (`saveOriginalFormat`, default on: a `.txt` or `.docx` opened with File ▸ Open is saved as that format; off = always `.ofini`; see [file-compat.md](file-compat.md#saving-back-to-the-original-format)), *Save All*, *Open Folder…* **Language:** Automatic (system language), English (United States) or Deutsch; switches live and shows the detected language. See [i18n.md](i18n.md) |
| **Appearance** | Mode (dark / light / system), the color theme gallery (see [Themes](themes.md)), the optional surface style (solid / glass / sea glass with blur, the desktop window material and opacity, transparency, background layer and dim, see [Surface styles](themes.md#surface-styles)), accent color override (20 presets or any color), density (compact / default / spacious), interface scale (80–160 %), interface text size, interface font, corner radius, animation speed, canvas pointer size |
| **Accessibility** | High contrast, reduced motion (follows the system by default), always-visible focus outlines, tooltips on/off, interface scale |
| **Onboarding and help** | Offer tours, hints in empty panels, restart the welcome or studio tour, reset tours and What's new, command palette tips |
| **Canvas and editing** | Rulers, clip content to the page, low-power mode, undo-history memory |
| **Code studio** | Tab size, word wrap, editor font size, format on save, run JavaScript in the website preview |
| **Artificial intelligence** | Master switch for AI features (off by default: nothing is sent anywhere and no AI menu items appear), shortcut to open Vibe Studio, and *Delete AI data* (chats, keys, skills, tools, MCP servers, memory, knowledge). Models, keys and permissions are managed inside [Vibe Studio](vibe-studio.md) |
| **Security and privacy** | Security check, offline mode, app lock (passphrase, idle and hidden triggers), protected mode for website projects from files, ask before opening links, privacy tools (clear data, stored-data inventory, delete all), integrity check, reset settings. See [security.md](security.md) |
| **Command line** | Desktop app only: state, version and location of the `ofini` and `openfini` commands, with install, repair and remove. See [cli.md](cli.md#install) |
| **Troubleshooting** | Open the troubleshooting dialog, verbose logging, copy report, save bundle, report an issue, safe mode, reset app data. See [troubleshooting.md](troubleshooting.md) |
| **Keyboard shortcuts** | Editable: rebind any command or tool, conflicts, presets, import / export (see [Customization](customization.md)) |
| **Toolbox and menus** | Show, hide and reorder tools per studio, hide menus and items, choose the header's quick actions. Every studio is listed; studios that work in their own workspace (Code, Vibe, Office, Scene) have no toolbox and say so, their commands are in the menus below |
| **Studios** | Choose which studios the header switcher shows (any number, at least one: Vector, Pixel, Layout, Code, Vibe, Office apps, Scene and enabled Labs studios such as Proto and World), reorder them by drag or with the arrow buttons, *Show all studios*, *Reset to default*. Hidden studios stay in the *More* menu, the Studio menu and the command palette, and their files still open. A header that is too narrow moves the rightmost studios into *More* automatically. Stored as the `visibleStudios` preference |
| **Layout and workspaces** | Panels, dock side and width, built-in and saved workspaces per studio |
| **Defaults for new things** | New-document size, unit, resolution and background per studio; export and text defaults |
| **Profiles and backup** | Export / import `.ofprofile`, named profiles, reset everything |
| **Labs** | Previews of features still being built: **Proto Studio** (`labsProto`, off by default) registers the [Proto Studio](proto-studio.md) at once; turning it off takes effect at the next start. **Sound Studio** (`labsSound`, off by default) does the same for beats and songs with pads, a step grid and WAV export; recording, import and the mixer come later. **World Studio** (`labsWorld`, off by default) does the same for the [World Studio](world-studio.md), with *Viewport keys* (`worldKeymap`: Blender-like or Simple) and *Renderer* (`worldRenderer`: Automatic or WebGL 2, for scenes opened afterwards). **Explain on the Whiteboard** (`labsExplain`, off by default) adds *Explain…* to the [whiteboard](office-board.md#explain) at once |
| **About** | Version, license, source and documentation links · update checker (manual, optional daily automatic check, off by default; a newer version opens a dialog with Download, Later and Skip this version (`updateSkipped`); see core/updates.js, core/update-policy.js) |

## For developers

* The `language` preference (`"auto"` or a code from `app/src/i18n/locales.js`) drives the interface language; see [i18n.md](i18n.md).

* Preferences live in `App.prefs` (`app/src/core/app.js`, `defaultPrefs()`); `setPref(key, value)` persists and emits
  `prefs`, `resetPrefs()` restores defaults.
* The dialog is data-driven (`settingsSections()` in `app/src/ui/settings-dialog.js`): add an item to a section and
  it appears, is searchable and is stored.
* Pages are data too (`PAGES` in `app/src/ui/settings-nav.js`): each page names the groups of its section or a panel of the assistant. A group
  that no page names stands on the first page. For settings inside a panel that loads later, add their English labels to `find`.
  `tests/ui/settings-pages.test.js` compares with the list from before the pages, so no setting can get lost.
* Links: `app.run("settings.open", { section: "ai", tab: "web", find: "Blocked" })`; `tab` and `find` are optional.
* Themes: the `themeId` pref selects a registered theme (`app/src/ui/themes.js`), the `theme` pref is the mode. Onboarding prefs: `tours`, `contextHints`, `toursSeen`, `whatsNewSeen`, `recentCommands`.
* Appearance and accessibility preferences are applied by `app/src/ui/appearance.js` (classes on `<html>`, CSS custom
  properties, `zoom` on `#app`); the corresponding CSS is at the end of `app/styles/app.css`.
* Customization (shortcuts, toolbox, layout, profiles, extension hooks) is described in [customization.md](customization.md). Every portable setting has a reset arrow and each section a *Reset section to defaults* button.

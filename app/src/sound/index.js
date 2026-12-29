// Sound Studio host: mounts the workspace (sound/workspace.js) of the active Sound document into the studio's area, or
// the start screen when the active document is not one. Mounted by ui/shell.js on studio and document changes (lazy:
// nothing of the studio is start-up code except its registration in studios/sound.js).
//
//   syncSound(app, area)                   newSound(app, { start, title }) → doc      isSound(doc)
//   chooseSound(app)                       New ▸ Sound: the start screen as a dialog
//   openSoundModel(app, model, { title })  a finished model as a new document (sound/import.js)
//       start: "song" | "beat" | "speech" | "effect" (engine/sound/model.js ▸ starterModel) or "empty"
//
// App state it owns: app.soundUI (the workspace of the active document, or null). Emits "soundstatus".
// Invariants: one workspace per document, created when it is first shown and destroyed when the document closes. Edits
// are undo steps of the document, so Undo, the History panel, autosave and session restore work as everywhere.
//
// Who builds what (docs/concepts/sound-studio.md §10): every folder below has an entry file that exists already, so
// packages can be built side by side without touching this file.
//   transport/ arrange/ mixer/   timeline, details panel, mixer strip (SO-A5)      start/    start screen (SO-A7)
//   beat/      pads, steps, sounds panel (SO-A3)                                   export/   import and export (SO-A4)
// A package adds commands by filling its COMMANDS list (commands/sound.js describes an entry); they appear in the
// menus and in the palette by themselves.
import { mounted } from "../studios/mounted.js";
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { Doc } from "../core/doc.js";
import { OfficeProject } from "../core/office.js";
import { emptyModel, protectMaster, starterModel } from "../engine/sound/model.js";
import { fillSoundMenus, registerSoundCommands } from "../commands/sound.js";
import { SOUND_MENUS } from "../studios/sound.js";
import { clearPanelSlots } from "../ui/panels/slots.js";
import { mountSound } from "./workspace.js";
import { beatSong } from "./presets/index.js";
import { openDialog } from "../ui/dialogs.js";
import { startScreen } from "./start/index.js";

export const KIND = "sound";
export const isSound = (doc) => doc?.office?.kind === KIND;

/** The names a starting point uses (engine/sound/model.js ▸ starterModel); a new song gets them in the app's language. */
const NAMES = [N_("Drums"), N_("Bass"), N_("Chords"), N_("Melody"), N_("Voice"), N_("Effect"), N_("Verse"), N_("Chorus"), N_("Kick"), N_("Snare"), N_("Hat"), N_("Open hat")];
function starter(start, o) {
  if (start === "beat") return beatSong({ ...o, tr: t, names: { track: t("Drums") } });
  const m = starterModel(start, o);
  const local = (x) => NAMES.includes(x.name) && (x.name = t(x.name));
  for (const map of [m.tracks, m.patterns, m.sections]) Object.values(map).forEach(local);
  for (const inst of Object.values(m.instruments)) Object.values(inst.pads || {}).forEach(local);
  return m;
}

/** A beat opens with pads and grid in front, anything else with every panel. An arrangement the person made stays. */
function arrangeFor(app, start) {
  const c = app.customize;
  const now = c?.activeWorkspace(KIND);
  if (start === "beat" ? now === "Essentials" : now === "Beat") c.applyWorkspace(KIND, start === "beat" ? "Beat" : "Essentials");
}

const mounts = new Map(); // doc → { el, ui }
let area = null;
let ready = false;

/** Creates a new document from a starting point and opens it. */
export function newSound(app, { start = "song", title = "" } = {}) {
  const name = title || t("Untitled sound");
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  return openSoundModel(app, protectMaster(start === "empty" ? emptyModel({ title: name, seed }) : starter(start, { title: name, seed })), { title: name, start });
}

/** Opens a finished model as a new, unsaved document. */
export function openSoundModel(app, model, { title, start = "song" }) {
  const doc = new Doc({ name: title, studio: KIND, width: 1920, height: 1080, pages: 1 });
  doc.office = new OfficeProject(model, KIND);
  doc.history.clear();
  doc.saved = false;
  app.setStudio(KIND);
  arrangeFor(app, start);
  app.openDoc(doc);
  return doc;
}

/** Asks for the starting point, so a beat is as near as a song while another document is open. */
export function chooseSound(app) {
  const { close } = openDialog({ key: "new-sound", title: N_("New Sound"), width: 620, body: startScreen(app, { create: (start) => (close(), newSound(app, { start })), open: [], bare: true }) }) || {};
}

/** Mounts (or refreshes) the studio for the active document. */
export async function syncSound(app, into = area) {
  if (!into) return;
  area = into;
  if (!ready) {
    ready = true;
    registerSoundCommands(app);
    fillSoundMenus(SOUND_MENUS);
  }
  for (const [doc, m] of mounts) {
    if (app.docs.includes(doc)) continue;
    mounts.delete(doc);
    mounted.delete(doc);
    if (app.soundUI === m.ui) app.soundUI = null;
    m.ui.destroy();
  }
  if (app.studio !== KIND || !isSound(app.doc)) {
    app.soundUI?.deactivate();
    app.soundUI = null; // the commands belong to a visible document; the mount stays
    if (app.studio === KIND) {
      clearPanelSlots(app, "sound-");
      area.replaceChildren(startScreen(app, { create: (start) => newSound(app, { start }), open: app.docs.filter(isSound) }));
    }
    app.emit("soundstatus");
    return;
  }
  let m = mounts.get(app.doc);
  if (!m) {
    const el = h("div.of-sound-host");
    m = { el, ui: mountSound(el, app.doc, app) };
    mounts.set(app.doc, m);
    mounted.set(app.doc, m.ui);
  }
  if (app.soundUI !== m.ui) app.soundUI?.deactivate();
  if (area.firstChild !== m.el) area.replaceChildren(m.el);
  if (app.soundUI !== m.ui) {
    app.soundUI = m.ui;
    m.ui.activate();
  }
  app.emit("commands");
  app.emit("soundstatus");
}

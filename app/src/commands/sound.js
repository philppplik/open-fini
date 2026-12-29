// Commands and menus of the Sound Studio. The packages list their commands in `COMMANDS`; this file registers them and
// fills the menus from the same entries. Loaded with the studio (sound/index.js), so nothing here is start-up code.
//
// An entry: { id: "sound.…", label: N_("Title Case"), run(ws), icon?, enabled?(ws), checked?(ws), shortcut?, altShortcut?,
//             menu?: "Edit" | "Track" | "Playback", group?: number }
// `ws` is the workspace (sound/workspace.js). Groups of a menu are separated by a line, in the order of the numbers.
// Commands are off without an open song and in a song that is read-only.
import { COMMANDS as TRANSPORT } from "../sound/transport/index.js";
import { COMMANDS as ARRANGE } from "../sound/arrange/index.js";
import { COMMANDS as MIXER } from "../sound/mixer/index.js";
import { COMMANDS as BEAT } from "../sound/beat/index.js";
import { COMMANDS as FILES } from "../sound/export/index.js";

/** Tracks that cannot be filled yet stay out of menus and palette until sounds can be imported and recorded (SO-A4). */
const LATER = new Set(["sound.track.audio", "sound.track.speech", "sound.arm"]);
export const SOUND_COMMANDS = [...TRANSPORT, ...ARRANGE, ...MIXER, ...BEAT, ...FILES].filter((c) => !LATER.has(c.id));
/** What stands in a menu besides the commands of the packages. */
const FRAME = { Edit: [["edit.undo", "edit.redo"], ["edit.preferences"]] };

const registered = new WeakSet();

export function registerSoundCommands(app) {
  if (registered.has(app)) return;
  registered.add(app);
  const ui = (a) => (a.studio === "sound" && a.soundUI && !a.soundUI.readOnly ? a.soundUI : null);
  for (const { id, label, run, icon, shortcut, altShortcut, enabled, checked } of SOUND_COMMANDS)
    app.registerCommand(id, {
      label, icon, shortcut, altShortcut, studios: ["sound"],
      run: (a) => run(ui(a)),
      enabled: (a) => !!ui(a) && (!enabled || !!enabled(ui(a))),
      ...(checked && { checked: (a) => !!ui(a) && !!checked(ui(a)) }),
    });
}

/** The items of a menu: groups with a separator between them. */
export function soundMenuItems(menu) {
  const groups = new Map();
  for (const c of SOUND_COMMANDS) if (c.menu === menu) groups.set(c.group || 0, [...(groups.get(c.group || 0) || []), c.id]);
  const [first = [], last = []] = FRAME[menu] || [];
  return [first, ...[...groups].sort(([a], [b]) => a - b).map(([, ids]) => ids), last].filter((g) => g.length).flatMap((g, i) => (i ? ["-", ...g] : g));
}

/** Fills the menus whose names are start-up code (studios/sound.js ▸ SOUND_MENUS). */
export function fillSoundMenus(menus) {
  for (const m of menus) if (!m.items.length) m.items.push(...soundMenuItems(m.label));
}

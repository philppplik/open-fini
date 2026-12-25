// Sound Studio: beats, songs, speech and effects on one model (docs/concepts/sound-studio.md, ADR 0044). Only this
// definition, the names of the menus and the Labs switch are start-up code; the host (sound/index.js), the panels, the
// engine (engine/sound/) and the runtime (platform/sound/) load on first use. Sound documents are OpenFini documents
// whose project (doc.office, core/office.js) has the kind "sound".
//
// While it is a preview the studio exists only with *Settings ▸ Labs ▸ Sound Studio* (`labsSound`): installSoundLabs
// registers it at start-up and as soon as the switch is turned on. The registry cannot unregister a studio, so turning
// the switch off takes effect at the next start.
import { N_ } from "../i18n/index.js";

const host = () => import("../sound/index.js");

export const SOUND_STUDIO = {
  id: "sound",
  label: "Sound",
  systemIcon: "music-note-beamed",
  blurb: N_("Beats, songs, speech and sound effects (Labs preview)"),
  workspace: true,
  order: 56,
  newDocument: (app) => host().then((m) => m.newSound(app, { start: "song" })),
  newBlank: (app) => host().then((m) => m.newSound(app, { start: "empty" })),
  tools: [],
  // Sounds (left), Details (right), and one of Pads, Steps and Mixer below the timeline
  top: ["sound-library", "sound-details"],
  bottom: ["sound-pads", "sound-steps", "sound-mixer"],
  essentials: { left: [["sound-library"]], right: [["sound-details"]], bottom: [["sound-pads", "sound-steps", "sound-mixer"]], sizes: { left: 216, right: 280, bottom: 220 } },
};

/** Menus of the Sound Studio (merged into ui/menus.js MENUS): the names; sound/index.js fills them on first use. */
export const SOUND_MENUS = [N_("Edit"), N_("Track"), N_("Playback")].map((label) => ({ label, studios: ["sound"], items: [] }));

/**
 * Registers the Sound Studio while the Labs switch is on (now, and when it is turned on later).
 * @param {{ prefs: object, on: Function }} app
 * @param {{ registerStudio: Function, hasStudio: Function }} registry
 */
export function installSoundLabs(app, { registerStudio, hasStudio }) {
  const sync = () => app.prefs.labsSound && !hasStudio("sound") && registerStudio(SOUND_STUDIO);
  sync();
  app.on("prefs", (key) => (key === "labsSound" || key === "*") && sync());
}

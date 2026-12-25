// The beat tools of the Sound Studio (docs/concepts/sound-studio.md §3 and §4): pads, step grid and the panel with kits
// and patterns.
//
//   mountPads(ws) / mountSteps(ws) / mountLibrary(ws) → { el, destroy }          COMMANDS (commands/sound.js)
//   state.js    the beat being worked on, playing by hand, recording     actions.js   kits, patterns, song
//   input.js    typing keys and MIDI                                     ../presets/  what comes along
import { N_ } from "../../i18n/index.js";
import { addBeatTrack, canMakeSong, fillPattern, makeSong, newPattern, varyPattern } from "./actions.js";
import { beatOf } from "./state.js";

export { mountPads } from "./pads.js";
export { mountSteps } from "./steps.js";
export { mountLibrary } from "./library.js";

const has = (ws) => !!beatOf(ws).pattern();
export const COMMANDS = [
  { id: "sound.record", label: N_("Record Pads"), icon: "record", shortcut: "Shift+R", menu: "Playback", group: 1, enabled: has, checked: (ws) => beatOf(ws).recording, run: (ws) => beatOf(ws).record() },
  { id: "sound.track.drums", label: N_("Add Drum Track"), icon: "grid-3x3-gap", menu: "Track", group: 1, run: (ws) => addBeatTrack(ws) },
  { id: "sound.pattern.new", label: N_("New Pattern"), icon: "plus-lg", menu: "Track", group: 3, enabled: has, run: (ws) => newPattern(ws) },
  { id: "sound.pattern.vary", label: N_("Vary Pattern"), icon: "shuffle", menu: "Track", group: 3, enabled: has, run: (ws) => varyPattern(ws) },
  { id: "sound.pattern.fill", label: N_("Fill in the Last Beat"), icon: "stars", menu: "Track", group: 3, enabled: has, run: (ws) => fillPattern(ws) },
  { id: "sound.song", label: N_("Make a Song from This"), icon: "music-note-beamed", menu: "Track", group: 4, enabled: canMakeSong, run: (ws) => makeSong(ws) },
];

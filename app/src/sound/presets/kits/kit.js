// How a drum kit is written down: sixteen pads on the notes 36 to 51, always in the same places, so every pattern plays
// with every kit. The sounds come from the drum voices of the engine (engines/crates/of-sound-dsp ▸ voices/drums.rs)
// and are settings only: nothing was recorded, and no settings of another drum machine were copied.
//
//   kit(id, name, about, pads) → { id, name, about, pads: { "<note>": pad } }
//        pads   { <place>: [voice, gain in dB, { name?, tune?, pan?, choke?, …controls of the voice }] }
//   PLACES   place → [note, name]        The names are English source texts; `instrumentOf` (../index.js) translates them.
import { N_ } from "../../../i18n/index.js";

export const PLACES = Object.freeze({
  kick: [36, N_("Kick")], rim: [37, N_("Rim")], snare: [38, N_("Snare")], clap: [39, N_("Clap")],
  soft: [40, N_("Soft snare")], low: [41, N_("Low tom")], hat: [42, N_("Hat")], extra: [43, N_("Extra")],
  shaker: [44, N_("Shaker")], mid: [45, N_("Mid tom")], open: [46, N_("Open hat")], bass: [47, N_("Bass")],
  high: [48, N_("High tom")], crash: [49, N_("Crash")], perc: [50, N_("Perc")], ride: [51, N_("Ride")],
});
/** Pads that stop each other: the two hats, and the bass its own long tail. */
const CHOKE = { hat: 1, open: 1, bass: 2 };

export function kit(id, name, about, pads) {
  const out = {};
  for (const [place, [voice, gain, { name: own, tune, pan, choke = CHOKE[place], ...params } = {}]] of Object.entries(pads)) {
    const [note, usual] = PLACES[place];
    out[note] = { name: own || usual, voice, gain, ...(tune && { tune }), ...(pan && { pan }), ...(choke && { choke }), ...(Object.keys(params).length && { params }) };
  }
  return Object.freeze({ id, name, about, pads: out });
}

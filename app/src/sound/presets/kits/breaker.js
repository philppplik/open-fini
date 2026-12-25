import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("breaker", N_("Break Room"), N_("Tight and quick, with room to breathe. For breakbeats and drum and bass."), {
  kick: ["kick", -4, { tune: 6, decay: 0.55, snap: 0.6, drive: 0.2 }],
  rim: ["rim", -6.5, { tune: 1, pan: 0.2 }],
  snare: ["snare", -6, { tune: 5, decay: 0.85, snap: 0.6, body: 0.65, drive: 0.2 }],
  clap: ["clap", -1.5, { decay: 0.6, tone: 0.6 }],
  soft: ["snare", -11.5, { tune: 6, decay: 0.4, snap: 0.45, body: 0.6 }],
  low: ["tom", -6, { tune: -2, decay: 0.8, pan: 0.3 }],
  hat: ["hat-closed", -2.5, { decay: 1.1, tone: 0.5, pan: -0.2 }],
  extra: ["perc", -5, { name: N_("Block"), tune: 9, decay: 0.5, pan: 0.35 }],
  shaker: ["shaker", -5.5, { decay: 0.7, pan: 0.35 }],
  mid: ["tom", -6, { tune: 3, decay: 0.7 }],
  open: ["hat-open", -2.5, { decay: 0.6, pan: -0.2 }],
  bass: ["kick", -10, { tune: 3, decay: 3.4, snap: 0.05, sweep: 0.15, drive: 0.45, cutoff: 700 }],
  high: ["tom", -6, { tune: 8, decay: 0.6, pan: -0.3 }],
  crash: ["crash", -4, { decay: 0.9, pan: -0.3 }],
  perc: ["perc", -5.5, { tune: 2, decay: 0.7, pan: 0.25 }],
  ride: ["ride", -2, { decay: 0.8, pan: 0.3 }],
});

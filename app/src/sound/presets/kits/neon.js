import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("neon", N_("Neon"), N_("Bright and electric. For electro, synth-pop and games."), {
  kick: ["kick", -7.5, { tune: 4, decay: 1, snap: 0.6, sweep: 0.65 }],
  rim: ["rim", -5, { tune: 7, pan: 0.2 }],
  snare: ["snare", -6, { tune: 3, decay: 1.5, snap: 0.6, tone: 0.6 }],
  clap: ["clap", -2.5, { tone: 0.65, decay: 1.3 }],
  soft: ["snare", -10.5, { tune: 10, decay: 0.4 }],
  low: ["tom", -6.5, { tune: -3, decay: 1.6, sweep: 0.9, pan: 0.35 }],
  hat: ["hat-closed", -1, { tune: 3, tone: 0.65, pan: -0.15 }],
  extra: ["zap", -11.5, { name: N_("Zap"), tune: 5, pan: 0.3 }],
  shaker: ["shaker", -6.5, { tone: 0.7, pan: 0.3 }],
  mid: ["tom", -6.5, { tune: 3, decay: 1.5, sweep: 0.9 }],
  open: ["hat-open", -4, { tune: 3, tone: 0.6, pan: -0.15 }],
  bass: ["kick", -10, { tune: 7, decay: 2.5, snap: 0.1, sweep: 0.15, drive: 0.3, cutoff: 1500 }],
  high: ["tom", -6, { tune: 9, decay: 1.3, sweep: 0.9, pan: -0.35 }],
  crash: ["crash", -4, { tune: 2, tone: 0.6, pan: -0.3 }],
  perc: ["cowbell", -1, { name: N_("Cowbell"), tune: 1, pan: 0.25 }],
  ride: ["ride", -3, { tune: 3, tone: 0.65, pan: 0.3 }],
});

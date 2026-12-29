import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("dusty", N_("Dusty"), N_("Warm and a little worn, for hip-hop with a swing."), {
  kick: ["kick", -5, { tune: 2, decay: 0.75, snap: 0.3, drive: 0.25, cutoff: 3200 }],
  rim: ["rim", -3.5, { tune: -3, drive: 0.15, cutoff: 6000, pan: 0.2 }],
  snare: ["snare", -3, { tune: -1, decay: 0.95, snap: 0.6, drive: 0.3, cutoff: 6500 }],
  clap: ["clap", -1, { decay: 0.7, tone: 0.4, cutoff: 6000 }],
  soft: ["snare", -8, { decay: 0.45, snap: 0.3, body: 0.55, cutoff: 4200 }],
  low: ["tom", -7, { tune: -4, drive: 0.2, cutoff: 3000, pan: 0.25 }],
  hat: ["hat-closed", 2, { tone: 0.35, decay: 1.1, cutoff: 9500, pan: -0.15 }],
  extra: ["snap", -5.5, { name: N_("Finger snap"), cutoff: 7000, pan: -0.25 }],
  shaker: ["shaker", -1, { tone: 0.35, cutoff: 9000, pan: 0.3 }],
  mid: ["tom", -8, { tune: 1, drive: 0.2, cutoff: 3500 }],
  open: ["hat-open", 1.5, { tone: 0.35, decay: 0.6, cutoff: 9000, pan: -0.15 }],
  bass: ["kick", -8, { tune: 0, decay: 2.6, snap: 0.05, sweep: 0.2, drive: 0.2, cutoff: 900 }],
  high: ["tom", -8.5, { tune: 6, drive: 0.2, cutoff: 4000, pan: -0.25 }],
  crash: ["crash", 1.5, { tone: 0.35, decay: 0.7, cutoff: 9000, pan: -0.3 }],
  perc: ["perc", -7, { tune: -4, drive: 0.15, cutoff: 5000, pan: 0.3 }],
  ride: ["ride", -0.5, { tone: 0.4, decay: 0.7, cutoff: 9000, pan: 0.3 }],
});

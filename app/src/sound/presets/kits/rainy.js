import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("rainy", N_("Rainy Day"), N_("Soft and muffled, to study and to dream."), {
  kick: ["kick", -5, { tune: 3, decay: 0.7, snap: 0.15, body: 0.6, cutoff: 1100 }],
  rim: ["rim", -2.5, { tune: -2, cutoff: 4500, pan: 0.15 }],
  snare: ["snare", 2.5, { tune: 1, decay: 0.7, snap: 0.45, cutoff: 3800 }],
  clap: ["clap", 0.5, { decay: 0.6, tone: 0.35, cutoff: 4000 }],
  soft: ["snare", -4, { tune: 3, decay: 0.35, snap: 0.3, cutoff: 3000 }],
  low: ["tom", -5.5, { tune: -3, decay: 0.9, cutoff: 1800, pan: 0.2 }],
  hat: ["hat-closed", 5.5, { tone: 0.3, decay: 0.9, cutoff: 6500, pan: -0.15 }],
  extra: ["snap", -4, { name: N_("Finger snap"), decay: 0.9, cutoff: 5000, pan: -0.2 }],
  shaker: ["shaker", 1.5, { tone: 0.3, cutoff: 6500, pan: 0.3 }],
  mid: ["tom", -6, { tune: 2, decay: 0.8, cutoff: 2200 }],
  open: ["hat-open", 4.5, { tone: 0.3, decay: 0.5, cutoff: 6000, pan: -0.15 }],
  bass: ["kick", -9, { tune: 4, decay: 2.6, snap: 0, sweep: 0.1, cutoff: 420 }],
  high: ["tom", -5.5, { tune: 7, decay: 0.7, cutoff: 2600, pan: -0.2 }],
  crash: ["crash", 4.5, { tone: 0.3, decay: 0.6, cutoff: 6000, pan: -0.25 }],
  perc: ["perc", -4, { name: N_("Wood block"), tune: 5, decay: 0.6, snap: 0.3, cutoff: 4000, pan: 0.3 }],
  ride: ["ride", -0.5, { tone: 0.35, decay: 0.8, cutoff: 6500, pan: 0.25 }],
});

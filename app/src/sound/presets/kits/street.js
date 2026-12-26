import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("street", N_("Street Party"), N_("Congas, blocks and shakers. For Latin and African rhythms."), {
  kick: ["kick", -5.5, { tune: 1, decay: 0.8, snap: 0.45 }],
  rim: ["rim", -6.5, { name: N_("Side stick"), tune: -1, decay: 1.4, pan: 0.15 }],
  snare: ["snare", -5, { tune: 3, decay: 0.7, tone: 0.55 }],
  clap: ["clap", -1.5, { decay: 0.8 }],
  soft: ["snap", -9, { name: N_("Finger snap"), pan: -0.2 }],
  low: ["perc", -3.5, { name: N_("Low conga"), tune: -13, decay: 2, snap: 0.35, pan: 0.3 }],
  hat: ["hat-closed", -1, { decay: 0.8, pan: -0.1 }],
  extra: ["perc", -6, { name: N_("Block"), tune: 11, decay: 0.7, snap: 0.6, pan: -0.35 }],
  shaker: ["shaker", -7, { tone: 0.55, pan: 0.35 }],
  mid: ["perc", -3, { name: N_("Mid conga"), tune: -8, decay: 1.6, snap: 0.35, pan: 0.15 }],
  open: ["hat-open", -2.5, { decay: 0.6, pan: -0.1 }],
  bass: ["kick", -9, { tune: 2, decay: 3, snap: 0.2, sweep: 0.4, drive: 0.25, cutoff: 1800 }],
  high: ["perc", -3, { name: N_("High conga"), tune: -4, decay: 1.1, snap: 0.45, pan: -0.2 }],
  crash: ["crash", -4, { decay: 0.8, pan: -0.3 }],
  perc: ["cowbell", -1, { name: N_("Cowbell"), tune: 3, decay: 0.8, pan: 0.3 }],
  ride: ["ride", -2.5, { tone: 0.6, pan: 0.3 }],
});

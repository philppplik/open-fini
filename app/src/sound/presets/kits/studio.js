import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("studio", N_("Studio"), N_("Clean and round. Fits everything."), {
  kick: ["kick", -5.5, { decay: 0.9 }],
  rim: ["rim", -6.5, { pan: 0.15 }],
  snare: ["snare", -4, { decay: 1.1 }],
  clap: ["clap", -1.5, { pan: -0.1 }],
  soft: ["snare", -12, { tune: 1, decay: 0.6, snap: 0.35, body: 0.6 }],
  low: ["tom", -6, { tune: -5, pan: 0.3, decay: 1.3 }],
  hat: ["hat-closed", -2, { pan: -0.2 }],
  extra: ["cowbell", 0, { name: N_("Cowbell"), pan: 0.3 }],
  shaker: ["shaker", -7, { pan: 0.35 }],
  mid: ["tom", -6, { pan: 0.05, decay: 1.1 }],
  open: ["hat-open", -3, { pan: -0.2, decay: 0.9 }],
  bass: ["kick", -9.5, { tune: -2, decay: 3, snap: 0.15, sweep: 0.3 }],
  high: ["tom", -6, { tune: 5, pan: -0.25 }],
  crash: ["crash", -4.5, { pan: -0.3 }],
  perc: ["perc", -5.5, { pan: 0.25 }],
  ride: ["ride", -3, { pan: 0.3 }],
});

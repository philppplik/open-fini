import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("night", N_("Night Drive"), N_("Deep bass, sharp hats, a hard clap. For trap and drill."), {
  kick: ["kick", -6.5, { tune: 1, decay: 0.6, snap: 0.7, drive: 0.2 }],
  rim: ["rim", -6, { tune: 4, pan: 0.2 }],
  snare: ["snare", -7, { tune: 4, decay: 0.8, snap: 0.75, tone: 0.65 }],
  clap: ["clap", -1.5, { decay: 1.2, tone: 0.6 }],
  soft: ["snare", -11, { tune: 9, decay: 0.35, snap: 0.5 }],
  low: ["tom", -7.5, { tune: -7, decay: 1.6, drive: 0.15, pan: 0.3 }],
  hat: ["hat-closed", 1, { tone: 0.7, decay: 0.6, pan: -0.1 }],
  extra: ["zap", -8, { name: N_("Zap"), decay: 0.7, pan: 0.2 }],
  shaker: ["shaker", -5, { tone: 0.65, decay: 0.6, pan: 0.35 }],
  mid: ["tom", -8.5, { decay: 1.4, drive: 0.15 }],
  open: ["hat-open", -3.5, { tone: 0.65, decay: 0.8, pan: -0.1 }],
  bass: ["kick", -10.5, { tune: -1, decay: 5, snap: 0.25, sweep: 0.35, drive: 0.35 }],
  high: ["tom", -6, { tune: 6, decay: 1.2, pan: -0.3 }],
  crash: ["crash", -5, { decay: 1.2, pan: -0.25 }],
  perc: ["perc", -5.5, { tune: 5, decay: 0.8, pan: 0.3 }],
  ride: ["ride", -2.5, { tone: 0.65, pan: 0.3 }],
});

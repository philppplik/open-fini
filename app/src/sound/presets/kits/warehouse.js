import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("warehouse", N_("Warehouse"), N_("Hard and dark. For techno."), {
  kick: ["kick", -9, { tune: 0, decay: 1.35, snap: 0.5, drive: 0.55 }],
  rim: ["rim", -6.5, { tune: -5, drive: 0.4, pan: 0.2 }],
  snare: ["snare", -6.5, { tune: -2, decay: 0.7, drive: 0.4, tone: 0.4 }],
  clap: ["clap", -6, { decay: 0.9, tone: 0.45, drive: 0.25 }],
  soft: ["snare", -10, { tune: 7, decay: 0.3, snap: 0.6, drive: 0.2 }],
  low: ["tom", -12, { tune: -9, decay: 1.8, drive: 0.4, cutoff: 2500, pan: 0.2 }],
  hat: ["hat-closed", -7, { decay: 0.7, tone: 0.5, drive: 0.2, pan: -0.1 }],
  extra: ["zap", -13, { name: N_("Zap"), tune: -5, decay: 1.2, drive: 0.3, cutoff: 5000, pan: -0.2 }],
  shaker: ["shaker", -6, { tone: 0.45, decay: 0.8, pan: 0.35 }],
  mid: ["tom", -12.5, { tune: -3, decay: 1.4, drive: 0.4, cutoff: 3000 }],
  open: ["hat-open", -10, { decay: 0.9, drive: 0.2, pan: -0.1 }],
  bass: ["kick", -10.5, { tune: -3, decay: 2.8, snap: 0, sweep: 0.05, drive: 0.6, cutoff: 500 }],
  high: ["tom", -10, { tune: 4, decay: 1, drive: 0.35, pan: -0.25 }],
  crash: ["crash", -5.5, { decay: 1.5, tone: 0.4, pan: -0.3 }],
  perc: ["perc", -8, { tune: 3, decay: 0.6, drive: 0.4, pan: 0.3 }],
  ride: ["ride", -9, { decay: 1.2, tone: 0.45, drive: 0.15, pan: 0.25 }],
});

import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("thunder", N_("Thunder"), N_("Big drums with long tails, for film, games and trailers."), {
  kick: ["kick", -7, { tune: -4, decay: 2.2, snap: 0.6, drive: 0.25 }],
  rim: ["rim", -7, { tune: -7, decay: 2.2, drive: 0.2, pan: 0.25 }],
  snare: ["snare", -8, { tune: -5, decay: 2, body: 0.65, drive: 0.15 }],
  clap: ["clap", -2.5, { decay: 2.2, tone: 0.4 }],
  soft: ["snare", -13.5, { tune: -2, decay: 0.8, snap: 0.6, tone: 0.4 }],
  low: ["tom", -12.5, { tune: -12, decay: 3, sweep: 0.7, drive: 0.2, pan: 0.35 }],
  hat: ["hat-closed", -4.5, { tone: 0.35, decay: 1.6, pan: -0.2 }],
  extra: ["zap", -9.5, { name: N_("Drop"), tune: -14, decay: 4, sweep: 0.35, pan: 0 }],
  shaker: ["shaker", -9, { tone: 0.35, decay: 1.6, pan: 0.35 }],
  mid: ["tom", -14, { tune: -7, decay: 2.6, sweep: 0.7, drive: 0.2 }],
  open: ["hat-open", -6.5, { tone: 0.4, decay: 1.8, pan: -0.2 }],
  bass: ["kick", -8.5, { tune: -7, decay: 6, snap: 0.3, sweep: 0.4, drive: 0.35 }],
  high: ["tom", -12.5, { tune: -2, decay: 2.2, sweep: 0.7, drive: 0.15, pan: -0.35 }],
  crash: ["crash", -6.5, { decay: 2.4, tone: 0.45, pan: -0.25 }],
  perc: ["perc", -7, { tune: -9, decay: 2.4, pan: 0.25 }],
  ride: ["ride", -5, { decay: 1.8, tone: 0.4, pan: 0.3 }],
});

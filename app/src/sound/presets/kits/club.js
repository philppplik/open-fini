import { N_ } from "../../../i18n/index.js";
import { kit } from "./kit.js";

export default kit("club", N_("Club"), N_("A kick that carries the floor and open, bright hats. For house."), {
  kick: ["kick", -6.5, { tune: 2, decay: 1.15, snap: 0.55, drive: 0.15 }],
  rim: ["rim", -6.5, { tune: 2, pan: 0.2 }],
  snare: ["snare", -5, { tune: 2, decay: 0.8 }],
  clap: ["clap", -1.5, { decay: 1.1, tone: 0.55 }],
  soft: ["snare", -10.5, { tune: 5, decay: 0.4, snap: 0.4 }],
  low: ["perc", -3.5, { name: N_("Low conga"), tune: -12, decay: 1.8, snap: 0.3, pan: 0.3 }],
  hat: ["hat-closed", -0.5, { decay: 0.8, tone: 0.6, pan: 0.1 }],
  extra: ["cowbell", 1.5, { name: N_("Cowbell"), tune: 2, decay: 0.7, pan: 0.25 }],
  shaker: ["shaker", -7, { pan: -0.35, tone: 0.55 }],
  mid: ["perc", -3, { name: N_("Mid conga"), tune: -8, decay: 1.5, snap: 0.3, pan: 0.15 }],
  open: ["hat-open", -3.5, { decay: 0.75, tone: 0.6, pan: 0.1 }],
  bass: ["kick", -9, { tune: 5, decay: 2.5, snap: 0.05, sweep: 0.1, cutoff: 1200 }],
  high: ["perc", -5, { name: N_("High conga"), tune: -3, decay: 1.2, pan: -0.2 }],
  crash: ["crash", -4.5, { pan: -0.3 }],
  perc: ["perc", -5.5, { tune: 7, decay: 0.7, pan: -0.3 }],
  ride: ["ride", -3, { tone: 0.6, pan: 0.25 }],
});

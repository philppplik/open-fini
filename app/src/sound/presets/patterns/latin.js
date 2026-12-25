import { N_ } from "../../../i18n/index.js";
import { beats } from "./write.js";

const hands = { humanize: { time: 8, velocity: 10 } };
export default beats("latin", "street", [
  [N_("Harbor"), 94, 0.5, { k: "X... x... X... x...", s: "...x ..x. ...x ..x.", h: "x.x. x.x. x.x. x.x." }],
  [N_("Market Day"), 106, 0.55, { k: "X... .... ..x. .... X... ..x. .... ....", r: "...x ..x. .... x... ...x ..x. ..x. ....", a: "xoxo xoxo xoxo xoxo xoxo xoxo xoxo xoxo", t: ".... x..o .x.. ..x. .... x..o .x.. x.x." }, hands],
  [N_("Beach Bar"), 128, 0.5, { k: "x..x x..x x..x x..x", r: "x..x ..x. ..x. .x..", a: "xoxo xoxo xoxo xoxo" }, hands],
  [N_("Carnival"), 102, 0.53, { k: "o..x x..x o..x x..x", s: "x.xo .x.o x.xo .x.o", a: "xoox xoox xoox xoox", p: "x.x. .xx. x.x. x.x.", l: ".... x... .... x.x." }, hands],
  [N_("Yellow Taxi"), 112, 0.56, { k: "X... x... X... x...", b: "...x ..x. .x.. x...", a: "xoxx xoxx xoxx xoxx", c: ".... x... .... x...", p: "...o .... ..o. ....", m: ".... ..o. ...x .o.." }, hands],
  [N_("Three Two"), 98, 0.5, { k: "...x ..x. ...x ..x. ...x ..x. ...x ..x.", r: "x..x ..x. .... .... ..x. x... .... ....", m: "x.oo x.x. x.oo x.x. x.oo x.x. x.oo x.x.", p: "x.x. xxx. x.x. xx.x x.x. xxx. x.x. xx.x", a: "x.x. x.x. x.x. x.x. x.x. x.x. x.x. x.x." }, hands],
]);

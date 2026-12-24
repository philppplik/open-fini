import { N_ } from "../../../i18n/index.js";
import { beats } from "./write.js";

const band = { humanize: { time: 8, velocity: 10 } };
const triplets = { step: 320, ...band };
export default beats("groove", "studio", [
  [N_("Garage Band"), 128, 0.5, { k: "X... .... X.x. ....", s: ".... X... .... X...", h: "x.x. x.x. x.x. x.x." }, band],
  [N_("Tight Pocket"), 104, 0.54, { k: "X.x. ...x ..x. ....", s: ".... X..o .o.. X..o", h: "xoxo xoxo xoxo xo.o", o: ".... .... .... ..x." }, band],
  [N_("Half Speed"), 76, 0.5, { k: "X... ..x. .... ..x.", s: ".... .... X... ....", d: "x... x... x... x...", h: ".... x... .... x..." }, band],
  // eighth-note triplets: three steps make a beat
  [N_("Shuffle Road"), 112, 0.5, { k: "X.. ..x X.. ...", s: "... X.. ... X..", h: "x.x x.x x.x x.x" }, triplets],
  [N_("Slow Blues"), 62, 0.5, { k: "X.. ... x.x ...", s: "... X.. ... X..", d: "xxx xxx xxx xxx", h: "... x.. ... x.." }, triplets],
  [N_("Marching Band"), 116, 0.52, { k: "X... X... X... X...", s: "xoox oxox xoox 2ox2", z: "x... .... .... ....", h: "..x. ..x. ..x. ..x." }, band],
]);

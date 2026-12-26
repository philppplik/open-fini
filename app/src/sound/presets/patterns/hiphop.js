import { N_ } from "../../../i18n/index.js";
import { beats } from "./write.js";

const loose = { humanize: { time: 10, velocity: 8 } };
export default beats("hiphop", "dusty", [
  [N_("Head Nod"), 92, 0.58, { k: "X... ..x. ..X. ....", s: ".... X... .... X...", h: "x.o. x.o. x.o. x.oo" }, loose],
  [N_("Corner Store"), 90, 0.6, { k: "X..x .... ..X. .x..", s: ".... X..o .... X...", h: "x.x. x.x. x.x. x...", o: ".... .... .... ..x." }, loose],
  [N_("Long Walk"), 86, 0.59, { k: "X... ..x. ..X. .... X..x .... ..X. x...", s: ".... X... .... X..o .... X... ...o X...", h: "x.oo x.o. x.o. x.oo x.o. x.oo x.o. x...", o: ".... .... .... .... .... .... .... ..x." }, loose],
  [N_("Brass Section"), 96, 0.56, { k: "X.x. .... x.X. ....", s: ".... X... .... X...", c: ".... x... .... x...", d: "x... x.o. x... x.o." }, loose],
  [N_("Two Turntables"), 98, 0.55, { k: "X... .... X.x. ...x X... ..x. X... ....", s: ".... X... .... X... .... X... .... X..2", h: "x.x. x.x. x.x. x.x. x.x. x.x. x.x. x.x.", e: ".... .... ..o. .... .... .... ..o. ...." }, loose],
  [N_("Slow Elevator"), 80, 0.62, { k: "X..o .... ..X. ..o.", s: ".... X... .... X...", g: "...o .... .o.. ...o", h: "x.x. x.xo x.x. x.xo", r: ".... ...o .... ...." }, loose],
]);

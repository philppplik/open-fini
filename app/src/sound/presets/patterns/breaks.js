import { N_ } from "../../../i18n/index.js";
import { beats } from "./write.js";

const live = { humanize: { time: 6, velocity: 8 } };
export default beats("breaks", "breaker", [
  [N_("Fire Escape"), 172, 0.5, { k: "X... .... ..X. ....", s: ".... X... .... X...", h: "x.x. x.x. x.x. x.x.", g: "...o .... .o.. ...." }, live],
  [N_("Loose Floor"), 136, 0.54, { k: "X.x. .... ..xx ....", s: ".... X..o .o.. X..o", h: "x.x. x.x. x.x. x.x." }, live],
  [N_("Rolling Hills"), 174, 0.5, { k: "X... .... ..X. .... X... ...x ..X. ....", s: ".... X... .... X... .... X... .... X..o", g: "..o. ..oo .o.. ..o. ..o. ..oo .o.. .o..", d: "x.x. x.x. x.x. x.x. x.x. x.x. x.x. x.x." }, live],
  [N_("Paper Tiger"), 165, 0.5, { k: "X.X. .... ..Xx .... X.x. .... .... X...", s: ".... X..o .o.. X..o .... X..o .o.. ..X.", h: "x.x. x.x. x.x. x.x. x.x. x.x. x.x. x.x.", z: ".... .... .... .... .... .... .... ..x." }, live],
  [N_("Back Yard"), 118, 0.56, { k: "X..x .... x.x. ....", s: ".... X..o .o.. X...", h: "xoxo xoxo xoxo xo.o", o: ".... .... .... ..x." }, live],
  [N_("Night Bus"), 140, 0.52, { k: "X... .... ...x .... .... ..x. .... ....", s: ".... .... X... .... .... .... X... ....", h: "x..x ..x. ..x. x..x ..x. .x.. x..x ..x.", b: "X... .... .... .... .... ..x. .... ....", r: ".... .o.. .... ..o. .... .... .... .o.." }, live],
]);

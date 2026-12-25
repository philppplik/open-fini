import { N_ } from "../../../i18n/index.js";
import { beats } from "./write.js";

export default beats("pop", "neon", [
  [N_("First Dance"), 118, 0.5, { k: "X... .... X... ....", s: ".... X... .... X...", h: "x.x. x.x. x.x. x.x." }],
  [N_("Arcade"), 124, 0.5, { k: "X... o... X... o...", s: ".... X... .... X...", h: "x.xx x.xx x.xx x.xx", e: ".... .... .... ..x.", p: "..x. ..x. ..x. .x.." }],
  [N_("Summer Hit"), 104, 0.52, { k: "X..x ..x. X..x ....", c: ".... X... .... X...", h: "x.x. x.x. x.x. x.x.", a: "oooo oooo oooo oooo" }],
  [N_("City Lights"), 110, 0.5, { k: "X... ..x. X... .... X... ..x. X.x. ....", s: ".... X... .... X... .... X... .... X...", h: "xoxo xoxo xoxo xoxo xoxo xoxo xoxo xoxo", t: ".... .... .... .... .... .... .... x...", m: ".... .... .... .... .... .... .... ..x.", c: ".... x... .... x... .... x... .... x..." }],
  [N_("Robot Walk"), 128, 0.5, { k: "X..X ..X. ..X. ....", s: ".... X... .... X...", h: "xxxx xxxx xxxx xxxx", p: "x..x ..x. .x.. x..." }],
  [N_("Slow Motion"), 84, 0.5, { k: "X... .... X.x. ....", s: ".... X... .... X...", h: "x.x. x.x. x.x. x.x.", l: ".... .... .... ..x.", a: "..o. ..o. ..o. ..o." }],
]);

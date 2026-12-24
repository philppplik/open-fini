import { N_ } from "../../../i18n/index.js";
import { beats } from "./write.js";

const large = { humanize: { time: 10, velocity: 8 } };
export default beats("film", "thunder", [
  [N_("Giants"), 90, 0.5, { k: "X... .... X..x ....", l: "X..x ..x. x..x ..x.", s: ".... .... .... X..." }, large],
  [N_("Chase"), 150, 0.5, { l: "..o. x... ..o. x.x.", m: ".o.. ..o. .o.. ...o", k: "X..x ..x. X..x ....", a: "xoxx xoxx xoxx xoxx", s: ".... .... .... ..x." }, large],
  [N_("Countdown"), 120, 0.5, { h: "x... o... x... o...", k: "X... .... .... .... X... .... .... ..x.", r: ".... ..o. .... ...." , b: "X... .... .... .... .... .... .... ...." }, large],
  [N_("The Gate"), 72, 0.5, { b: "X... .... .... .... .... .... .... ....", k: "X... .... ..x. .... X... .... x.x. x...", t: ".... ..x. .... x... .... ..x. .... xxxX", c: ".... .... X... .... .... .... X... ....", z: "x... .... .... .... .... .... .... ...." }, large],
  [N_("Level One"), 132, 0.5, { k: "X... x... X... x...", s: ".... X... .... X.x.", h: "x.x. x.x. x.x. x.x.", l: "..o. ..o. ..o. ..oo", p: "x... .... x... ...." }, large],
  [N_("Heartbeat"), 60, 0.5, { k: "X.x. .... X.x. ....", a: "..o. ..o. ..o. ..o.", e: ".... .... .... o..." }, large],
]);

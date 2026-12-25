import { N_ } from "../../../i18n/index.js";
import { beats } from "./write.js";

const soft = { humanize: { time: 16, velocity: 12 } };
export default beats("lofi", "rainy", [
  [N_("Homework"), 78, 0.6, { k: "X... .... ..x. ....", s: ".... x... .... x...", h: "x.o. x.o. x.o. x.o." }, soft],
  [N_("Window Seat"), 74, 0.62, { k: "X..o .... .xX. ....", r: ".... x... .... x..o", h: "x.oo x.o. x.oo x.o.", a: "..o. ..o. ..o. ..o." }, soft],
  [N_("Tea at Four"), 82, 0.58, { k: "X... ..x. ..x. .... X... .... .xx. ....", s: ".... x... .... x... .... x..o .... x...", h: "x.o. x.o. x.o. x.oo x.o. x.o. x.o. x...", o: ".... .... .... .... .... .... .... ..o." }, soft],
  [N_("Paper Boat"), 70, 0.6, { k: "x... .... x.o. ....", e: ".... x... .... x...", h: "o.x. o.x. o.x. o.x.", p: ".... ..o. .... .o.." }, soft],
  [N_("Quiet Street"), 85, 0.57, { k: "X... ...x ..X. ....", s: ".... x... .o.. x...", d: "x.o. x.o. x.o. x.o.", r: ".... .... ...o ...." }, soft],
  [N_("Last Page"), 66, 0.64, { k: "X... .... .... ..x. x... .... ..x. ....", s: ".... .... x... .... .... .... x... ...o", h: "x.o. x.o. x.o. x.o. x.o. x.o. x.o. x.oo" }, soft],
]);

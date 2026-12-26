// The sixty built-in patterns, one file per style. write.js says how a pattern is written down.
//
//   default   [{ id: "<style>/<name>", name, style, kit, bpm, pattern: { len, swing, step?, humanize?, lanes } }]
//   STYLES    [{ id, name }] in the order the panel shows them; `kit` of a pattern is the kit it was written for
import { N_ } from "../../../i18n/index.js";
import breaks from "./breaks.js";
import film from "./film.js";
import groove from "./groove.js";
import hiphop from "./hiphop.js";
import house from "./house.js";
import latin from "./latin.js";
import lofi from "./lofi.js";
import pop from "./pop.js";
import techno from "./techno.js";
import trap from "./trap.js";

export const STYLES = Object.freeze([
  { id: "hiphop", name: N_("Hip-hop") }, { id: "lofi", name: N_("Lo-fi") }, { id: "trap", name: N_("Trap and drill") },
  { id: "house", name: N_("House") }, { id: "techno", name: N_("Techno") }, { id: "breaks", name: N_("Breakbeat") },
  { id: "pop", name: N_("Pop and electro") }, { id: "groove", name: N_("Rock, funk and shuffle") },
  { id: "latin", name: N_("Latin and African") }, { id: "film", name: N_("Film and games") },
]);

export default [...hiphop, ...lofi, ...trap, ...house, ...techno, ...breaks, ...pop, ...groove, ...latin, ...film];

// The calm placeholder of a part that a later package builds: what it will do, in one sentence. It is a finished
// state of the interface, not an error.
import { h } from "../core/util.js";

/** @param {{ icon: string, title: string, text: string }} o translated texts */
export const coming = ({ icon, title, text }) => h("div.of-sound-coming", h("sl-icon", { name: icon, "aria-hidden": "true" }), h("div", h("b", title), h("p", text)));

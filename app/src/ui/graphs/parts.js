// Shared parts of the graphs for tone and color: curves.js, levels.js, wheels.js, hue.js. The graphs know nothing about
// documents or layers; the studio gives them a host. Pixel's is in ui/histogram/widgets.js.
//
/**
 * @typedef {object} GraphHost
 * @property {{get(): {a: object}|null}} input the picture before the adjustment: `a` is an analysis (engine/pixel/histogram-analysis.js)
 * @property {(cfg: {label: string, onPick(rgb: number[]): void, onDrag?(up: number, final: boolean): void, onEnd?(): void}) => void} pick
 *   asks for a color in the picture; `onDrag` gets the distance the pointer then moves up, in pixels
 */
import { t, N_ } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import { segmented } from "../controls.js";

export const TAB_CH = { rgb: "rgb", red: "r", green: "g", blue: "b" };
export const TABS = [{ value: "rgb", text: "RGB", label: N_("RGB (all channels)") }, { value: "red", text: "Red", label: "Red" }, { value: "green", text: "Green", label: "Green" }, { value: "blue", text: "Blue", label: "Blue" }];

export const channelTabs = (value, onChange) => segmented(TABS, value, onChange, { cls: "of-graphtabs of-graphtabs--rgb" });

/** A button that takes a color from the picture; `kind` (black, gray, white) shows as a dot. */
export function dropper(host, kind, label, onPick, onDrag) {
  const b = h("button.of-lv__drop", { type: "button", title: label, "aria-label": label }, kind ? h("span.of-lv__dropsw", { class: kind }) : null, h("sl-icon", { name: "eyedropper" }));
  b.addEventListener("click", () => {
    b.classList.add("active");
    host.pick({ label, onPick, onDrag, onEnd: () => b.classList.remove("active") });
  });
  return b;
}

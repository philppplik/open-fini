// Pads, step grid and the panel with sounds (task SO-A3).
//
//   mountPads(ws) / mountSteps(ws) / mountLibrary(ws) → { el }          COMMANDS (commands/sound.js)
import { t } from "../../i18n/index.js";
import { coming } from "../coming.js";

export const COMMANDS = [];

export const mountPads = () => ({ el: coming({ icon: "grid-3x3-gap", title: t("Pads"), text: t("Sixteen pads to play with the mouse, touch or keys, and to record a rhythm. They come together with the first sounds.") }) });
export const mountSteps = () => ({ el: coming({ icon: "ui-checks", title: t("Step Grid"), text: t("The pattern of the selected track as a grid: one row per sound, one box per step. It comes with one of the next versions.") }) });
export const mountLibrary = () => ({ el: coming({ icon: "collection", title: t("Sounds"), text: t("Drum kits, instruments and your own files will be here, to listen to and drag into the song.") }) });

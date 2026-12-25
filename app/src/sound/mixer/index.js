// The mixer panel (task SO-A5).
//
//   mountMixer(ws) → { el }         COMMANDS (commands/sound.js)
import { t } from "../../i18n/index.js";
import { coming } from "../coming.js";

export const COMMANDS = [];

export const mountMixer = () => ({ el: coming({ icon: "sliders", title: t("Mixer"), text: t("All tracks side by side, with volume, meters and effects. It comes with the timeline. Until then, select a track and use Details.") }) });

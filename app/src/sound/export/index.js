// Import and export of sound files (task SO-A4). `file.export` (Ctrl+Shift+E) runs "sound.export" in this studio.
//
//   importFiles(ws, files) → Promise<ids of the new clips>        COMMANDS (commands/sound.js)
import { t, N_ } from "../../i18n/index.js";

export const COMMANDS = [{ id: "sound.export", label: N_("Export Sound…"), icon: "box-arrow-up", run: (ws) => ws.app.toast(t("Export to MP3 and WAV comes with one of the next versions. Save keeps everything in an OpenFini file."), "primary", 6000) }];

export async function importFiles() {
  throw new Error(t("Sound files cannot be imported yet. This comes with one of the next versions."));
}

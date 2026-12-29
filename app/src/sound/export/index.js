// Export of songs as sound files (WAV; more formats and import are task SO-A4). `file.export` (Ctrl+Shift+E and the
// Export button) runs "sound.export" in this studio.
//
//   renderSong(ws, { loop }?, { onProgress, signal }?) → Promise<{ rate, channels }>   the whole song, without solo, with
//                                                      the last sounds fading out; loop: exactly its bars, for looping
//   saveSong(ws, { loop, bits, name? }, { onProgress, signal }?) → name of the file, or null when the person did not save it
//   silentSong(ws) → true when there is nothing to hear
//   COMMANDS (commands/sound.js)
import { nameField } from "../../ui/export-ask.js";
import { h, downloadName } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { platform } from "../../platform/index.js";
import { compilePlan } from "../../engine/sound/plan.js";
import { encodeWav, foldLoop, trimEnd } from "../../engine/sound/files/wav.js";
import { openDialog } from "../../ui/dialogs.js";
import { selectField } from "../../ui/controls.js";

const TAIL = 8; // seconds for the last sounds and echoes; silence is cut off again

export const COMMANDS = [{ id: "sound.export", label: N_("Export Sound…"), icon: "box-arrow-up", run: (ws) => exportDialog(ws) }];

export async function renderSong(ws, { loop = false } = {}, options) {
  const plan = compilePlan(ws.model());
  const heard = await ws.runtime.renderOffline(plan, { from: 0, to: plan.length + TAIL * plan.rate }, { sources: ws.mediaOf, ...options }); // the runtime knows the files only after the first playback
  return loop ? foldLoop(heard, plan.length) : trimEnd(heard, plan.length);
}

export const silentSong = (ws) => !compilePlan(ws.model()).notes.length && !Object.keys(ws.model().media).length;

export async function saveSong(ws, { name = "", ...choice }, { onProgress, signal } = {}) {
  // the place is asked for first: browsers allow that only right after the click
  const bytesFor = async () => (onProgress?.(0), encodeWav(await renderSong(ws, choice, { onProgress, signal }), choice));
  const res = await platform.saveFile({ suggestedName: downloadName(name || ws.doc.name || t("Sound"), "wav"), bytesFor, mime: "audio/wav", filters: [{ name: "WAV", extensions: ["wav"] }] });
  return res ? res.name : null;
}

function exportDialog(ws) {
  const { app } = ws;
  if (silentSong(ws)) return void app.toast(t("There is nothing to hear in this song yet."), "warning", 5000);
  const choice = { loop: false, bits: 16 };
  const end = selectField({ label: N_("End"), value: false, options: [{ value: false, label: N_("Let the last sound fade out") }, { value: true, label: N_("Exact bars, to loop it") }], onChange: (v) => (choice.loop = v) });
  const bits = selectField({ label: N_("Quality"), value: 16, options: [{ value: 16, label: N_("16 bit, plays everywhere") }, { value: 24, label: N_("24 bit, for further mixing") }], onChange: (v) => (choice.bits = Number(v)) });
  const file = nameField(ws.doc.name || t("Sound"));
  const status = h("p.of-sound-export__status", { role: "status" });
  const stop = new AbortController();
  let busy = false;
  openDialog({
    title: N_("Export as WAV"),
    width: 420,
    body: h("div.of-sound-export", file.el, end.el, bits.el, status),
    onClose: () => stop.abort(),
    buttons: [
      { label: N_("Cancel"), onClick: (close) => close() },
      {
        label: N_("Export"),
        variant: "primary",
        focus: true,
        async onClick(close) {
          if (busy) return;
          busy = true;
          try {
            const show = (part) => (status.textContent = t("Exporting… {n} %", { n: Math.round(part * 100) }));
            const name = await saveSong(ws, { ...choice, name: file.value() }, { onProgress: show, signal: stop.signal });
            if (!name) return void (status.textContent = "");
            app.toast(t("Exported as {name}", { name }), "success", 2500);
            close();
          } catch (err) {
            if (stop.signal.aborted) return;
            status.textContent = t("The sound could not be exported: {message}", { message: err.message });
          } finally {
            busy = false;
          }
        },
      },
    ],
  });
}

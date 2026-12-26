// The transport bar (task SO-A5 completes it: loop, metronome, meter, key, loudness).
//
//   mountTransport(ws) → { el }        COMMANDS (commands/sound.js)
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconButton, numField } from "../../ui/controls.js";
import { formatBars, formatClock, framesToTicks } from "../../engine/sound/time.js";

export const COMMANDS = [
  { id: "sound.play", label: N_("Play or Stop"), icon: "of:anim-play", menu: "Playback", run: (ws) => ws.transport.toggle(), checked: (ws) => ws.transport.playing },
  { id: "sound.toStart", label: N_("Back to the Start"), icon: "of:anim-start", menu: "Playback", run: (ws) => ws.transport.seek(0) },
];

/** Problems of the runtime (platform/sound/index.js) in words for the person at the keyboard. */
const PROBLEMS = {
  "no-output": N_("No sound output was found. Connect speakers or headphones and press Play again."),
  suspended: N_("The browser holds the sound back. Click into the page and press Play again."),
  "too-slow": N_("This device cannot keep up, so the sound may crackle. Close other programs or mute a track."),
  "engine-lost": N_("The sound stopped working for a moment and was started again."),
  "effect-failed": N_("An effect of this song does not work here and is left out."),
};

export function mountTransport(ws) {
  const toStart = iconButton({ icon: "anim-start", lib: "of", label: N_("Back to the Start"), shortcut: "Enter", onClick: () => ws.transport.seek(0) });
  const play = iconButton({ icon: "anim-play", lib: "of", label: N_("Play or Stop"), shortcut: "Space", cls: "of-sound-transport__play", onClick: () => ws.transport.toggle() });
  const position = h("output.of-sound-transport__position", { "aria-label": t("Position") });
  const speech = () => ws.model().start === "speech";
  const tempo = numField({ label: "BPM", title: N_("Tempo in beats per minute"), value: ws.model().tempo[0].bpm, min: 20, max: 400, precision: 2, onInput: (bpm) => setTempo(bpm), onChange: (bpm) => setTempo(bpm) });
  function setTempo(bpm) {
    const [first, ...rest] = ws.model().tempo;
    ws.run({ op: "song.update", set: { tempo: [{ ...first, bpm }, ...rest] } }, N_("Change Tempo"), { coalesce: "tempo" });
  }
  // a place without an audio device: the clock runs, nothing is heard
  const silent = ws.runtime.kind === "silent" ? h("span.of-sound-transport__note", { title: t("There is no sound output here. You can build and save, but you will not hear anything.") }, h("sl-icon", { name: "info-circle", "aria-hidden": "true" }), t("Preview without sound")) : null;
  const el = h("div.of-sound-transport", { role: "toolbar", "aria-label": t("Playback") }, toStart, play, position, tempo.el, h("span.of-sound-transport__space"), silent);

  let playing = null;
  const tick = () => {
    const at = ws.transport.position();
    position.textContent = speech() ? formatClock(at, ws.model().rate) : formatBars(ws.model(), framesToTicks(ws.model(), at));
    if (playing === ws.transport.playing) return;
    playing = ws.transport.playing;
    play.querySelector("sl-icon").name = playing ? "anim-pause" : "anim-play";
    play.setAttribute("aria-pressed", String(playing));
  };
  const update = () => {
    tempo.set(ws.model().tempo[0].bpm);
    tempo.el.hidden = speech();
    tick();
  };
  // what the listener has to know; the same message at most every half minute
  const said = new Map();
  ws.on("problem", ({ code }) => {
    if (!PROBLEMS[code] || performance.now() - (said.get(code) ?? -Infinity) < 30000) return;
    said.set(code, performance.now());
    ws.app.toast(t(PROBLEMS[code]), "warning", 6000);
  });
  ws.on("model", update);
  ws.on("transport", tick);
  ws.on("frame", tick);
  update();
  return { el };
}

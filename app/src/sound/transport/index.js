// The transport bar: play, record, loop, metronome, position, tempo and loudness.
//
//   mountTransport(ws) → { el, destroy }        COMMANDS (commands/sound.js)
//   turnLoop(ws)        one press on the loop button: off → whole song → part → off (engine/sound/loop.js ▸ nextLoop)
//   loopPart(ws)        what can be repeated as a part: around the selection, else the last part, else the section here; or null
//   tapTempo() → (now) => bpm | null            pure; the middle of the last taps, a pause of two seconds begins again
//
// The record button runs the command "sound.record" (beat/): what is played on the pads and keys is written down. The metronome is a part of the played plan only (engine/sound/click.js).
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { button, iconButton, numField } from "../../ui/controls.js";
import { formatBars, formatClock, framesToTicks } from "../../engine/sound/time.js";
import { nextLoop, songRange } from "../../engine/sound/loop.js";
import { clipSpan } from "../../engine/sound/validate.js";
import { own } from "../../engine/sound/model.js";

const METERS = ["4/4", "3/4", "2/4", "5/4", "6/8", "7/8", "12/8"];

export function loopPart(ws) {
  const m = ws.model();
  const { view, clips } = ws.session;
  const spans = clips.filter((id) => own(m.clips, id)).map((id) => clipSpan(m, m.clips[id]));
  if (spans.length) return [framesToTicks(m, Math.min(...spans.map((s) => s.start))), framesToTicks(m, Math.max(...spans.map((s) => s.end)))];
  if (view.loop) return view.loop;
  const at = framesToTicks(m, ws.transport.position());
  const here = Object.values(m.sections).find((s) => at >= s.at && at < s.at + s.len);
  return here ? [here.at, here.at + here.len] : null;
}
/** What the button shows: a part that is the whole song is the whole song (a beat turns like that by itself). */
export function loopShown(ws) {
  const { loop, loopMode } = ws.session;
  return loopMode === "part" && loop[0] === 0 && loop[1] === songRange(ws.model()).ticks[1] ? "song" : loopMode;
}
export function turnLoop(ws) {
  if (ws.preview?.playing) return ws.preview.turn(); // L belongs to what is heard
  const part = loopPart(ws);
  const now = ws.session.loopMode === "part" ? "part" : loopShown(ws);
  const next = nextLoop(ws.model(), now, part);
  ws.set(next === "part" ? { loop: part } : { loopMode: next });
}

export function tapTempo() {
  let taps = [];
  return (now) => {
    if (now - (taps.at(-1) ?? -Infinity) > 2000) taps = [];
    taps = [...taps.slice(-8), now];
    if (taps.length < 3) return null;
    const gaps = taps.slice(1).map((x, i) => x - taps[i]).sort((a, b) => a - b);
    const mid = gaps.slice(Math.floor((gaps.length - 1) / 4), Math.ceil((3 * gaps.length + 1) / 4));
    const bpm = 60000 / (mid.reduce((a, b) => a + b, 0) / mid.length);
    return Math.max(20, Math.min(400, Math.round(bpm * 2) / 2));
  };
}

const tap = tapTempo();
export function setTempo(ws, bpm) {
  const [first, ...rest] = ws.model().tempo;
  ws.run({ op: "song.update", set: { tempo: [{ ...first, bpm }, ...rest] } }, N_("Change Tempo"), { coalesce: "tempo" });
}
const tapNow = (ws) => {
  const bpm = tap(performance.now());
  if (bpm) setTempo(ws, bpm);
};
const musical = (ws) => ws.model().start !== "speech";

export const COMMANDS = [
  { id: "sound.play", label: N_("Play or Stop"), icon: "of:anim-play", menu: "Playback", run: (ws) => ws.transport.toggle(), checked: (ws) => ws.transport.active },
  { id: "sound.toStart", label: N_("Back to the Start"), icon: "of:anim-start", menu: "Playback", run: (ws) => ws.transport.seek(0) },
  { id: "sound.loop", label: N_("Loop"), icon: "repeat", shortcut: "L", menu: "Playback", group: 2, run: turnLoop, checked: (ws) => !!ws.session.loop },
  { id: "sound.loop.song", label: N_("Loop the Whole Song"), icon: "repeat", menu: "Playback", group: 2, run: (ws) => ws.set({ loopMode: "song" }), checked: (ws) => loopShown(ws) === "song" },
  { id: "sound.loop.part", label: N_("Loop the Selection"), icon: "repeat", shortcut: "Shift+L", menu: "Playback", group: 2, enabled: (ws) => !!loopPart(ws), run: (ws) => ws.set({ loop: loopPart(ws) }), checked: (ws) => loopShown(ws) === "part" },
  { id: "sound.metronome", label: N_("Metronome"), icon: "stopwatch", shortcut: "C", menu: "Playback", group: 2, enabled: musical, run: (ws) => ws.set({ click: !ws.session.click }), checked: (ws) => !!ws.session.click },
  { id: "sound.restart", label: N_("Restart Audio"), icon: "arrow-clockwise", menu: "Playback", group: 3, run: (ws) => ws.transport.restart() },
  { id: "sound.tap", label: N_("Tap Tempo"), icon: "hand-index-thumb", shortcut: "T", menu: "Playback", group: 2, enabled: musical, run: tapNow },
];

/** Problems of the runtime (platform/sound/index.js) in words for the person at the keyboard. */
const PROBLEMS = {
  "too-slow": N_("This device cannot keep up, so the sound may crackle. Close other programs or mute a track."),
  "engine-lost": N_("The sound stopped working for a moment and was started again."),
  "no-answer": N_("The sound output does not answer. Trying again…"),
  "effect-failed": N_("An effect of this song does not work here and is left out."),
};

/** Why nothing plays (transport/player.js ▸ problem); all of them have one button, which starts everything anew. */
const FAILED = {
  load: N_("The sound could not be loaded. Check your internet connection, then restart the audio."),
  "no-output": N_("No sound output was found. Connect speakers or headphones, then restart the audio."),
  blocked: N_("The browser or the computer holds the sound back. Restart the audio to hear your song."),
  lost: N_("The sound stopped and did not come back by itself. Your song is safe. Try again when speakers or headphones are connected."),
};
const LOOPS = {
  off: { state: N_("Off"), tip: N_("Loop is off: playing stops at the end. Click to repeat the whole song.") },
  song: { state: N_("Whole song"), tip: N_("The whole song is repeated without end. Click for the selected part, or to turn it off.") },
  part: { state: N_("Part"), tip: N_("Only the marked part is repeated without end. Click to turn it off.") },
};

export function mountTransport(ws) {
  const run = (id) => () => ws.app.run(id);
  const toStart = iconButton({ icon: "anim-start", lib: "of", label: N_("Back to the Start"), shortcut: "Enter", onClick: () => ws.transport.seek(0) });
  const play = iconButton({ icon: "anim-play", lib: "of", label: N_("Play or Stop"), shortcut: "Space", cls: "of-sound-transport__play", onClick: () => ws.transport.toggle() });
  const record = iconButton({ icon: "record", label: N_("Record"), cls: "of-sound-transport__record", onClick: run("sound.record") });
  const loopState = h("span.of-sound-transport__loopstate");
  const loop = h("button.of-btn.of-sound-transport__loop", { type: "button", "aria-keyshortcuts": "L", onclick: run("sound.loop") }, h("sl-icon", { name: "repeat", "aria-hidden": "true" }), h("span", t("Loop")), loopState);
  const click = iconButton({ icon: "stopwatch", label: N_("Metronome"), shortcut: "C", onClick: run("sound.metronome") });
  const bars = h("b.of-sound-transport__bars");
  const clock = h("span.of-sound-transport__clock");
  const position = h("output.of-sound-transport__position", { "aria-label": t("Position"), "aria-live": "off" }, bars, clock);
  const tempo = numField({ label: "BPM", title: N_("Tempo in beats per minute"), value: ws.model().tempo[0].bpm, min: 20, max: 400, precision: 2, onInput: (bpm) => setTempo(ws, bpm), onChange: (bpm) => setTempo(ws, bpm) });
  const tapping = button(N_("Tap"), null, { cls: "of-sound-transport__tap", title: t("Tap along to set the tempo (T)") });
  tapping.addEventListener("pointerdown", (e) => !e.button && tapNow(ws)); // at the touch, not at the release
  tapping.addEventListener("click", (e) => !e.detail && tapNow(ws));
  const meter = h("select.of-sound-transport__meter", { "aria-label": t("Beats in a bar"), "data-tip": t("Beats in a bar"), onchange: () => setMeter(meter.value) });
  function setMeter(value) {
    const [num, den] = value.split("/").map(Number);
    const [first, ...rest] = ws.model().meter;
    ws.run({ op: "song.update", set: { meter: [{ ...first, num, den }, ...rest] } }, N_("Change Meter"));
    meter.blur(); // letters are shortcuts again
  }
  const loud = h("output.of-sound-transport__loud", { "data-tip": t("Loudness of the last three seconds. Music services play songs at about −14 LUFS.") });
  // a place without an audio device: the clock runs, nothing is heard
  const silent = ws.runtime.kind === "silent" ? h("span.of-sound-transport__note", { title: t("There is no sound output here. You can build and save, but you will not hear anything.") }, h("sl-icon", { name: "info-circle", "aria-hidden": "true" }), t("Preview without sound")) : null;
  const music = h("span.of-sound-transport__music", tempo.el, tapping, meter);
  const why = h("span");
  const notice = h("div.of-sound-transport__failed", { role: "alert", hidden: true }, h("sl-icon", { name: "exclamation-triangle", "aria-hidden": "true" }), why, button(N_("Try again"), () => ws.transport.restart(), { variant: "primary" }));
  const bar = h("div.of-sound-transport", { role: "toolbar", "aria-label": t("Playback") }, toStart, play, record, loop, click, position, music, h("span.of-sound-transport__space"), silent, loud);
  const el = h("div.of-sound-transport__area", bar, notice);

  let shown = null;
  let spoken = 0;
  const tick = () => {
    const m = ws.model();
    const at = ws.transport.position();
    const time = formatClock(at, m.rate);
    bars.textContent = musical(ws) ? formatBars(m, framesToTicks(m, at)) : time;
    clock.textContent = musical(ws) ? time : "";
    const now = performance.now();
    if (now - spoken > 250) {
      spoken = now;
      const { lufs } = ws.runtime.meters().master;
      loud.textContent = lufs === null || lufs === undefined || lufs < -60 ? "– LUFS" : [lufs.toFixed(1).replace("-", "−"), "LUFS"].join(" ");
    }
    const { state, problem, active } = ws.transport;
    const key = `${state}/${problem}`;
    if (shown === key) return;
    shown = key;
    play.querySelector("sl-icon").name = active ? "anim-pause" : "anim-play";
    play.setAttribute("aria-pressed", String(active));
    play.setAttribute("aria-busy", String(state === "loading"));
    notice.hidden = state !== "failed";
    if (state === "failed") why.textContent = t(FAILED[problem] || FAILED.lost);
  };
  const pressed = (b, on) => {
    b.setAttribute("aria-pressed", String(!!on));
    b.classList.toggle("active", !!on);
  };
  function session() {
    const mode = loopShown(ws);
    pressed(loop, mode !== "off");
    loop.dataset.mode = mode;
    loopState.textContent = t(LOOPS[mode].state);
    loop.dataset.tip = `${t(LOOPS[mode].tip)} (L)`;
    pressed(click, ws.session.click);
  }
  function recording() {
    const c = ws.app.commands.get("sound.record");
    record.disabled = !c || !ws.app.isEnabled("sound.record");
    // it writes down pads and keys; recording a microphone is not possible yet
    record.dataset.tip = record.disabled ? t("Choose an instrument track to record what you play") : t("Record what you play on the pads and keys (Shift+R)");
    record.setAttribute("aria-label", record.dataset.tip);
    pressed(record, c?.checked?.(ws.app));
  }
  const update = () => {
    const m = ws.model();
    tempo.set(m.tempo[0].bpm);
    const now = `${m.meter[0].num}/${m.meter[0].den}`;
    if (meter.value !== now) {
      meter.replaceChildren(...[...new Set([...METERS, now])].map((x) => h("option", { value: x }, x)));
      meter.value = now;
    }
    music.hidden = click.hidden = !musical(ws);
    session();
    recording();
    tick();
  };
  // what the listener has to know; the same message at most every half minute
  const said = new Map();
  ws.on("problem", ({ code }) => {
    if (!PROBLEMS[code] || performance.now() - (said.get(code) ?? -Infinity) < 30000) return;
    said.set(code, performance.now());
    ws.app.toast(t(PROBLEMS[code]), "warning", 6000);
  });
  ws.on("empty", () => ws.app.toast(t("There is nothing to play yet. Add a pattern or a recording first."), "neutral", 4000));
  ws.on("model", update);
  ws.on("session", () => (session(), recording()));
  ws.on("transport", () => (recording(), tick()));
  ws.on("frame", tick);
  const off = ws.app.on("commands", recording);
  session();
  update();
  return { el, destroy: () => off?.() };
}

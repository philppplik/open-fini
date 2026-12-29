// Listening before choosing: a pattern or a kit from the library plays in the tempo of the open song and without
// changing it, in a loop until it is stopped, or once. It has a player of its own; the song stops for it, and it stops for the song.
//
//   mountPreview(ws, onChange) → { toggle(id, { pattern?, kit? }), playing: id | null, loop, turn(), stop(), destroy() }
//       turn()  the loop on or off, also while it plays; ws.preview is this object, so the key L finds it
import { t } from "../../i18n/index.js";
import { createSoundRuntime } from "../../platform/sound/index.js";
import { compilePlan } from "../../engine/sound/plan.js";
import { KITS, PATTERNS, beatSong } from "../presets/index.js";
import { createPlayer } from "../transport/player.js";
import { beatOf } from "./state.js";

/** The song that is heard: a pattern on the kit of the open song, or a kit with the pattern of the open song. */
export function previewSong(model, { pattern, kit }, { instrument = null, now = null } = {}) {
  const m = beatSong({ kit: kit || KITS[1], preset: pattern || PATTERNS[0] });
  if (!kit && instrument) Object.assign(m, { instruments: { i1: instrument }, sources: model.sources, media: model.media });
  if (!pattern && now) {
    const { id, ...own } = now;
    m.patterns.p1 = own;
    m.clips.c1 = { ...m.clips.c1, len: own.len * Math.max(1, Math.ceil(m.clips.c1.len / own.len)) };
  }
  return { ...m, rate: model.rate, tempo: [{ at: 0, bpm: model.tempo[0].bpm }], swing: model.swing };
}

export function mountPreview(ws, onChange) {
  const beat = beatOf(ws);
  const kept = ws.session.view;
  let plan = null;
  let playing = null;
  let player = null; // made with the first press
  const say = (id) => ((playing = id), onChange(id));
  const over = () => playing && say(null);
  const looping = () => kept.previewLoop !== false;
  function open() {
    player = createPlayer({ runtime: createSoundRuntime(), plan: () => plan, media: ws.mediaOf, range: () => (looping() ? [0, plan.length] : null) });
    player.on(() => {
      if (!player.active) over();
      if (player.state === "failed") ws.app.toast(t("This cannot be heard right now. Press Play again to restart the audio."), "warning", 5000);
    });
  }
  const preview = {
    get playing() {
      return playing;
    },
    get loop() {
      return looping();
    },
    async toggle(id, what) {
      if (playing === id) return preview.stop();
      if (ws.transport.active) ws.transport.stop();
      const now = beat.pattern();
      plan = compilePlan(previewSong(ws.model(), what, { instrument: beat.kit(), now: beat.kit() && now && Object.keys(now.lanes).length ? now : null }));
      if (!player) open();
      say(id);
      await player.start(0);
    },
    turn() {
      kept.previewLoop = !looping();
      if (player?.active) player.loop();
      onChange(playing);
    },
    stop() {
      player?.stop();
      over();
    },
    destroy() {
      offs.forEach((off) => off());
      preview.stop();
      player?.dispose();
      if (ws.preview === preview) ws.preview = null;
    },
  };
  const offs = [ws.on("transport", () => ws.transport.active && preview.stop()), ws.on("away", preview.stop)];
  ws.preview = preview;
  return preview;
}

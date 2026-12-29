// sound_new, sound_play and sound_export: what is not an edit of the song.
import { emptyModel, protectMaster, starterModel } from "../../../engine/sound/model.js";
import { loopFrames, songRange } from "../../../engine/sound/loop.js";
import { keepLoop } from "../../../engine/sound/step.js";
import { ticksToFrames } from "../../../engine/sound/time.js";
import { bad, barAt, fail, lengthAt, songOf, ticksAt } from "./song.js";

export async function create({ app }, a) {
  if (app.prefs && !app.prefs.labsSound) fail("not_allowed", "The Sound Studio is a Labs preview and is switched off.", { hint: "Ask the person to turn on Settings ▸ Labs ▸ Sound Studio. Only they can do that." });
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const model = a.start === "empty" ? emptyModel({ title: a.title, seed }) : starterModel(a.start, { title: a.title, seed });
  if (a.tempo) model.tempo = [{ at: 0, bpm: a.tempo }];
  const { openSoundModel } = await import("../../../sound/index.js");
  openSoundModel(app, protectMaster(model), { title: a.title, start: a.start });
  return { summary: `Opened the new song “${a.title}”.`, title: a.title, next: "Read it with sound_describe, then add tracks with sound_track, clips with sound_clip and notes with sound_notes." };
}

const FAILED = {
  "no-output": "No sound output was found. The person has to connect speakers or headphones and press Restart Audio.",
  blocked: "The browser holds the sound back until the person clicks. Ask them to press Play or Restart Audio.",
};
/** The state of the player once it is known whether the start worked. */
const settled = (player, ms = 8000) =>
  new Promise((done) => {
    const over = () => (off(), clearTimeout(timer), done(player.state));
    const timer = setTimeout(over, ms);
    const off = player.on(() => player.state !== "loading" && over());
  });

export async function play(ctx, a) {
  const w = songOf(ctx);
  const { ws, doc, model } = w;
  if (!a.playback && !a.loop) bad("playback", "say start or stop, or set the loop");
  if (a.playback && !ws) fail("needs_window", ctx.app ? "The song is not shown. Ask the person to switch to it in the Sound Studio." : "Playing needs the OpenFini window. A file can only get its loop here.");
  if (a.loop === "part" && a.bars === undefined && !model.loop?.len) bad("bars", "say how many bars are repeated");
  const said = [];
  if (a.loop) {
    const at = a.loop === "part" && a.bars !== undefined ? ticksAt(model, a.bar) : model.loop?.at;
    const len = a.loop === "part" && a.bars !== undefined ? lengthAt(model, at, a.bars) : model.loop?.len;
    if (ws) ws.set(a.loop === "song" ? { loopMode: "song" } : { loop: a.loop === "part" ? [at || 0, (at || 0) + len] : null });
    else keepLoop(doc, { mode: a.loop, ...(len && { at: at || 0, len }) });
    said.push(a.loop === "off" ? "The loop is off." : a.loop === "song" ? `The whole song repeats (up to bar ${barAt(model, songRange(model).ticks[1])}).` : `Bar ${barAt(model, at || 0)} up to ${barAt(model, (at || 0) + len)} repeats.`);
  }
  let state = ws?.transport.state;
  if (a.playback === "stop") {
    ws.transport.stop();
    state = ws.transport.state;
    said.push("Stopped.");
  } else if (a.playback === "start") {
    if (!Object.keys(model.clips).length && !loopFrames(model, ws.session.loopMode, ws.session.loop)) fail("failed", "There is nothing to play yet. Add a clip with notes first.");
    const done = settled(ws.transport);
    ws.transport.start(ticksToFrames(model, ticksAt(model, a.bar)));
    state = await done;
    if (state !== "playing") fail("failed", FAILED[ws.transport.problem] || "The song could not be played. The person can press Restart Audio in the Sound Studio.");
    said.push(`Playing from bar ${a.bar}.`);
  }
  return { summary: said.join(" "), ...(state && { state }) };
}

export async function save(ctx, a) {
  const { ws } = songOf(ctx);
  if (!ws) fail("needs_window", "The song is not shown. Ask the person to switch to it in the Sound Studio.");
  const { saveSong, silentSong } = await import("../../../sound/export/index.js");
  if (silentSong(ws)) fail("failed", "There is nothing to hear in this song yet.");
  const name = await saveSong(ws, { loop: a.loop, bits: a.bits }, { signal: ctx.signal });
  return { summary: name ? `Saved as ${name}.` : "The person did not save the file.", saved: !!name, ...(name && { name }) };
}

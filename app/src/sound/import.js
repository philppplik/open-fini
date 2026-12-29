// Puts a sound file into a song.
//
//   songFromFile(app, file) → doc         a new song with the file on an audio track
//   addToSong(ws, file, { at }) → ids     a new audio track in the open song, at the playhead
//
// Both throw when the file cannot be decoded, and an error with the code "too-long" when it does not fit into memory:
// a song holds its recordings decoded while it plays.
import { t, N_ } from "../i18n/index.js";
import { applyAll } from "../engine/sound/ops.js";
import { emptyModel, newId, protectMaster } from "../engine/sound/model.js";
import { framesToTicks } from "../engine/sound/time.js";
import { typeOfName } from "../platform/file-types.js";
import { slice } from "../scene/media-data.js";
import { openSoundModel } from "./index.js";

const MINUTES = 90;
const stem = (name) => name.replace(/\.[^.]+$/, "") || name;

/** Seconds of a file as its header tells them, or 0. */
function lengthOf(blob) {
  const url = URL.createObjectURL(blob);
  const el = new Audio();
  el.preload = "metadata";
  return new Promise((done) => {
    const timer = setTimeout(done, 5000, 0);
    el.onloadedmetadata = () => (clearTimeout(timer), done(Number.isFinite(el.duration) ? el.duration : 0));
    el.onerror = () => (clearTimeout(timer), done(0));
    el.src = url;
  }).finally(() => {
    el.removeAttribute("src");
    URL.revokeObjectURL(url);
  });
}

async function trackOps(file, rate, at) {
  const bytes = file.bytes || (await slice(file.source, 0)); // a song holds its recordings
  if ((await lengthOf(new Blob([bytes], { type: file.mime }))) > MINUTES * 60) throw Object.assign(new Error(t("“{name}” is longer than {n} minutes. The Sound Studio cannot open files of that length yet.", { name: file.name, n: MINUTES })), { code: "too-long" });
  const ctx = new OfflineAudioContext(1, 1, rate);
  const audio = await ctx.decodeAudioData(bytes.slice().buffer); // it takes the bytes away
  const [source, track] = [newId("s"), newId("t")];
  const name = stem(file.name).slice(0, 120);
  return {
    track,
    ops: [
      { op: "source.create", id: source, fields: { rate, channels: Math.min(2, audio.numberOfChannels), frames: audio.length, name }, media: { mime: file.mime || typeOfName(file.name)?.mime || "audio/mpeg", name: file.name, bytes } },
      { op: "track.create", id: track, type: "audio", fields: { name } },
      { op: "clip.create", track, fields: { src: source, at } },
    ],
  };
}

export async function songFromFile(app, file) {
  const title = stem(file.name);
  const empty = protectMaster(emptyModel({ title, seed: crypto.getRandomValues(new Uint32Array(1))[0] }));
  const { ops } = await trackOps(file, empty.rate, 0);
  return openSoundModel(app, applyAll(empty, ops).model, { title });
}

export async function addToSong(ws, file, { at = framesToTicks(ws.model(), ws.transport.position()) } = {}) {
  const { track, ops } = await trackOps(file, ws.model().rate, Math.max(0, Math.round(at)));
  ws.run(ops, N_("Add Recording"));
  ws.set({ tracks: [track], clips: [] });
  return [track];
}

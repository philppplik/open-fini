// Puts a sound file into a song.
//
//   songFromFiles(app, files, onError) → doc  a new song with each file on an audio track
//   addToSong(ws, files, { at, track }) → ids of the clips       into the open song, at the playhead
//   importInto(ws, files, { at, track })                        the same, and tells the person what went wrong
//
// Both throw when the file cannot be decoded, and an error with the code "too-long" when it does not fit into memory:
// a song holds its recordings decoded while it plays.
import { t, N_ } from "../i18n/index.js";
import { applyAll } from "../engine/sound/ops.js";
import { emptyModel, newId, protectMaster } from "../engine/sound/model.js";
import { framesToTicks, ticksToFrames } from "../engine/sound/time.js";
import { typeOfName } from "../platform/file-types.js";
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
  if ((await lengthOf(new Blob([file.bytes], { type: file.mime }))) > MINUTES * 60) throw Object.assign(new Error(t("“{name}” is longer than {n} minutes. The Sound Studio cannot open files of that length yet.", { name: file.name, n: MINUTES })), { code: "too-long" });
  const ctx = new OfflineAudioContext(1, 1, rate);
  const audio = await ctx.decodeAudioData(file.bytes.slice().buffer); // it takes the bytes away
  const [source, track] = [newId("s"), newId("t")];
  const name = stem(file.name).slice(0, 120);
  return {
    track,
    ops: [
      { op: "source.create", id: source, fields: { rate, channels: Math.min(2, audio.numberOfChannels), frames: audio.length, name }, media: { mime: typeOfName(file.name)?.mime || file.mime, name: file.name, bytes: file.bytes } },
      { op: "track.create", id: track, type: "audio", fields: { name } },
      { op: "clip.create", track, fields: { src: source, at } },
    ],
  };
}

/** A new song from one file, or from several that belong together: each on a track of its own from the start. */
export async function songFromFiles(app, files, onError) {
  const title = stem(files[0].name);
  let model = protectMaster(emptyModel({ title, seed: crypto.getRandomValues(new Uint32Array(1))[0] }));
  let any = false;
  for (const file of files) {
    try {
      const { ops } = await trackOps(file, model.rate, 0);
      model = applyAll(model, ops).model;
      any = true;
    } catch (err) {
      onError(file, err);
    }
  }
  return any ? openSoundModel(app, model, { title }) : null;
}

/**
 * Files into the open song, as one step back. On an audio track they follow each other; without one, each gets a track
 * of its own at the same place, as the parts of one recording need it.
 */
export async function addToSong(ws, files, { at = framesToTicks(ws.model(), ws.transport.position()), track = null } = {}) {
  const parts = [];
  for (const file of files) {
    try {
      parts.push(await trackOps({ ...file, mime: typeOfName(file.name)?.mime || file.mime }, ws.model().rate, 0));
    } catch (err) {
      throw Object.assign(err, { file });
    }
  }
  const m = ws.model(); // after the wait: the song may have changed
  const place = Math.max(0, Math.round(at));
  const onto = track && m.tracks[track]?.type === "audio" ? track : null;
  let frame = ticksToFrames(m, place);
  const ops = parts.flatMap(({ ops: [source, made, clip] }) => {
    const here = { ...clip, track: onto || made.id, fields: { ...clip.fields, at: onto ? framesToTicks(m, frame) : place } };
    frame += source.fields.frames;
    return onto ? [source, here] : [source, made, here];
  });
  const ids = ws.run(ops, N_("Add Recording"));
  const clips = ids.filter((id) => ws.model().clips[id]);
  ws.set({ tracks: [...new Set(clips.map((id) => ws.model().clips[id].track))], clips });
  return clips;
}

/** The same with trouble told to the person. All files or none, so nobody has to look for the missing one. */
export async function importInto(ws, files, place) {
  const { explainMedia } = await import("../ui/open-media.js");
  let now = null;
  try {
    for (now of files) if (!now.bytes) return explainMedia(ws.app, now);
    return await addToSong(ws, files, place);
  } catch (err) {
    return explainMedia(ws.app, err.file || now, err);
  }
}

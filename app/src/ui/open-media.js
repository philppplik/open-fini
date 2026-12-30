// Opens a video, a song or a recording directly (File ▸ Open, drop, command line, "Open with"). Loaded on first use.
//
//   openMedia(app, file) → doc | null
//
// A video becomes a film in the Scene Studio: its size, its frame rate, its length, the clip on the timeline. Sound
// becomes a song in the Sound Studio with the file on an audio track. `file.dropped` with an open film or song: the
// file goes in there. The Sound Studio is a Labs preview; while it is off, a dialog offers to turn it on or to use the
// Scene Studio. A file this computer cannot play is explained, never opened as an empty document.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { MEDIA_LIMIT } from "../platform/common.js";
import { typeOfName } from "../platform/file-types.js";
import { openDialog } from "./dialogs.js";

const stem = (name) => name.replace(/\.[^.]+$/, "") || name;

/** The common frame rate next to a measured one: containers with rounded times say 59.9 for 59.94. */
export function commonRate(fps) {
  if (!(fps > 0)) return 30;
  const near = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 120].reduce((a, b) => (Math.abs(b - fps) < Math.abs(a - fps) ? b : a));
  return Math.abs(near - fps) / fps < 0.01 ? near : Math.min(120, Math.max(1, Math.round(fps)));
}

/**
 * Frames per second from the times of the frames (µs, sorted): the average step between two frames, without the steps that
 * are none: a time that is there twice (some encoders write a key frame again) and gaps where a recording lost frames.
 */
export function rateOf(times = []) {
  const steps = times.slice(1).map((x, i) => x - times[i]).filter((x) => x > 0).sort((a, b) => a - b);
  const typical = steps[steps.length >> 1];
  const real = steps.filter((x) => x > typical / 2 && x < typical * 1.5);
  return commonRate(real.length ? (real.length * 1e6) / real.reduce((a, b) => a + b, 0) : 0);
}

/** Frames per second of a video; 30 when the times of its frames cannot be read. */
async function frameRate(file) {
  const { demuxVideo } = await import("../scene/demux.js");
  return rateOf(demuxVideo(file.bytes, file.mime)?.times);
}

function explain(title, text) {
  openDialog({ title, body: h("p.of-dialog__text", text), width: 480, buttons: [{ label: t("OK"), variant: "primary", onClick: (close) => close() }] });
  return null;
}

/** Videos and sound are held in memory; a file beyond the limit is not even read. */
function tooLarge({ name, size }) {
  return explain(t("“{name}” is too large", { name }), t("It has {size} GB. OpenFini opens videos and sound up to {limit} MB for now. Make a smaller copy, or cut it into parts with the program it comes from.", { size: (size / 1e9).toFixed(1), limit: MEDIA_LIMIT / 1e6 }));
}

function cannotPlay(name, video) {
  return explain(t("This computer cannot play “{name}”", { name }), video ? t("Its video format is not supported here, or the file is damaged. Save it as MP4 (H.264) with the program it comes from and open it again.") : t("Its sound format is not supported here, or the file is damaged. Save it as MP3 or WAV with the program it comes from and open it again."));
}

/** Why a sound file did not get into a song. */
export function explainMedia(app, file, err) {
  if (!file.bytes) return tooLarge(file);
  if (err.code !== "too-long") return cannotPlay(file.name, false);
  app.toast(err.message, "warning", 8000);
  return null;
}

async function newFilm(app, file, video) {
  const [{ probeMedia }, { referTo }, M, { newScene }] = await Promise.all([import("../scene/media.js"), import("../scene/media-refs.js"), import("../scene/model.js"), import("../scene/host.js")]);
  let item;
  try {
    item = await probeMedia(file.bytes, file.name, file.mime);
  } catch {
    return cannotPlay(file.name, video);
  }
  await referTo(item, file);
  const title = stem(file.name);
  const empty = M.emptyScene({ title, ...(video && { width: item.w, height: item.h, fps: await frameRate(file) }) });
  const { model, id } = M.addMedia(empty, item);
  return newScene(app, { title, model: M.placeMedia(model, id, { start: 0 }).model });
}

async function newSong(app, file) {
  const { songFromFile } = await import("../sound/import.js");
  try {
    return await songFromFile(app, file);
  } catch (err) {
    return explainMedia(app, file, err);
  }
}

function askForSound(app, file) {
  openDialog({
    title: t("Open “{name}”", { name: file.name }),
    body: h("p.of-dialog__text", t("The Sound Studio opens music and recordings. It is a preview and is switched off.")),
    width: 520,
    buttons: [
      { label: t("Open in Scene Studio"), onClick: (close) => (close(), newFilm(app, file, false)) },
      { label: t("Turn on Sound Studio"), variant: "primary", onClick: (close) => (close(), app.setPref("labsSound", true), newSong(app, file)) },
    ],
  });
  return null;
}

export async function openMedia(app, file) {
  if (!file.bytes) return tooLarge(file);
  const { kind, mime } = typeOfName(file.name);
  const video = kind === "video";
  file = { ...file, mime }; // the system often gives none
  const open = file.dropped ? app.doc?.office?.kind : null;
  if (open === "scene" && app.studio === "scene" && app.sceneUI) {
    await app.sceneUI.importFiles([file], { place: true });
    return null;
  }
  if (video) return newFilm(app, file, true);
  if (open === "sound" && app.studio === "sound" && app.soundUI && !app.soundUI.readOnly) {
    await (await import("../sound/import.js")).importInto(app.soundUI, [file]);
    return null;
  }
  return app.prefs.labsSound ? newSong(app, file) : askForSound(app, file);
}

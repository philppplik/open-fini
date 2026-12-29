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
import { LARGE_MEDIA, typeOfName } from "../platform/file-types.js";
import { platform } from "../platform/index.js";
import { openDialog } from "./dialogs.js";

const stem = (name) => name.replace(/\.[^.]+$/, "") || name;

/** The common frame rate next to a measured one: containers with rounded times say 59.9 for 59.94. */
export function commonRate(fps) {
  if (!(fps > 0)) return 30;
  const near = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 120].reduce((a, b) => (Math.abs(b - fps) < Math.abs(a - fps) ? b : a));
  return Math.abs(near - fps) / fps < 0.01 ? near : Math.min(120, Math.max(1, Math.round(fps)));
}

/** Frames per second of a video, measured from the times of its frames; 30 when they cannot be read. */
async function frameRate(file) {
  const [{ demuxVideo }, { headOf }] = await Promise.all([import("../scene/demux.js"), import("../scene/media-data.js")]);
  const head = file.source ? await headOf(file.source) : file.bytes;
  const times = head && demuxVideo(head, file.mime, file.source ? { total: file.source.size } : {})?.times;
  // a WebM / MKV in parts: the length of a frame stands in the header of the track (DefaultDuration, nanoseconds)
  if (!times && file.source && head) {
    const at = head.findIndex((b, i) => b === 0x23 && head[i + 1] === 0xe3 && head[i + 2] === 0x83 && head[i + 3] === 0x84);
    if (at >= 0) return commonRate(1e9 / new DataView(head.buffer, head.byteOffset).getUint32(at + 4));
  }
  return commonRate(times?.length > 1 ? ((times.length - 1) * 1e6) / (times.at(-1) - times[0]) : 0);
}

function cannotPlay(name, video) {
  openDialog({
    title: t("This computer cannot play “{name}”", { name }),
    body: h("p.of-dialog__text", video ? t("Its video format is not supported here, or the file is damaged. Save it as MP4 (H.264) with the program it comes from and open it again.") : t("Its sound format is not supported here, or the file is damaged. Save it as MP3 or WAV with the program it comes from and open it again.")),
    width: 480,
    buttons: [{ label: t("OK"), variant: "primary", onClick: (close) => close() }],
  });
  return null;
}

async function newFilm(app, file, video) {
  const [{ probeMedia }, { referTo }, M, { newScene }] = await Promise.all([import("../scene/media.js"), import("../scene/media-refs.js"), import("../scene/model.js"), import("../scene/host.js")]);
  let item;
  try {
    item = await probeMedia(file.source || file.bytes, file.name, file.mime);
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
    if (err.code !== "too-long") return cannotPlay(file.name, false);
    app.toast(err.message, "warning", 8000);
    return null;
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

/**
 * A large video that was dropped has no path on the desktop, so it could only be copied into memory: the person picks it
 * once more in the file dialog. Returns null for files that can be read as they are.
 */
export function pickInstead(app, file) {
  if (!platform.streams || file.size < LARGE_MEDIA || typeOfName(file.name)?.kind !== "video") return null;
  const type = file.name.split(".").pop().toLowerCase();
  return new Promise((done) => {
    let next = null;
    openDialog({
      title: t("“{name}” is a large file", { name: file.name }),
      body: h("p.of-dialog__text", t("Choose it once more, so OpenFini can play it from where it is instead of copying it into memory.")),
      width: 480,
      onClose: () => done(next),
      buttons: [
        { label: t("Cancel"), onClick: (close) => close() },
        { label: t("Choose the File…"), variant: "primary", onClick: (close) => ((next = platform.openFiles({ accept: [{ name: file.name, extensions: [type] }], large: true })), close()) },
      ],
    });
  }).then((picked) => picked || []);
}

export async function openMedia(app, file) {
  const video = typeOfName(file.name)?.kind === "video";
  const open = file.dropped ? app.doc?.office?.kind : null;
  if (open === "scene" && app.studio === "scene" && app.sceneUI) {
    await app.sceneUI.importFiles([file], { place: true });
    return null;
  }
  if (video) return newFilm(app, file, true);
  if (open === "sound" && app.studio === "sound" && app.soundUI && !app.soundUI.readOnly) {
    const { addToSong } = await import("../sound/import.js");
    try {
      await addToSong(app.soundUI, file);
    } catch (err) {
      if (err.code === "too-long") app.toast(err.message, "warning", 8000);
      else cannotPlay(file.name, false);
    }
    return null;
  }
  return app.prefs.labsSound ? newSong(app, file) : askForSound(app, file);
}

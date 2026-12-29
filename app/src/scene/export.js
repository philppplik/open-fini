// Scene Studio export (docs/scene-studio.md ▸ Export): renders the sequence frame by frame with exactly seeked
// sources (scene/frames.js), encodes with WebCodecs and writes the container itself (scene/mux.js). Nothing leaves
// the device and no helper program is needed.
//
//   exportSupport() → Promise<{ mp4, webm, aac, opus, gif, wav, frames, reason }>     what this browser can encode
//   exportScene(store, model, { samples, transparent (png, frames: keep the background empty), job, format, scale, fps, bitrate, audioBitrate, range, onProgress, signal }) → { bytes, mime, ext, notes }
//     format: "mp4" (H.264 + AAC, or Opus where AAC cannot be encoded) | "webm" (VP9 or VP8 + Opus) | "gif" |
//             "frames" (PNG sequence in a ZIP) | "wav" (sound only) | "png" (the frame at range.in)
//     job: an empty object of the caller. After a failure the same call with the same job goes on after the last finished
//     frame; `job.done` of `job.total` frames are kept in it. A job is only good for the same model and settings.
//   Errors carry a code: "codec" (this browser cannot write the format), "encoder" (the video encoder stopped, after
//     two new starts from its last key frame), or the code of a 3D frame (world/render/steady.js).
// Invariants: the export never changes the document; `signal` aborts between frames and releases the encoders; a
// frame that fails to render aborts the export with the frame's time in the message (never a silent black frame).
// Speed: video sources are decoded front to back with WebCodecs (scene/decode.js: MP4 / MOV and WebM / MKV with a
// codec the browser decodes); other files are seeked frame by frame (about real time for HD). `fast: false` forces
// seeking. Limits: frame rates above the sequence's are not interpolated.
import { dataOf } from "./media-data.js";
import { t } from "../i18n/index.js";
import { duration } from "./model.js";
import { createExactRenderer } from "./frames.js";
import { renderAudio, encodeWav } from "./audio.js";
import { muxMp4, muxWebm } from "./mux.js";

const N_ = (s) => s; // marks texts for the catalog (scripts/i18n-extract.mjs); the export dialog translates the notes
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** H.264 codec string for a frame size: High profile at the lowest level that fits. */
export function avcCodec(w, h, fps) {
  const mbps = Math.ceil(w / 16) * Math.ceil(h / 16) * fps;
  const level = mbps <= 40500 ? 0x1e : mbps <= 108000 ? 0x1f : mbps <= 245760 ? 0x28 : mbps <= 589824 ? 0x32 : mbps <= 983040 ? 0x33 : 0x34;
  return `avc1.6400${level.toString(16)}`;
}

/** A sensible video bit rate (bits per second) for a frame size, frame rate and quality 0..1. */
export function defaultBitrate(w, h, fps, quality = 0.7) {
  const q = Number.isFinite(+quality) ? Math.max(0.1, Math.min(1, +quality)) : 0.7;
  return Math.round(w * h * fps * (0.04 + q * 0.12));
}

/**
 * The timeline range to export, clamped to the sequence: { from, to }. A missing, NaN or reversed bound falls back to
 * the start / end; a range that lies entirely after the end throws a readable error (not "the sequence is empty").
 */
export function exportRange(total, range, format = "mp4") {
  const fin = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(+v);
  let from = fin(range?.in) ? Math.max(0, +range.in) : 0;
  let to = fin(range?.out) ? Math.min(total, +range.out) : total;
  if (to < from) [from, to] = [Math.max(0, to), Math.min(total, from)];
  if (format === "png") return { from: Math.min(from, total), to };
  if (!(total > 0)) throw new Error("There is nothing to export: the sequence is empty.");
  if (!(to > from)) throw new Error(`The export range ${+from.toFixed(3)}–${+to.toFixed(3)} s holds no frames; the sequence is ${+total.toFixed(3)} s long.`);
  return { from, to };
}

async function videoConfig(format, w, h, fps, bitrate) {
  if (typeof VideoEncoder !== "function") return null;
  const tries = format === "mp4"
    ? [{ codec: avcCodec(w, h, fps), avc: { format: "avc" } }, { codec: "avc1.42001f", avc: { format: "avc" } }]
    : [{ codec: "vp09.00.40.08" }, { codec: "vp8" }];
  for (const c of tries) {
    const cfg = { ...c, width: w, height: h, bitrate, framerate: fps, latencyMode: "quality" };
    try {
      if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg;
    } catch {
      /* try the next codec */
    }
  }
  return null;
}

async function audioConfig(format, sampleRate, bitrate) {
  if (typeof AudioEncoder !== "function") return null;
  const tries = format === "mp4" ? ["mp4a.40.2", "opus"] : ["opus"];
  for (const codec of tries) {
    const cfg = { codec, sampleRate, numberOfChannels: 2, bitrate };
    try {
      if ((await AudioEncoder.isConfigSupported(cfg)).supported) return cfg;
    } catch {
      /* try the next codec */
    }
  }
  return null;
}

export async function exportSupport() {
  const [mp4, webm, aac, opus] = await Promise.all([videoConfig("mp4", 1280, 720, 30, 4e6), videoConfig("webm", 1280, 720, 30, 4e6), audioConfig("mp4", 48000, 128000), audioConfig("webm", 48000, 128000)]);
  return {
    mp4: !!mp4,
    webm: !!webm,
    aac: aac?.codec === "mp4a.40.2",
    opus: !!opus,
    gif: true,
    frames: true,
    wav: true,
    reason: !mp4 && !webm ? t("This browser has no video encoder (WebCodecs). GIF, PNG frames and WAV still work; use the desktop app or a Chromium-based browser for MP4 and WebM.") : "",
  };
}

const aborted = (signal) => {
  if (signal?.aborted) throw new DOMException("Export cancelled.", "AbortError");
};

async function encodeAudio(buffer, cfg, signal) {
  const samples = [];
  let description = null;
  let error = null;
  const enc = new AudioEncoder({
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (meta?.decoderConfig?.description) description = new Uint8Array(meta.decoderConfig.description.buffer ? meta.decoderConfig.description.buffer.slice(meta.decoderConfig.description.byteOffset || 0, (meta.decoderConfig.description.byteOffset || 0) + meta.decoderConfig.description.byteLength) : meta.decoderConfig.description);
      samples.push({ data, ts: chunk.timestamp, dur: chunk.duration || 0, key: true });
    },
    error: (e) => (error = e),
  });
  enc.configure(cfg);
  const rate = buffer.sampleRate;
  const block = rate; // one second per AudioData
  const ch = [buffer.getChannelData(0), buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : buffer.getChannelData(0)];
  for (let i = 0; i < buffer.length; i += block) {
    aborted(signal);
    if (error) throw error;
    const n = Math.min(block, buffer.length - i);
    const planar = new Float32Array(n * 2);
    planar.set(ch[0].subarray(i, i + n), 0);
    planar.set(ch[1].subarray(i, i + n), n);
    const ad = new AudioData({ format: "f32-planar", sampleRate: rate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / rate) * 1e6), data: planar });
    enc.encode(ad);
    ad.close();
    if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
  }
  await enc.flush();
  enc.close();
  if (error) throw error;
  return { codec: cfg.codec, sampleRate: rate, channels: 2, description, samples };
}

const silent = (buffer) => {
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i += 97) if (d[i] !== 0) return false;
  }
  return true;
};

export async function exportScene(store, model, opts = {}) {
  try {
    const res = await exportFrames(store, model, opts);
    for (const n of store.worldNotes?.() || []) res.notes.push(n);
    if (store.problems?.().size) res.notes.push(N_("A 3D scene could not be drawn; the export shows its last picture, or nothing where there is none."));
    return res;
  } finally {
    store.releaseReaders?.(); // the decoders hold a file's frames; they reopen on the next export
  }
}

/**
 * Encodes the frames `video.samples` does not hold yet. On a failure it keeps what can be continued: every frame drawn so
 * far, or all up to the last key frame when the encoder itself stopped. A new encoder begins with a key frame.
 */
async function encodeVideo(video, cfg, { fps, frameCount, signal, frameAt, onFrame }) {
  const { width: w, height: h, samples } = video;
  const start = samples.length;
  let failed = null;
  const enc = new VideoEncoder({
    output(chunk, meta) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      const d = meta?.decoderConfig?.description;
      if (d) {
        const bytes = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset || 0, (d.byteOffset || 0) + d.byteLength) : d);
        video.description ||= bytes;
        // another encoder with other settings cannot go on with the same stream: from the start, then
        if (bytes.length !== video.description.length || bytes.some((v, i) => v !== video.description[i])) (failed = new Error("The encoder changed."), (video.restart = true));
      }
      samples.push({ data, ts: chunk.timestamp, dur: chunk.duration || Math.round(1e6 / fps), key: chunk.type === "key" });
    },
    error: (e) => (failed = e),
  });
  let i = start;
  try {
    enc.configure(cfg);
    const gop = Math.max(1, Math.round(fps * 2));
    for (; i < frameCount; i++) {
      aborted(signal);
      if (failed) throw failed;
      const cv = await frameAt(i);
      // the canvas may be one pixel off the even encoder size: VideoFrame scales it
      const vf = new VideoFrame(cv, { timestamp: Math.round((i / fps) * 1e6), duration: Math.round(1e6 / fps), ...(cv.width !== w || cv.height !== h ? { displayWidth: w, displayHeight: h } : {}) });
      try {
        enc.encode(vf, { keyFrame: i === start || i % gop === 0 });
      } finally {
        vf.close();
      }
      while (enc.encodeQueueSize > 6 && !failed) await new Promise((r) => setTimeout(r, 2));
      onFrame(i + 1);
    }
    await enc.flush();
    if (failed) throw failed;
  } catch (err) {
    if (err.name === "AbortError" && signal?.aborted) throw err;
    if (!failed && enc.state === "configured") await enc.flush().catch((e) => (failed ||= e));
    if (video.restart) {
      samples.length = 0;
      video.description = null;
      video.restart = false;
    } else if (failed || samples.length !== i) while (samples.length && !samples.pop().key);
    if (err.frame) throw err;
    throw Object.assign(new Error(`The video encoder stopped: ${(failed || err).message}`), { code: "encoder", cause: err });
  } finally {
    if (enc.state !== "closed") enc.close();
  }
}

async function exportFrames(store, model, opts) {
  const { format = "mp4", onProgress = () => {}, signal = null } = opts;
  const total = duration(model);
  const { from, to } = exportRange(total, opts.range, format);
  const scale = Math.max(0.05, Math.min(4, opts.scale || 1));
  const fps = Math.max(1, Math.min(model.fps, opts.fps || model.fps));
  const notes = [];
  // referenced media that is offline (scene/media-refs.js) renders like a missing source: say so instead of a silent gap
  if (Object.values(model.media || {}).some((x) => typeof x.path === "string" && x.path && !dataOf(x))) notes.push(N_("Some linked media files are offline; their clips are missing from the export. Relink them in the Media panel."));
  const renderer = createExactRenderer(store, { fast: opts.fast !== false });
  const look = { samples: opts.samples, signal, ...(opts.transparent && (format === "png" || format === "frames") ? { background: false } : {}) };
  const frameCount = Math.max(1, Math.round((to - from) * fps));
  const frameAt = async (i, { size = opts.renderScale || scale, rate = fps } = {}) => {
    const t = from + i / rate;
    try {
      return await renderer.render(model, t, { scale: size, gpu: opts.gpu, ...look });
    } catch (err) {
      if (err.name === "AbortError") throw err;
      throw Object.assign(new Error(`Frame at ${t.toFixed(2)} s could not be rendered: ${err.message}`), { code: err.code || "frame", frame: true, cause: err });
    }
  };
  const job = opts.job || {};
  const key = JSON.stringify([format, from, to, fps, scale, opts.samples, opts.bitrate, opts.quality, !!opts.transparent]);
  if (job.model !== model || job.key !== key) {
    for (const k of Object.keys(job)) delete job[k];
    Object.assign(job, { model, key, done: 0, total: frameCount });
  }

  if (format === "png") {
    const cv = await frameAt(0);
    const blob = cv.convertToBlob ? await cv.convertToBlob({ type: "image/png" }) : await new Promise((r) => cv.toBlob(r, "image/png"));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/png", ext: "png", notes };
  }

  if (format === "wav") {
    const buf = await renderAudio(model, store, { from, to });
    onProgress(1);
    return { bytes: encodeWav(buf), mime: "audio/wav", ext: "wav", notes };
  }

  if (format === "gif") {
    const { createGifEncoder } = await import("./gif.js");
    const gfps = Math.min(fps, opts.fps || 15);
    const n = Math.max(1, Math.round((to - from) * gfps));
    job.total = n;
    for (let i = job.done; i < n; i++) {
      aborted(signal);
      const cv = await frameAt(i, { size: scale, rate: gfps });
      job.gif ||= createGifEncoder(cv.width, cv.height, { fps: gfps });
      job.gif.add(cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data);
      job.done = i + 1;
      onProgress((i + 1) / n);
    }
    notes.push("GIF has 256 colors and no sound.");
    return { bytes: job.gif.finish(), mime: "image/gif", ext: "gif", notes };
  }

  if (format === "frames") {
    const { zipSync } = await import("../../vendor/fflate/fflate.js");
    const files = (job.files ||= {});
    const pad = String(frameCount).length;
    for (let i = job.done; i < frameCount; i++) {
      aborted(signal);
      const cv = await frameAt(i);
      const blob = cv.convertToBlob ? await cv.convertToBlob({ type: "image/png" }) : await new Promise((r) => cv.toBlob(r, "image/png"));
      files[`frame_${String(i + 1).padStart(pad, "0")}.png`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
      job.done = i + 1;
      onProgress((i + 1) / frameCount);
    }
    return { bytes: zipSync(files), mime: "application/zip", ext: "zip", notes };
  }

  // ---- video: MP4 or WebM
  const w = even(model.width * scale);
  const h = even(model.height * scale);
  const renderScale = w / model.width; // even sizes: render at exactly the encoded width
  const bitrate = opts.bitrate || defaultBitrate(w, h, fps, opts.quality ?? 0.7);
  const vcfg = await videoConfig(format, w, h, fps, bitrate);
  if (!vcfg) throw Object.assign(new Error(`This browser cannot encode ${format === "mp4" ? "MP4 (H.264)" : "WebM (VP9 / VP8)"} at ${w} × ${h}. Try the other format, a smaller size, or the desktop app.`), { code: "codec" });
  const video = (job.video ||= { codec: vcfg.codec, width: w, height: h, description: null, samples: [] });
  for (let tries = 0; ; tries++) {
    try {
      await encodeVideo(video, vcfg, { fps, frameCount, signal, frameAt: (i) => frameAt(i, { size: renderScale }), onFrame: (i) => ((job.done = i), onProgress((i / frameCount) * 0.92)) });
      break;
    } catch (err) {
      job.done = video.samples.length;
      if (err.code !== "encoder" || tries >= 2) throw err; // a graphics driver that took its encoder away has another one
    }
  }
  let audio = null;
  // ---- sound
  if (opts.audio !== false) {
    const buf = await renderAudio(model, store, { from, to });
    if (!silent(buf)) {
      const acfg = await audioConfig(format, buf.sampleRate, opts.audioBitrate || 160000);
      if (acfg) {
        audio = await encodeAudio(buf, acfg, signal);
        if (format === "mp4" && acfg.codec === "opus") notes.push("This browser cannot encode AAC, so the sound is Opus. QuickTime and some phones do not play Opus in MP4; VLC, Chrome and Firefox do.");
      } else notes.push("This browser cannot encode sound for this format; the video was exported without sound.");
    }
  }
  onProgress(0.97);
  if (format === "mp4" && !video.description) throw new Error("The H.264 encoder returned no configuration record.");
  const bytes = format === "mp4" ? muxMp4({ video, audio }) : muxWebm({ video, audio });
  onProgress(1);
  return { bytes, mime: format === "mp4" ? "video/mp4" : "video/webm", ext: format, notes, width: w, height: h, fps, codec: vcfg.codec, audioCodec: audio?.codec || null };
}

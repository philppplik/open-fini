// The content of a media item: bytes in memory, or for a large file on the desktop a source that is read in parts from
// where it lies (platform/tauri.js ▸ mediaFile, src-tauri/src/media_files.rs).
//
//   source: { size, url }    a plain value; `url` answers range requests
//   dataOf(md) → bytes | source | null       sizeOf(data) → bytes
//   slice(data, from, to) → Promise<Uint8Array>
//   headOf(source) → Promise<Uint8Array | null>     what the readers of scene/demux.js need: "ftyp" and "moov" of an MP4
//                                                    / MOV, the first 64 KiB of a WebM / MKV; null: not readable
//   lendBytes(media) → Promise<giveBack()>          reads the sources for a copy that leaves this computer (core/ofini.js)
//   soundBytes(source, mime) → Promise<{ bytes, skip } | null>    only the sound of the file, for decodeAudioData();
//                                                    `skip`: seconds of the result that come before the film begins
import { t } from "../i18n/index.js";
import { demuxSound } from "./demux.js";

const PART = 8 << 20; // the most one answer holds
const COPY = 1e9; // what a copy for other people holds at most
const WHOLE = 600e6; // files that are read as a whole when only their sound cannot be taken out

export const isSource = (d) => !!d && typeof d.url === "string";
export const dataOf = (md) => (md?.bytes?.length ? md.bytes : isSource(md?.source) ? md.source : null);
export const sizeOf = (d) => d.length ?? d.size;

export async function slice(data, from, to = sizeOf(data)) {
  if (!isSource(data)) return data.subarray(from, to);
  const out = new Uint8Array(Math.max(0, Math.min(to, data.size) - from));
  for (let at = 0; at < out.length; ) {
    const end = Math.min(out.length, at + PART);
    const r = await fetch(data.url, { headers: { Range: `bytes=${from + at}-${from + end - 1}` } });
    if (r.status !== 206) throw new Error(`The file cannot be read (${r.status}).`);
    const got = new Uint8Array(await r.arrayBuffer());
    if (!got.length || got.length > end - at) throw new Error("The file changed while it was read.");
    out.set(got, at);
    at += got.length;
  }
  return out;
}

export async function lendBytes(media) {
  const items = Object.values(media).filter((m) => !m.bytes && isSource(m.source));
  const total = items.reduce((n, m) => n + m.source.size, 0);
  if (total > COPY) throw new Error(t("The media of this film is {size} GB, too much to send inside a copy. Export a video, or use Save Project with Media and hand on the folder.", { size: (total / 1e9).toFixed(1) }));
  const bytes = await Promise.all(items.map((m) => slice(m.source, 0)));
  items.forEach((m, i) => (m.bytes = bytes[i]));
  return () => items.forEach((m) => delete m.bytes);
}

const heads = new WeakMap(); // source → promise
export function headOf(source) {
  if (!heads.has(source)) heads.set(source, readHead(source).catch(() => null));
  return heads.get(source);
}
async function readHead(source) {
  const start = await slice(source, 0, Math.min(source.size, 1 << 16));
  if (start[0] === 0x1a && start[1] === 0x45) return start;
  const keep = [];
  for (let at = 0, n = 0; at + 8 <= source.size && n < 10000; n++) {
    const b = at + 16 <= start.length ? start.subarray(at, at + 16) : await slice(source, at, Math.min(source.size, at + 16));
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const type = String.fromCharCode(b[4], b[5], b[6], b[7]);
    let size = v.getUint32(0);
    if (size === 1 && b.length === 16) size = Number(v.getBigUint64(8));
    if (size === 0) size = source.size - at;
    if (size < 8 || type === "moof" || (!n && type !== "ftyp" && type !== "moov" && type !== "wide" && type !== "mdat")) return null;
    if (type === "ftyp" || type === "moov") {
      if (size > 256e6 || at + size > source.size) return null;
      keep.push(await slice(source, at, at + size));
    }
    at += size;
  }
  const out = new Uint8Array(keep.reduce((s, b) => s + b.length, 0));
  keep.reduce((o, b) => (out.set(b, o), o + b.length), 0);
  return out;
}

/** Bytes per frame of an ADTS header. */
const ADTS = 7;
function adts(out, at, size, { rateIndex, channels }) {
  const n = size + ADTS;
  out.set([0xff, 0xf1, (1 << 6) | (rateIndex << 2) | (channels >> 2), ((channels & 3) << 6) | (n >> 11), (n >> 3) & 0xff, ((n & 7) << 5) | 0x1f, 0xfc], at);
}

export async function soundBytes(source, mime = "") {
  const head = await headOf(source);
  const track = head && demuxSound(head, { total: source.size });
  if (!track) return source.size > WHOLE || (/^video/.test(mime) && !head) ? null : { bytes: await slice(source, 0), skip: 0 };
  const { samples } = track;
  const out = new Uint8Array(samples.reduce((s, x) => s + x.size + ADTS, 0));
  let at = 0;
  // the sound lies in pieces between the pictures: neighbours are read together
  for (let i = 0; i < samples.length; ) {
    let k = i + 1;
    while (k < samples.length && samples[k].offset >= samples[k - 1].offset && samples[k].offset + samples[k].size - samples[i].offset <= PART && samples[k].offset - samples[k - 1].offset - samples[k - 1].size <= 1 << 18) k++;
    const from = samples[i].offset;
    const piece = await slice(source, from, samples[k - 1].offset + samples[k - 1].size);
    for (; i < k; i++) {
      const s = samples[i];
      adts(out, at, s.size, track);
      out.set(piece.subarray(s.offset - from, s.offset - from + s.size), at + ADTS);
      at += s.size + ADTS;
    }
  }
  return { bytes: out, skip: (0 - samples[0].ts) / 1e6 };
}

// Large media that are read in parts (scene/media-data.js): only what is needed is read, and it is the same as from bytes.
import test from "node:test";
import assert from "node:assert/strict";
import { muxMp4, muxWebm, opusHead } from "../../app/src/scene/mux.js";
import { demuxSound, demuxVideo } from "../../app/src/scene/demux.js";
import { dataOf, headOf, lendBytes, slice, soundBytes } from "../../app/src/scene/media-data.js";
import { attach, fingerprint, isOffline } from "../../app/src/scene/media-refs.js";
import { commonRate } from "../../app/src/ui/open-media.js";

const avcC = new Uint8Array([1, 0x64, 0x00, 0x1f, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x1f, 1, 0, 4, 0x68, 0xee, 0x3c, 0x80]);
const video = { codec: "avc1.64001f", width: 320, height: 180, description: avcC, samples: Array.from({ length: 60 }, (_, i) => ({ data: new Uint8Array(400000).fill(i + 1), ts: i * 40000, dur: 40000, key: i % 10 === 0 })) };
const audio = { codec: "mp4a.40.2", sampleRate: 48000, channels: 2, description: new Uint8Array([0x11, 0x90]), samples: Array.from({ length: 110 }, (_, i) => ({ data: new Uint8Array(200 + i).fill(i), ts: Math.round((i * 1024e6) / 48000), dur: 21333, key: true })) };

/** A file behind an address: counts what is read, and answers like the desktop app, never more than `most` at once. */
function served(bytes, t, most = 1 << 20) {
  const read = { bytes: 0 };
  t.mock.method(globalThis, "fetch", async (_url, { headers }) => {
    const [a, b] = /^bytes=(\d+)-(\d+)$/.exec(headers.Range).slice(1).map(Number);
    if (a >= bytes.length) return new Response(null, { status: 416 });
    const part = bytes.slice(a, Math.min(b + 1, a + most));
    read.bytes += part.length;
    return new Response(part, { status: 206 });
  });
  return { source: { size: bytes.length, url: "http://ofmedia.localhost/film.mp4" }, read };
}

test("the head of a large film gives the same frames as the whole file", async (t) => {
  const bytes = muxMp4({ video, audio });
  const { source, read } = served(bytes, t);
  const head = await headOf(source);
  assert.ok(read.bytes < 100000, `${read.bytes} of ${bytes.length} bytes read`);
  assert.deepEqual(demuxVideo(head, "video/mp4", { total: source.size }), demuxVideo(bytes, "video/mp4"));
  assert.equal(demuxVideo(head, "video/mp4"), null, "frames outside the bytes are refused without the size of the file");
  assert.deepEqual(await slice(source, 5000000, 7500000), bytes.slice(5000000, 7500000), "a piece larger than one answer");
  await assert.rejects(slice({ ...source, size: source.size * 2 }, source.size + 5, source.size + 10), /cannot be read/);
});

test("the sound of a film is taken out without its pictures", async (t) => {
  const bytes = muxMp4({ video, audio });
  const { source, read } = served(bytes, t);
  const { bytes: sound, skip } = await soundBytes(source, "video/mp4");
  assert.equal(skip, 0);
  assert.ok(read.bytes < bytes.length / 2, `${read.bytes} of ${bytes.length} bytes read`);
  let at = 0;
  for (const s of audio.samples) {
    const n = ((sound[at + 3] & 3) << 11) | (sound[at + 4] << 3) | (sound[at + 5] >> 5);
    assert.deepEqual([sound[at], sound[at + 1], n], [0xff, 0xf1, s.data.length + 7]);
    assert.equal((sound[at + 2] >> 2) & 15, 3, "48,000 per second");
    assert.equal(((sound[at + 2] & 1) << 2) | (sound[at + 3] >> 6), 2, "stereo");
    assert.deepEqual(sound.slice(at + 7, at + n), s.data);
    at += n;
  }
  assert.equal(at, sound.length);
});

test("files without a readable head say so", async (t) => {
  const webm = muxWebm({ video: { codec: "vp8", width: 8, height: 8, samples: [{ data: new Uint8Array(9), ts: 0, dur: 40000, key: true }] }, audio: { codec: "opus", sampleRate: 48000, channels: 2, description: opusHead(2, 48000), samples: [{ data: new Uint8Array(8), ts: 0, dur: 20000, key: true }] } });
  const { source } = served(webm, t);
  assert.equal(demuxVideo(await headOf(source), "video/webm", { total: source.size }), null, "a WebM is not read from its head");
  assert.equal((await soundBytes(source, "video/webm")).bytes.length, webm.length, "its sound is decoded from the file");
  t.mock.restoreAll();
  assert.equal(await headOf(served(new Uint8Array(5000).fill(7), t).source), null);
  const good = muxMp4({ video, audio });
  for (let cut = 30; cut < 3000; cut += 41) assert.doesNotThrow(() => demuxSound(good.subarray(good.length - cut)));
});

test("a referenced file keeps its fingerprint, read whole or in parts", async (t) => {
  const bytes = muxMp4({ video, audio });
  const { source, read } = served(bytes, t);
  assert.equal(await fingerprint(source), await fingerprint(bytes));
  assert.ok(read.bytes <= 2 << 20);
  const md = { path: "C:\\film.mp4" };
  assert.ok(isOffline(md));
  attach(md, source);
  assert.equal(dataOf(md), source);
  assert.ok(!isOffline(md));
});

test("a copy for other people carries the film, and the open one goes on without it", async (t) => {
  const bytes = muxMp4({ video, audio });
  const { source } = served(bytes, t);
  const media = { a: { path: "C:\\film.mp4", source }, b: { bytes: new Uint8Array(3) } };
  const back = await lendBytes(media);
  assert.deepEqual(media.a.bytes, bytes);
  back();
  assert.equal(media.a.bytes, undefined);
  assert.equal(media.b.bytes.length, 3);
  await assert.rejects(lendBytes({ a: { source: { size: 3e9, url: "x" } } }), /too much/);
});

test("frame rates", () => {
  assert.deepEqual([29.98, 23.98, 59.9, 25.0001, 0, NaN, 15, 27.2, 500].map(commonRate), [29.97, 23.976, 59.94, 25, 30, 30, 15, 27, 120]);
});

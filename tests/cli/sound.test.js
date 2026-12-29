// `ofini sound …`: reading, changing and exporting songs in the terminal, in-process through main().
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../packaging/_ofini-runner.js";
import { readOfini, writeOfini } from "../../cli/lib/project.mjs";
import { decodeWav, encodeWav } from "../../app/src/engine/sound/files/wav.js";
import { applyAll } from "../../app/src/engine/sound/ops.js";

let dir;
before(() => (dir = mkdtempSync(join(tmpdir(), "ofini-sound-"))));
after(() => rmSync(dir, { recursive: true, force: true }));
async function ofini(...argv) {
  const chunks = { out: [], err: [] };
  const sink = (k) => ({ isTTY: false, write: (s) => (chunks[k].push(Buffer.from(s)), true) });
  const code = await main(argv, { stdout: sink("out"), stderr: sink("err"), env: {}, cwd: dir, tmpdir: dir });
  return { code, out: Buffer.concat(chunks.out).toString("utf8"), err: Buffer.concat(chunks.err).toString("utf8") };
}
const read = (name) => readOfini(new Uint8Array(readFileSync(join(dir, name))), name).doc;
const sound = (name) => decodeWav(new Uint8Array(readFileSync(join(dir, name))));
const peak = (x, from = 0, to = x.length) => x.subarray(from, to).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

test("a song is changed, looped and exported without the app", async () => {
  assert.equal((await ofini("new", "sound", "a.ofini", "--template", "beat")).code, 0);
  const run = async (...args) => assert.equal((await ofini("sound", ...args)).code, 0, args.join(" "));
  await run("song-update", "a.ofini", "--tempo", "120", "--in-place");
  await run("pattern-update", "a.ofini", "--pattern", "Drums", "--clear", "--steps", '{"Kick":"X..............."}', "--in-place");
  await run("clip-update", "a.ofini", "--clips", "Drums", "--bars", "2", "--in-place");
  await run("playback-update", "a.ofini", "--loop", "song", "--in-place");
  assert.equal(read("a.ofini").office.model.loop.mode, "song");
  assert.match((await ofini("sound", "song-get", "a.ofini")).out, /120 BPM[\s\S]*Loop: whole song[\s\S]*Kick: X\.{15}/);

  await run("export", "a.ofini", "--loop", "--bits", "24", "--out", "a.wav");
  const { rate, channels } = sound("a.wav");
  assert.equal(channels[0].length, 4 * rate, "two bars at 120 BPM, to the sample");
  assert.ok(peak(channels[0], 0, 4800) > 0.1 && peak(channels[0], 2 * rate, 2 * rate + 4800) > 0.1, "a kick on both bars");
  assert.notEqual((await ofini("sound", "export", "a.ofini", "--out", "a.wav")).code, 0, "a file is not overwritten");
});

test("recordings in WAV files are exported; others are named instead of left out", async () => {
  const tone = Float32Array.from({ length: 48000 }, (_, i) => 0.5 * Math.sin(i / 20));
  const withFile = async (name, bytes) => {
    await ofini("new", "sound", name, "--template", "blank");
    const doc = read(name);
    doc.office.model = applyAll(doc.office.model, [
      { op: "track.create", id: "t1", type: "audio", fields: { name: "Voice" } },
      { op: "source.create", id: "s1", media: { mime: "audio/wav", name: "voice.wav", bytes }, fields: { name: "voice.wav", rate: 48000, channels: 1, frames: 48000 } },
      { op: "clip.create", id: "c1", track: "t1", type: "audio", fields: { src: "s1", frames: 48000 } },
    ]).model;
    writeFileSync(join(dir, name), writeOfini(doc));
  };
  await withFile("rec.ofini", encodeWav({ rate: 48000, channels: [tone] }));
  const r = await ofini("sound", "export", "rec.ofini");
  assert.equal(r.code, 0, r.err);
  assert.ok(Math.abs(peak(sound("rec.wav").channels[0], 9600, 38400) - 0.5) < 0.2);
  await withFile("mp3.ofini", new Uint8Array(4000).fill(7));
  const bad = await ofini("sound", "export", "mp3.ofini");
  assert.notEqual(bad.code, 0);
  assert.match(bad.err, /voice\.wav: .*not a WAV file[\s\S]*Sound Studio/);
});

test("WAV files are read in every usual format", () => {
  const x = Float32Array.from([0, 0.5, -0.5, 0.999, -1]);
  for (const bits of [16, 24]) {
    const { rate, channels } = decodeWav(encodeWav({ rate: 44100, channels: [x, x] }, { bits }));
    assert.equal(rate, 44100);
    channels[1].forEach((v, i) => assert.ok(Math.abs(v - x[i]) < 1e-4, `${bits}: ${v}`));
  }
  const float = encodeWav({ rate: 8000, channels: [new Float32Array(8)] });
  const v = new DataView(float.buffer);
  v.setUint16(20, 3, true), v.setUint16(34, 32, true), v.setFloat32(44, 0.25, true);
  assert.equal(decodeWav(float).channels[0][0], 0.25);
  assert.throws(() => decodeWav(new Uint8Array(100)), /not a WAV/);
});

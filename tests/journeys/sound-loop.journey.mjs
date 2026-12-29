// Repeat without end, and playing that cannot get stuck, in a real browser: the loop button, many turns at the audio
// device with a look at the memory, and what happens when the sound is taken away.
import { fakeDisk } from "./save.journey.mjs";
import { tap } from "./sound-engine.journey.mjs";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const open = async (j, start) => {
  await j.eval(async (s) => void (await (await import("/src/sound/index.js")).newSound(window.openfini, { start: s })), start);
  await j.until(() => window.openfini.soundUI?.timeline?.rows.length > 0, "the timeline");
  await j.settle();
};
const button = (j) => j.eval(() => { const b = document.querySelector(".of-sound-transport__loop"); return [b.textContent, b.getAttribute("aria-pressed")]; });
const loop = (j) => j.eval(() => window.openfini.soundUI.session.loop);
const state = (j) => j.eval(() => [window.openfini.soundUI.transport.state, window.openfini.soundUI.transport.problem]);
const BAR = 3840;

export const journeys = [
  {
    name: "sound-loop-button",
    options: { studio: "vector", lang: "en", view: { width: 1280, height: 800 }, prefs: { labsSound: true } },
    async run(j) {
      await j.eval(fakeDisk);
      await open(j, "song");
      j.equal(await button(j), ["LoopOff", "false"], "off at first, and it says so");
      await j.click(".of-sound-transport__loop");
      j.equal([await button(j), await loop(j)], [["LoopWhole song", "true"], [0, BAR * 8]], "one click: the whole song");
      await j.shot("whole");
      // the song grows, and the loop with it
      await j.eval(() => void window.openfini.soundUI.run({ op: "clip.move", ids: ["c1"], by: 3840 * 2 }, "Move"));
      j.equal(await loop(j), [0, BAR * 10], "it grows with the song");
      await j.key("Mod+Z");
      j.equal([await loop(j), (await button(j))[1]], [[0, BAR * 8], "true"], "undo takes the edit back and leaves the loop on");
      await j.eval(() => void window.openfini.soundUI.run({ op: "clip.trim", id: "c2", end: 3840 * 2 }, "Trim"));
      await j.eval(() => void window.openfini.soundUI.set({ clips: ["c2"] }));
      await j.key("L");
      j.equal([await button(j), await loop(j)], [["LoopPart", "true"], [0, BAR * 2]], "then what is selected");
      await j.shot("part");
      await j.key("L");
      j.equal([await button(j), await loop(j)], [["LoopOff", "false"], null], "then off");
      await j.key("Shift+L");
      j.equal(await loop(j), [0, BAR * 2], "the selection at once");
      // saved with the song
      await j.run("file.save");
      await j.until(() => window.openfini.doc.saved, "the save");
      await j.eval(async () => {
        const [name] = Object.keys(window.disk);
        const was = window.openfini.doc;
        await window.openfini.openFile({ name, bytes: window.disk[name], handle: window.fileHandle(name) });
        window.reopened = window.openfini.doc !== was;
      });
      await j.until(() => !!window.openfini.soundUI?.timeline, "the song again");
      j.equal([await j.eval(() => window.reopened), await loop(j), await j.eval(() => window.openfini.doc.saved)], [true, [0, BAR * 2], true], "the file remembers it");
      // the preview of a pattern has its own
      await j.eval(() => document.querySelector(".of-library__listen").click());
      await j.until(() => window.openfini.soundUI.preview.playing, "the preview");
      await j.key("L");
      j.equal([await j.eval(() => window.openfini.soundUI.preview.loop), await loop(j)], [false, [0, BAR * 2]], "L belongs to what is heard");
      await j.key("L");
      j.equal(await j.eval(() => window.openfini.soundUI.preview.loop), true, "on again");
      await j.eval(() => void window.openfini.setStudio("vector"));
      await j.eval(() => void window.openfini.setStudio("sound"));
    },
  },
  {
    // the assistant's tools in the studio: a new song, notes, the loop, play and stop
    name: "sound-tools",
    options: { studio: "vector", lang: "en", view: { width: 1280, height: 800 }, prefs: { labsSound: true } },
    async run(j) {
      const call = (name, args = {}) =>
        j.eval(async (n, a) => {
          const { createOpenFiniTools } = await import("/src/vibe/tools/index.js");
          const { capabilityToolsReady } = await import("/src/vibe/tools/capabilities.js");
          await capabilityToolsReady?.();
          const tool = createOpenFiniTools(window.openfini, {}).find((x) => x.name === n);
          try {
            return await tool.run(a, {});
          } catch (e) {
            return { failed: e.message };
          }
        }, name, args);
      const made = await call("sound_new", { title: "Night", tempo: 124 });
      j.ok(!made.failed, made.failed);
      await j.until(() => window.openfini.soundUI?.timeline, "the new song");
      j.ok((await call("sound_play", { playback: "start" })).failed.includes("nothing to play"), "an empty song says so");
      await call("sound_track", { action: "create", type: "drums", name: "Beat" });
      await call("sound_clip", { action: "create", track: "Beat" });
      await call("sound_notes", { pattern: "Beat", steps: { Kick: "X..." } });
      await j.settle();
      const played = await call("sound_play", { playback: "start", loop: "song" });
      j.equal([played.failed, played.state, await button(j)], [undefined, "playing", ["LoopWhole song", "true"]], "it plays and repeats, and the studio shows it");
      await wait(2600);
      j.equal(await state(j), ["playing", null], "after the end of the song it goes on");
      await j.shot("playing");
      j.equal((await call("sound_play", { playback: "stop" })).state, "paused", "stopped");
      await call("sound_play", { loop: "part", bar: 1, bars: 0.5 });
      j.equal([await button(j), await loop(j)], [["LoopPart", "true"], [0, BAR / 2]], "a part");
    },
  },
  {
    // a quarter of a second per turn: beat and recording together, more than a hundred seams
    name: "sound-loop-endless",
    options: { studio: "vector", prefs: { labsSound: true }, view: { width: 1280, height: 800 } },
    async run(j) {
      await j.eval(tap);
      await open(j, "beat");
      await j.eval(async () => {
        const n = 48000 * 2;
        const v = new DataView(new ArrayBuffer(44 + n * 2));
        const put = (at, text) => [...text].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
        put(0, "RIFF"), v.setUint32(4, 36 + n * 2, true), put(8, "WAVEfmt "), v.setUint32(16, 16, true), v.setUint16(20, 1, true), v.setUint16(22, 1, true);
        v.setUint32(24, 48000, true), v.setUint32(28, 96000, true), v.setUint16(32, 2, true), v.setUint16(34, 16, true), put(36, "data"), v.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, 6000 * Math.sin((i * 2 * Math.PI * 100) / 48000), true);
        const { addToSong } = await import("/src/sound/import.js");
        const ws = window.openfini.soundUI;
        await addToSong(ws, [{ name: "Tone.wav", mime: "audio/wav", bytes: new Uint8Array(v.buffer) }], { at: 0 });
        ws.run({ op: "song.update", set: { tempo: [{ at: 0, bpm: 240 }] } }, "Tempo");
        ws.set({ loop: [0, 960] });
      });
      await j.click(".of-sound-transport__play");
      await j.until(() => window.openfini.soundUI.transport.state === "playing" && window.openfini.soundUI.runtime.meters().master.peak[0] > -40, "sound");
      const heap = async () => {
        await j.s("HeapProfiler.collectGarbage");
        return (await j.s("Runtime.getHeapUsage")).usedSize / 1048576;
      };
      // the recorder keeps everything; only the last seconds are looked at, so the memory is that of the studio
      await j.eval(() => {
        window.problems = [];
        window.openfini.soundUI.runtime.onProblem((p) => window.problems.push(p.code));
        window.gap = 0;
        window.quiet = 0;
        window.heard = 0;
        window.look = setInterval(() => {
          for (const [l] of window.lastTap.blocks.splice(0)) {
            window.heard += l.length;
            for (const x of l) (window.quiet = Math.abs(x) < 1e-4 ? window.quiet + 1 : 0), (window.gap = Math.max(window.gap, window.quiet));
          }
        }, 200);
      });
      await wait(3000);
      const before = await heap();
      await j.eval(() => ((window.heard = 0), (window.gap = 0)));
      let outside = 0;
      const began = Date.now();
      while (Date.now() - began < 32000) {
        const [at, s] = await j.eval(() => [window.openfini.soundUI.transport.position(), window.openfini.soundUI.transport.state]);
        if (at >= 12000 || s !== "playing") outside++;
        await wait(150);
      }
      const r = await j.eval(() => ({ gap: window.gap, turns: Math.floor(window.heard / 12000), problems: window.problems }));
      const after = await heap();
      if (process.env.SOUND_EVIDENCE) console.log(JSON.stringify({ ...r, outside, before, after }));
      j.ok(r.turns > 100, `${r.turns} turns`);
      j.equal(outside, 0, "always playing, always inside");
      j.ok(r.gap < 48 * 8, `the longest silence at the device is ${(r.gap / 48).toFixed(1)} ms`);
      j.equal(r.problems, [], "no problems");
      j.ok(after - before < 4, `the memory stays: ${before.toFixed(1)} → ${after.toFixed(1)} MB`);
      await j.eval(() => clearInterval(window.look));
    },
  },
  {
    name: "sound-never-stuck",
    options: { studio: "vector", lang: "en", prefs: { labsSound: true }, view: { width: 1280, height: 800 } },
    async run(j) {
      await j.eval(() => {
        const Real = window.AudioContext;
        window.contexts = [];
        window.AudioContext = class extends Real {
          constructor(o) {
            if (window.noDevice) throw new DOMException("none", "NotSupportedError");
            super(o);
            window.contexts.push(this);
          }
        };
      });
      await open(j, "beat");
      const loud = (what) => j.until(() => window.openfini.soundUI.transport.state === "playing" && window.openfini.soundUI.runtime.meters().master.peak[0] > -45, what, 12000);
      // Space many times in a row: the last press counts
      for (let i = 0; i < 9; i++) await j.key("Space");
      await loud("playing after nine presses");
      // edits, undo and the pattern's loop while it plays
      await j.eval(() => void window.openfini.soundUI.run({ op: "song.update", set: { tempo: [{ at: 0, bpm: 150 }] } }, "Tempo"));
      await j.key("L");
      await j.key("L");
      await j.key("Mod+Z");
      await loud("after edits and undo");
      // the browser stops the device
      await j.eval(() => window.contexts.forEach((c) => void c.suspend()));
      await wait(500);
      await loud("the device comes back");
      // another document, another studio, and back
      await j.eval(() => { window.first = window.openfini.doc; window.openfini.setStudio("vector"); });
      await j.until(() => window.openfini.soundUI === null, "away");
      await j.eval(() => void window.openfini.setStudio("sound"));
      await j.until(() => !!window.openfini.soundUI, "back");
      j.equal((await state(j))[0], "paused", "it was stopped");
      await j.key("Space");
      await loud("again");
      await open(j, "song");
      await j.key("Space");
      await loud("the second song");
      await j.eval(() => void window.openfini.activateDoc(window.first));
      await j.until(() => window.openfini.doc === window.first && window.openfini.soundUI?.doc === window.first, "the first song");
      await j.key("Space");
      await loud("the first song");
      // the engine loses its device for good: it says so, and one button repairs it
      await j.eval(() => { window.noDevice = true; for (const c of window.contexts) if (c.state !== "closed") c.close(); });
      await j.until(() => window.openfini.soundUI.transport.state === "failed", "the failure", 15000);
      j.equal(await j.eval(() => { const n = document.querySelector(".of-sound-transport__failed"); return [n.checkVisibility(), n.querySelectorAll("button").length, n.querySelector("button").textContent]; }), [true, 1, "Restart Audio"], "one button");
      await j.shot("failed");
      await j.eval(() => (window.noDevice = false));
      await j.click(".of-sound-transport__failed button");
      await loud("repaired");
      j.equal(await j.eval(() => document.querySelector(".of-sound-transport__failed").checkVisibility()), false, "the message is gone");
    },
  },
];

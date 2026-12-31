// Sound Studio (Labs preview): nothing of it is visible while the switch is off, and a song can be made, changed,
// undone, saved and opened again while it is on.
import { fakeDisk } from "./save.journey.mjs";

/** The song as text, without the mark of loading and with sorted keys: their order is not part of a song. */
const model = () => {
  const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
  const { _raw, ...m } = window.openfini.doc.office.model;
  return JSON.stringify(sorted(m));
};
/** Opens a file of the fake disk. */
const openSong = async (name) => void (await window.openfini.openFile({ name, bytes: window.disk[name], handle: window.fileHandle(name) }));
/** Writes a song made in the page to the fake disk, changed by `change` (a function body on the model `m`). */
const putSong = async (name, change = "") => {
  const [{ Doc }, { OfficeProject }, { starterModel }, { saveOfini }] = await Promise.all([import("/src/core/doc.js"), import("/src/core/office.js"), import("/src/engine/sound/model.js"), import("/src/core/ofini.js")]);
  const doc = new Doc({ name: "Song", studio: "sound", width: 1920, height: 1080, pages: 1 });
  const m = starterModel("song", { title: "Song" });
  new Function("m", change)(m);
  doc.office = new OfficeProject(m, "sound");
  window.disk[name] = new Uint8Array(await new Blob([await saveOfini(doc)]).arrayBuffer());
};

export const journeys = [
  {
    name: "sound-off",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(fakeDisk);
      const seen = await j.eval(() => ({
        studio: !!document.querySelector('[data-studio-id="sound"], .of-studios [data-id="sound"]'),
        commands: [...window.openfini.commands.values()].filter((c) => c.id?.startsWith("sound.") || /\bSound Studio|Blank Sound/.test(c.label)).map((c) => c.id),
        loaded: performance.getEntriesByType("resource").map((r) => r.name).filter((n) => /\/src\/(sound|engine\/sound|platform\/sound)\//.test(n)),
      }));
      j.equal(seen, { studio: false, commands: [], loaded: [] }, "nothing of the Sound Studio shows or loads");
      await j.eval(putSong, "song.ofini");
      await j.eval(openSong, "song.ofini");
      await j.until(() => document.querySelector(".of-labscard"), "the card that explains the file");
      await j.shot("card");
      const before = await j.eval(model);
      await j.click(".of-labscard sl-button[variant=primary]");
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=row]").length === 4, "the song after turning the studio on");
      j.equal(await j.eval(model), before, "opening changes nothing");
    },
  },
  {
    name: "sound-song",
    options: { studio: "vector", lang: "de", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(() => window.openfini.setStudio("sound"));
      await j.until(() => document.querySelectorAll(".of-sound-start__card").length === 3, "the start screen");
      await j.shot("start");
      await j.click('[data-start="song"]');
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=row]").length === 4, "four tracks");
      j.equal(await j.eval(() => [document.querySelectorAll(".of-sound-coming").length, !!document.querySelector(".of-sound-transport__note")]), [0, false], "no placeholders, and no note about missing sound");
      const first = await j.eval(model);
      await j.click(".of-sound-tracks .of-sound-row__name");
      await j.until(() => document.querySelector(".of-sound-details__name"), "the details");
      await j.shot("song");
      // a track with notes instead of drums has rows by pitch, without mute and solo
      await j.click(".of-sound-tracks [role=row]:nth-child(2) .of-sound-row__name");
      await j.click("text=Schrittraster");
      await j.until(() => /^[A-G]#?\d$/.test(document.querySelector(".of-steps__name")?.textContent), "the notes of the bass");
      await j.click(".of-sound-tracks .of-sound-row__name");
      await j.run("sound.track.duplicate");
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=row]").length === 5, "the copy");
      await j.key("Mod+Z");
      j.equal(await j.eval(model), first, "undo brings back the same song");
      await j.key("Mod+Shift+Z");
      await j.run("sound.play");
      await j.until(() => window.openfini.soundUI.transport.position() > 4800, "the clock running");
      await j.run("sound.play");
      j.equal(await j.eval(() => window.openfini.soundUI.transport.playing), false, "stopped");
      const saved = await j.eval(model);
      await j.run("file.save");
      await j.until(() => window.openfini.doc.saved, "the save");
      await j.eval(async () => {
        const [name] = Object.keys(window.disk);
        await window.openfini.openFile({ name, bytes: window.disk[name], handle: window.fileHandle(name) });
      });
      j.equal(await j.eval(model), saved, "the file holds the same song");
      j.equal(await j.eval(() => window.openfini.doc.saved), true, "opening is not a change");
    },
  },
  {
    name: "sound-beat",
    options: { studio: "vector", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(() => window.openfini.setStudio("sound"));
      await j.until(() => document.querySelectorAll(".of-sound-start__card").length === 3, "the start screen");
      // two clicks from the start screen to a beat that plays
      await j.click('[data-start="beat"]');
      await j.until(() => document.querySelectorAll(".of-steps__row").length === 16 && document.querySelectorAll(".of-pad").length === 16, "pads and grid side by side");
      await j.click(".of-sound-transport__play");
      await j.until(() => window.openfini.soundUI.transport.position() > 24000, "the beat playing");
      await j.until(() => window.openfini.soundUI.runtime.meters().master.peak[0] > -40, "sound at the output");
      await j.until(() => !document.querySelector(".of-steps__now").hidden, "the playhead in the grid");
      await j.shot("beat");
      j.equal(await j.eval(() => window.openfini.soundUI.session.loop), [0, 15360], "a beat turns in a loop");

      // the grid by keyboard while it plays; one undo takes one change back
      const before = await j.eval(model);
      await j.eval(() => document.querySelector('.of-step[tabindex="0"]').focus());
      await j.key("ArrowRight");
      await j.key("Enter");
      j.equal(await j.eval(() => document.activeElement.getAttribute("aria-label")), "Kick, step 2, on, loudness 96", "the box says what it holds");
      await j.key("Shift+ArrowUp");
      j.equal(await j.eval(() => window.openfini.doc.office.model.patterns.p1.lanes[36][1]), [240, 104], "louder by keyboard");
      await j.key("Mod+Z");
      await j.key("Mod+Z");
      j.equal(await j.eval(model), before, "undo");

      // recording: hits by hand land on the grid and are one undo step
      await j.eval(() => document.activeElement.blur());
      await j.click(".of-beat-record");
      for (let i = 0; i < 3; i++) {
        await j.key("1");
        await new Promise((r) => setTimeout(r, 260));
      }
      await j.click(".of-beat-record");
      const written = await j.eval(() => window.openfini.doc.office.model.patterns.p1.lanes[48]);
      j.equal(written.length >= 1 && written.every(([tick]) => tick % 240 === 0), true, "the hits are written on the grid");
      await j.key("Mod+Z");
      j.equal(await j.eval(model), before, "one undo takes the recording back");

      // a kit and a pattern from the panel, then a song
      // listening to a pattern changes nothing; a second press ends it, and so does the song
      const listen = (name) => j.eval((n) => [...document.querySelectorAll(".of-library__row")].find((r) => r.textContent.includes(n)).querySelector(".of-library__listen").click(), name);
      const heard = () => j.eval(() => [...document.querySelectorAll(".of-library__row")].filter((r) => r.querySelector(".of-library__listen.active")).map((r) => r.querySelector("b").textContent));
      const patterns = await j.eval(() => JSON.stringify(window.openfini.soundUI.model().patterns));
      await listen("Open Doors");
      j.equal(await heard(), ["Open Doors"], "it is heard");
      j.equal(await j.eval(() => [window.openfini.soundUI.transport.playing, JSON.stringify(window.openfini.soundUI.model().patterns)]), [false, patterns], "the song stands still and is unchanged");
      await j.eval(() => document.querySelector(".of-library__listen.active").scrollIntoView({ block: "center" }));
      await j.shot("listening");
      await listen("Open Doors");
      j.equal(await heard(), [], "stopped");
      await listen("Open Doors");
      await j.eval(() => window.openfini.soundUI.transport.start());
      j.equal(await heard(), [], "the song takes over");
      await j.eval(() => [...document.querySelectorAll(".of-library__item")].find((b) => /Open Doors/.test(b.textContent)).click());
      await j.until(() => window.openfini.doc.office.model.tempo[0].bpm === 124, "the pattern with its tempo");
      await j.run("sound.pattern.vary");
      await j.run("sound.pattern.new");
      await j.until(() => /B/.test(document.querySelector(".of-steps__pattern").textContent), "pattern B");
      await j.key("Mod+Z");
      await j.click(".of-steps__song");
      await j.until(() => Object.keys(window.openfini.doc.office.model.sections).length === 6, "the song");
      j.equal(await j.eval(() => window.openfini.soundUI.session.loop), null, "a song plays through");
      await j.shot("song");
      await j.key("Mod+Z");
      j.equal(await j.eval(() => Object.keys(window.openfini.doc.office.model.sections).length), 0, "one undo brings the loop back");
      if (await j.eval(() => window.openfini.soundUI.transport.playing)) await j.run("sound.play");
    },
  },
  {
    // What the preview promises, as one way through the app: New, Beat, play, change, save, open, export, undo.
    name: "sound-preview",
    options: { studio: "vector", prefs: { labsSound: true } },
    async run(j) {
      const song = () => window.openfini.doc.office.model;
      await j.eval(fakeDisk);
      await j.eval(() => window.openfini.setStudio("sound"));
      await j.key("Mod+N");
      await j.until(() => document.querySelector('.of-wl__sub .is-on[data-sub="sound"]'), "New is at Sound");
      await j.shot("new");
      await j.click(".of-wl__nav [data-page=templates]");
      await j.click('.of-wl [data-template="sound-beat"]');
      await j.until(() => document.querySelectorAll(".of-pad").length === 16 && !document.querySelector(".of-wl"), "the beat");
      await j.click(".of-sound-transport__play");
      await j.until(() => window.openfini.soundUI.runtime.meters().master.peak[0] > -40, "sound");
      j.equal(await j.eval(() => [window.openfini.soundUI.runtime.kind === "silent", !!document.querySelector(".of-sound-transport__note")]), [false, false], "no note about missing sound");
      const first = await j.eval(model);

      // steps, tempo, swing and a pad, all while it plays
      await j.click('.of-step[aria-label^="Kick, step 3,"]');
      j.equal(await j.eval(() => window.openfini.doc.office.model.patterns.p1.lanes[36].some(([t]) => t === 480)), true, "a click sets a hit");
      const type = async (sel, value) => {
        await j.eval((q, v) => {
          const i = document.querySelector(q);
          i.focus();
          i.value = v;
          i.dispatchEvent(new Event("input", { bubbles: true }));
          i.dispatchEvent(new Event("change", { bubbles: true }));
          i.blur();
        }, sel, value);
      };
      await type(".of-sound-transport input", "120");
      j.equal((await j.eval(song)).tempo[0].bpm, 120, "tempo");
      await type(".of-steps__swing input", "66");
      j.equal((await j.eval(song)).patterns.p1.swing, 0.66, "swing");
      await j.eval(() => document.activeElement.blur());
      await j.key("c");
      await j.until(() => document.querySelector(".of-steps__row.is-chosen .of-steps__name, .of-steps__row.is-chosen")?.textContent.includes("Snare"), "the key plays and chooses the snare");
      j.equal(await j.eval(() => window.openfini.soundUI.transport.playing), true, "it still plays");
      await j.click(".of-sound-transport__play");
      const changed = await j.eval(model);

      // save, close, open
      await j.run("file.save");
      await j.until(() => window.openfini.doc.saved, "the save");
      const name = await j.eval(() => Object.keys(window.disk)[0]);
      await j.eval(() => window.openfini.closeDoc(window.openfini.doc));
      await j.eval(openSong, name);
      await j.until(() => document.querySelectorAll(".of-pad").length === 16, "the file");
      j.equal(await j.eval(model), changed, "the file holds the same song");

      // export: once with its end, once as an exact loop
      const wav = async (loop) => {
        await j.key("Mod+Shift+E"); // a message may still cover the button
        await j.until(() => document.querySelector(".of-sound-export"), "the export dialog");
        await j.until(() => customElements.get("sl-select") && document.querySelector("sl-dialog[open] sl-button[variant=primary]"), "the button");
        if (loop) await j.eval(() => { const s = document.querySelector(".of-sound-export sl-select"); s.value = "true"; s.dispatchEvent(new Event("sl-change")); });
        else await j.shot("export");
        await j.click("sl-dialog[open] sl-button[variant=primary]");
        await j.until(() => !document.querySelector("sl-dialog") && Object.keys(window.disk).some((n) => n.endsWith(".wav")), "the file");
        return j.eval(() => {
          const key = Object.keys(window.disk).find((n) => n.endsWith(".wav"));
          const b = window.disk[key];
          delete window.disk[key];
          const v = new DataView(b.buffer, b.byteOffset);
          let top = 0;
          for (let i = 44; i < b.length; i += 2) top = Math.max(top, Math.abs(v.getInt16(i, true)));
          return { frames: (b.length - 44) / 4, rate: v.getUint32(24, true), top: top / 32768 };
        });
      };
      const whole = await wav(false);
      const exact = await wav(true);
      j.equal([exact.rate, exact.frames], [48000, 48000 * 8], "four bars at 120 are eight seconds");
      j.equal(whole.frames >= exact.frames && whole.top > 0.1 && whole.top < 0.95, true, `loud enough and not clipped (${whole.top})`);

      // undo in the open file
      await j.click('.of-step[aria-label^="Clap, step 1,"]');
      await j.key("Mod+Z");
      j.equal(await j.eval(model), changed, "undo");
      j.equal(first === changed, false, "the song was changed");
      await j.shot("end");
    },
  },
  {
    // From the key to the first sample that is not silent, at the point where the sound leaves for the device. The way
    // through the device itself is what the browser says about it (a headless browser has none that counts).
    name: "sound-pad-latency",
    options: { studio: "vector", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(() => {
        const code = `registerProcessor("ear", class extends AudioWorkletProcessor {
          process([[l]]) { const on = !!l && l.some((x) => Math.abs(x) > 1e-4); if (on !== this.on) this.port.postMessage(this.on = on); return true; }
        });`;
        const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
        const { connect } = AudioNode.prototype;
        window.heard = [];
        window.addEventListener("keydown", (e) => e.key === "d" && window.heard.push({ key: e.timeStamp }), true);
        AudioNode.prototype.connect = function (to, ...rest) {
          if (to === this.context.destination && !window.ear) {
            window.ear = this.context;
            this.context.audioWorklet.addModule(url).then(() => {
              const node = new AudioWorkletNode(this.context, "ear", { numberOfOutputs: 0 });
              node.port.onmessage = (e) => { const last = window.heard.at(-1); if (e.data && last && !last.ms) last.ms = performance.now() - last.key; };
              connect.call(this, node);
            });
          }
          return connect.call(this, to, ...rest);
        };
      });
      await j.eval(async () => void (await (await import("/src/sound/index.js")).newSound(window.openfini, { start: "beat" })));
      await j.until(() => document.querySelectorAll(".of-pad").length === 16, "the pads");
      await j.key("d"); // the hat is silent again soon
      await new Promise((r) => setTimeout(r, 1500));
      await j.eval(() => void (window.heard.length = 0));
      for (let i = 0; i < 12; i++) {
        await j.key("d");
        await new Promise((r) => setTimeout(r, 900));
      }
      const r = await j.eval(() => ({ ms: window.heard.map((h) => h.ms ?? null), base: window.ear.baseLatency * 1000, output: window.ear.outputLatency * 1000 }));
      const ms = r.ms.filter((x) => x !== null).sort((a, b) => a - b);
      console.log(`pad to output: middle ${ms[ms.length >> 1]?.toFixed(1)} ms, longest ${ms.at(-1)?.toFixed(1)} ms; the browser names ${r.base.toFixed(1)} ms (base) and ${r.output.toFixed(1)} ms (output)`);
      j.equal(ms.length, 12, "every key is heard");
      j.equal(ms[6] < 40, true, `within 40 ms (${ms.map((x) => x.toFixed(1))})`);
    },
  },
  {
    name: "sound-locked",
    options: { studio: "vector", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(putSong, "newer.ofini", "m.schema = 99; m.fromTheFuture = { a: 1 };");
      await j.eval(openSong, "newer.ofini");
      await j.until(() => /newer OpenFini/.test(document.querySelector(".of-sound__closed")?.textContent), "the message about the newer version");
      await j.eval(putSong, "broken.ofini", "Object.values(m.clips)[0].track = 'gone';");
      await j.eval(openSong, "broken.ofini");
      await j.until(() => /clips/.test(document.querySelector(".of-sound__closed code")?.textContent), "the path of the problem");
      await j.shot("broken");
      j.equal(await j.eval(() => Object.values(window.openfini.doc.office.model.clips)[0].track), "gone", "nothing was repaired silently");
    },
  },
  {
    name: "sound-together",
    options: { studio: "vector", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(async () => void (await (await import("/src/sound/index.js")).newSound(window.openfini, { start: "song" })));
      await j.until(() => !!window.openfini.soundUI, "the song");
      // a room with one other person, whose computer is a second copy of the record engine
      await j.eval(async () => {
        const [{ getLive }, { OfficeSync }, { soundCollabAdapter }] = await Promise.all([import("/src/ui/collab/live.js"), import("/src/collab/office-sync.js"), import("/src/sound/collab.js")]);
        const app = window.openfini;
        const other = { model: app.doc.office.model };
        const session = { id: "me", state: "open", myRole: "host", isHost: true, members: [], member: () => null, send: async () => {}, op: async ({ ops }) => void (other.model = other.sync.remote(JSON.parse(JSON.stringify(ops)), other.model).model) };
        other.sync = new OfficeSync(soundCollabAdapter, other.model, { site: "other" });
        const live = getLive({ app, session, changed: () => {} });
        await live.share(app.doc, "live");
        other.edit = (model) => {
          other.model = model;
          live.bindings.get(app.doc.id).receive("other", { kind: "office", ops: JSON.parse(JSON.stringify(other.sync.local(model))) });
        };
        window.other = other;
      });
      await j.eval(async () => {
        const { apply } = await import("/src/engine/sound/ops.js");
        window.openfini.soundUI.run({ op: "clip.move", ids: ["c1"], by: 3840 }, "Move Clip");
        window.other.edit(apply(window.other.model, { op: "clip.update", id: "c2", set: { name: "Theirs" } }).model);
      });
      const clips = () => JSON.stringify([window.openfini.doc.office.model, window.other.model].map((m) => [m.clips.c1.at, m.clips.c2.name]));
      await j.until(() => window.other.model.clips.c1.at === 3840, "my edit at the other person");
      j.equal(await j.eval(clips), '[[3840,"Theirs"],[3840,"Theirs"]]', "both edits are in both songs");
      await j.until(() => window.openfini.soundUI.timeline.clips("t2").some((x) => x.c.name === "Theirs"), "their edit on the screen");
      await j.eval(() => window.openfini.doc.undo());
      await j.until(() => window.other.model.clips.c1.at === 0, "my undo at the other person");
      j.equal(await j.eval(clips), '[[0,"Theirs"],[0,"Theirs"]]', "undo takes back only my step");
    },
  },
];

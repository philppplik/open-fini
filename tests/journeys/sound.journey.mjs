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
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=option]").length === 4, "the song after turning the studio on");
      j.equal(await j.eval(model), before, "opening changes nothing");
    },
  },
  {
    name: "sound-song",
    options: { studio: "vector", lang: "de", prefs: { labsSound: true } },
    async run(j) {
      await j.eval(fakeDisk);
      await j.eval(() => window.openfini.setStudio("sound"));
      await j.until(() => document.querySelectorAll(".of-sound-start__card").length === 4, "the start screen");
      await j.shot("start");
      await j.click('[data-start="song"]');
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=option]").length === 4, "four tracks");
      await j.until(() => document.querySelectorAll(".of-sound-coming").length >= 2, "the panels");
      const first = await j.eval(model);
      await j.click(".of-sound-tracks [role=option]");
      await j.until(() => document.querySelector(".of-sound-details__name"), "the details");
      await j.shot("song");
      await j.run("sound.track.duplicate");
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=option]").length === 5, "the copy");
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
      await j.until(() => [...document.querySelectorAll(".of-sound-clip")].some((c) => c.textContent === "Theirs"), "their edit on the screen");
      await j.eval(() => window.openfini.doc.undo());
      await j.until(() => window.other.model.clips.c1.at === 0, "my undo at the other person");
      j.equal(await j.eval(clips), '[[0,"Theirs"],[0,"Theirs"]]', "undo takes back only my step");
    },
  },
];

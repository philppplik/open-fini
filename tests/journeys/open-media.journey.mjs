// A video opens as a film and music as a song, from every door: File ▸ Open, "Open with", a drop.

/** A WAV file with a tone: `seconds` long, mono, 44,100 frames per second. */
const wav = (seconds) => {
  const n = Math.round(seconds * 44100);
  const v = new DataView(new ArrayBuffer(44 + n * 2));
  const put = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  put(0, "RIFF"), v.setUint32(4, 36 + n * 2, true), put(8, "WAVEfmt "), v.setUint32(16, 16, true), v.setUint16(20, 1, true), v.setUint16(22, 1, true);
  v.setUint32(24, 44100, true), v.setUint32(28, 88200, true), v.setUint16(32, 2, true), v.setUint16(34, 16, true), put(36, "data"), v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 16) * 12000, true);
  window.media = { ...window.media, "Lied.wav": new Uint8Array(v.buffer) };
};
/** Records a moving picture of 320 × 180 with this browser. */
const film = async () => {
  const c = Object.assign(document.createElement("canvas"), { width: 320, height: 180 });
  const g = c.getContext("2d");
  const parts = [];
  const rec = new MediaRecorder(c.captureStream(30), { mimeType: "video/webm;codecs=vp8" });
  rec.ondataavailable = (e) => parts.push(e.data);
  rec.start();
  for (let i = 0; i < 36; i++) {
    g.fillStyle = `hsl(${i * 10} 80% 50%)`;
    g.fillRect(0, 0, 320, 180);
    await new Promise((r) => setTimeout(r, 33));
  }
  await new Promise((r) => ((rec.onstop = r), rec.stop()));
  window.media = { ...window.media, "Urlaub.webm": new Uint8Array(await new Blob(parts).arrayBuffer()) };
};
const open = (name) => window.openfini.openFile({ name, bytes: window.media[name] }).then(() => {});
const dropOn = (selector, name) => {
  const data = new DataTransfer();
  data.items.add(new File([window.media[name]], name));
  document.querySelector(selector).dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
};
const film0 = () => {
  const m = window.openfini.doc.office.model;
  const clips = Object.values(m.clips);
  return { kind: window.openfini.doc.office.kind, name: window.openfini.doc.name, size: [m.width, m.height], fps: m.fps > 5, clips: clips.filter((c) => c.type === "video").length, start: Math.min(...clips.map((c) => c.start)), whole: clips.every((c) => Math.abs(c.dur - Object.values(m.media)[0].duration) < 0.1) };
};

export const journeys = [
  {
    name: "open-video",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(film);
      await j.eval(open, "Urlaub.webm");
      await j.until(() => !!window.openfini.sceneUI, "the film");
      j.equal(await j.eval(film0), { kind: "scene", name: "Urlaub", size: [320, 180], fps: true, clips: 1, start: 0, whole: true }, "a film of the size and length of the video");
      await j.shot("film");
      // dropped into the open film it goes in there; the same file opened again would be a film of its own
      await j.eval(dropOn, ".of-scene-view", "Urlaub.webm");
      await j.until(() => Object.keys(window.openfini.doc.office.model.media).length === 2, "the dropped video in the same film");
      j.equal(await j.eval(() => window.openfini.docs.length), 1, "documents");
      // a file nobody can play is explained
      await j.eval(() => void (window.media["Kaputt.mp4"] = new Uint8Array(4000).fill(7)));
      await j.eval(open, "Kaputt.mp4");
      await j.until(() => /cannot play/.test(document.querySelector("sl-dialog[open]")?.label || document.querySelector(".of-dialog, sl-dialog")?.textContent || ""), "the reason in plain words");
      j.equal(await j.eval(() => window.openfini.docs.length), 1, "no empty document for a damaged file");
    },
  },
  {
    // what the desktop app hands over for a large film: an address that is read in parts instead of bytes
    name: "open-large-video",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(film);
      await j.eval(() => {
        const bytes = window.media["Urlaub.webm"];
        const url = URL.createObjectURL(new Blob([bytes], { type: "video/webm" }));
        return window.openfini.openFile({ name: "Urlaub.webm", path: "C:\\Filme\\Urlaub.webm", mime: "video/webm", source: { size: bytes.length, url } }).then(() => {});
      });
      await j.until(() => !!window.openfini.sceneUI, "the film");
      j.equal(await j.eval(film0), { kind: "scene", name: "Urlaub", size: [320, 180], fps: true, clips: 1, start: 0, whole: true }, "the same film as from bytes");
      const kept = () => {
        const [m] = Object.values(window.openfini.doc.office.model.media);
        return { bytes: "bytes" in m, path: m.path, whole: m.size === window.media["Urlaub.webm"].length, print: /^fp1:/.test(m.hash), saved: JSON.stringify(window.openfini.doc.office.manifest()).includes("blob:") };
      };
      j.equal(await j.eval(kept), { bytes: false, path: "C:\\Filme\\Urlaub.webm", whole: true, print: true, saved: false }, "the film stays in its file, and the address is not saved");
      const colored = () => {
        const c = document.querySelector(".of-scene-view__canvas");
        const d = new OffscreenCanvas(8, 8).getContext("2d");
        d.drawImage(c, 0, 0, 8, 8);
        const p = d.getImageData(4, 4, 1, 1).data;
        return Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]) > 100;
      };
      await j.until(colored, "its picture in the viewer");
      await j.eval(() => window.openfini.sceneUI.seek(0.8));
      await j.until(() => document.querySelector(".of-scene-tc").textContent !== "00:00:00:00" && true, "another moment");
      await j.until(colored, "its picture there");
    },
  },
  {
    name: "open-music",
    options: { studio: "vector" },
    async run(j) {
      await j.eval(wav, 2);
      await j.eval(open, "Lied.wav");
      const button = (text) => [...document.querySelectorAll("sl-button, button")].some((b) => b.textContent.trim() === text);
      await j.until(button, "the question, because the Sound Studio is off", 10000, "Turn on Sound Studio");
      await j.shot("ask");
      await j.eval(() => [...document.querySelectorAll("sl-button, button")].find((b) => b.textContent.trim() === "Turn on Sound Studio").click());
      await j.until(() => !!window.openfini.soundUI, "the song");
      const song = () => {
        const m = window.openfini.doc.office.model;
        const [s] = Object.values(m.sources);
        return { kind: window.openfini.doc.office.kind, name: window.openfini.doc.name, tracks: Object.values(m.tracks).map((t) => t.type).sort(), clips: Object.values(m.clips).map((c) => [c.type, c.at]), frames: s.frames, rate: s.rate };
      };
      j.equal(await j.eval(song), { kind: "sound", name: "Lied", tracks: ["audio", "master"], clips: [["audio", 0]], frames: 96000, rate: 48000 }, "a song with the file on an audio track");
      const level = await j.eval(async () => {
        // exported without having been played before
        const { renderSong } = await import("/src/sound/export/index.js");
        const [d] = (await renderSong(window.openfini.soundUI)).channels;
        return Math.max(...d.subarray(9600, 19200)) > 0.1;
      });
      j.equal(level, true, "the file is heard");
      await j.shot("song");
      await j.eval(dropOn, ".of-sound-arrange", "Lied.wav");
      await j.until(() => Object.keys(window.openfini.doc.office.model.tracks).length === 3, "the dropped file on a track of its own");
      await j.run("edit.undo");
      j.equal(await j.eval(() => [Object.keys(window.openfini.doc.office.model.tracks).length, window.openfini.docs.length]), [2, 1], "one undo step, one document");
    },
  },
];

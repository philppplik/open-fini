// The timeline and the mixing desk of the Sound Studio: every edit by mouse and by keyboard, touch, a narrow window, and
// how smooth a big song is.
const open = async (j, start = "song") => {
  await j.eval(async (s) => void (await (await import("/src/sound/index.js")).newSound(window.openfini, { start: s })), start);
  await j.until(() => window.openfini.soundUI?.timeline?.rows.length > 0, "the timeline");
  await j.settle();
};
/** Place of a position in the song, on a track, in the window. `part` is a share of the height of its row. */
const at = (j, track, ticks, part = 0.6) =>
  j.eval((id, u, y) => {
    const tl = window.openfini.soundUI.timeline;
    const r = tl.scroller.getBoundingClientRect();
    const row = tl.rows.find((x) => x.id === id);
    return { x: r.left + tl.xOf(u), y: r.top + tl.top - tl.scroller.scrollTop + row.y + row.h * y };
  }, track, ticks, part);
const model = (j, fn, ...args) => j.eval(new Function("...a", `return (${fn})(window.openfini.soundUI.model(), window.openfini.soundUI, ...a)`), ...args);
const BAR = 3840;

export const journeys = [
  {
    name: "sound-arrange-mouse",
    options: { studio: "vector", view: { width: 1440, height: 900 }, prefs: { labsSound: true } },
    async run(j) {
      await open(j);
      const clip = (id) => model(j, (m, ws, k) => m.clips[k] && [m.clips[k].track, m.clips[k].at, m.clips[k].len], id);
      // move, with the grid
      await j.drag(await at(j, "t1", BAR), await at(j, "t1", BAR * 3 + 40));
      j.equal(await clip("c1"), ["t1", BAR * 2, BAR * 8], "the clip moved by two bars, exactly on the grid");
      await j.key("Mod+Z");
      j.equal(await clip("c1"), ["t1", 0, BAR * 8], "one step back");
      // to another track
      await j.drag(await at(j, "t1", BAR), await at(j, "t2", BAR));
      j.equal((await clip("c1"))[0], "t2", "the clip is on the other track");
      await j.key("Mod+Z");
      // trim the end, half a bar in
      await j.drag({ ...(await at(j, "t1", BAR * 8)), x: (await at(j, "t1", BAR * 8)).x - 3 }, { ...(await at(j, "t1", BAR * 4)), x: (await at(j, "t1", BAR * 4)).x - 3 });
      j.equal(await clip("c1"), ["t1", 0, BAR * 4], "trimmed to four bars");
      // a copy with Alt
      await j.drag(await at(j, "t1", BAR), await at(j, "t1", BAR * 5), { modifiers: 1 });
      j.equal(await model(j, (m) => Object.values(m.clips).filter((c) => c.track === "t1").map((c) => c.at).sort((a, b) => a - b)), [0, BAR * 4], "original and copy");
      // the empty lane moves the playhead, S splits there
      await j.eval(() => window.openfini.soundUI.set({ clips: ["c2"] }));
      await j.eval((t) => window.openfini.soundUI.transport.seek(t), 48000 * 5); // bar 3 at 96 bpm
      await j.key("S");
      j.equal(await clip("c2"), ["t2", 0, BAR * 2], "split at the playhead");
      // Escape gives up a drag
      const before = await model(j, (m) => JSON.stringify(m.clips));
      const a = await at(j, "t3", BAR);
      const b = await at(j, "t3", BAR * 4);
      await j.s("Input.dispatchMouseEvent", { type: "mousePressed", ...a, button: "left", buttons: 1, clickCount: 1 });
      await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", ...b, button: "left", buttons: 1 });
      await j.key("Escape");
      await j.s("Input.dispatchMouseEvent", { type: "mouseReleased", ...b, button: "left", buttons: 0, clickCount: 1 });
      j.equal(await model(j, (m) => JSON.stringify(m.clips)), before, "nothing changed");
      // several clips with a frame, then one key deletes them
      await j.drag(await at(j, "t1", BAR * 8.1, 0.3), await at(j, "t2", BAR * 0.5, 0.8));
      j.equal(await j.eval(() => window.openfini.soundUI.session.clips.length), 4, "the frame caught four clips");
      await j.key("Delete");
      j.equal(await model(j, (m) => Object.values(m.clips).filter((c) => c.track === "t1" || c.track === "t2").length), 0, "they are gone");
      await j.key("Mod+Z");
      // a new pattern on an empty lane
      await j.run("sound.track.pattern");
      const track = await j.eval(() => window.openfini.soundUI.session.tracks[0]);
      await j.click(await at(j, track, BAR * 2.4), { count: 2 });
      j.equal(await model(j, (m, ws, id) => Object.values(m.clips).filter((c) => c.track === id).map((c) => [c.at, c.len]), track), [[BAR * 2, BAR]], "one bar, where it was clicked");
      await j.shot("edited");
      // the loop: drag in the strip above the bars
      const top = await j.eval(() => { const r = window.openfini.soundUI.timeline.scroller.getBoundingClientRect(); return r.top + 7; });
      await j.drag({ x: (await at(j, "t1", BAR * 2)).x, y: top }, { x: (await at(j, "t1", BAR * 4)).x + 2, y: top });
      j.equal(await j.eval(() => window.openfini.soundUI.session.loop), [BAR * 2, BAR * 4], "a loop of two bars");
      await j.eval(() => window.openfini.soundUI.set({ clips: [] }));
      await j.key("L");
      j.equal(await j.eval(() => window.openfini.soundUI.session.loop), null, "off");
    },
  },
  {
    name: "sound-arrange-keyboard",
    options: { studio: "vector", lang: "en", view: { width: 1280, height: 800 }, prefs: { labsSound: true } },
    async run(j) {
      await open(j);
      const said = () => j.eval(() => document.getElementById(document.querySelector(".of-tl__list").getAttribute("aria-activedescendant"))?.textContent || "");
      await j.eval(() => document.querySelector(".of-tl__list").focus());
      await j.key("ArrowRight");
      j.equal(await said(), "Drums, clip Drums, bar 1 to 8", "what a screen reader hears");
      await j.run("sound.snap"); // off and on again by the key
      await j.key("G");
      await j.eval(() => { window.openfini.soundUI.session.view.grid = 960; });
      await j.key("ArrowRight", 4);
      j.equal(await said(), "Drums, clip Drums, bar 2 to 9", "moved by four beats");
      await j.key("Shift+ArrowLeft", 4);
      j.equal(await said(), "Drums, clip Drums, bar 2 to 8", "the end trimmed");
      await j.key("Mod+Shift+ArrowRight", 4);
      j.equal(await said(), "Drums, clip Drums, bar 3 to 8", "the start trimmed");
      await j.key("ArrowDown");
      j.equal(await said(), "Bass, clip Bass, bar 1 to 8", "the next track");
      await j.key("Mod+ArrowDown");
      j.equal(await model(j, (m) => m.clips.c2.track), "t3", "moved to another track");
      await j.key("Mod+Z");
      await j.key("M");
      j.equal(await model(j, (m) => m.clips.c2.mute), true, "muted");
      await j.key("Mod+D");
      j.equal(await model(j, (m) => Object.keys(m.clips).length), 5, "duplicated");
      await j.key("Mod+C");
      await j.key("Mod+V");
      j.equal(await model(j, (m) => Object.keys(m.clips).length), 6, "pasted");
      // automation: a lane, a point, its value
      await j.key("A");
      await j.run("sound.automation.point");
      await j.key("ArrowUp", 3);
      j.ok((await said()).startsWith("Volume, 1.1.00, "), "the point is read");
      j.ok((await model(j, (m) => m.curves["t2/gain"][0][1])) > -6, "louder than the track was");
      await j.key("Delete");
      j.equal(await model(j, (m) => m.curves["t2/gain"] ?? null), null, "the point is gone");
      // tracks: from the clips to the heads
      await j.eval(() => document.querySelector('.of-sound-tracks [data-track="t2"]').focus());
      await j.key("Shift+S");
      j.equal(await j.eval(() => window.openfini.soundUI.session.solo), ["t2"], "solo");
      await j.key("Alt+ArrowUp");
      j.equal(await j.eval(() => window.openfini.soundUI.timeline.rows.map((r) => r.id)), ["t2", "t1", "t3", "t4"], "the track moved up");
      // Space plays wherever the focus is, and stops
      await j.key("Space");
      await j.until(() => window.openfini.soundUI.transport.playing, "playing");
      await j.key("Space");
      await j.until(() => !window.openfini.soundUI.transport.playing, "stopped");
    },
  },
  {
    name: "sound-mixer",
    options: { studio: "vector", view: { width: 1440, height: 900 }, prefs: { labsSound: true } },
    async run(j) {
      await open(j);
      await j.key("X");
      await j.until(() => document.querySelectorAll(".of-strip").length === 5 && document.querySelector(".of-strip").offsetParent, "five strips");
      const gain = () => model(j, (m) => m.tracks.t1.gain);
      const cap = '[data-strip="t1"] .of-fader';
      const box = await j.at(`${cap} .of-fader__cap`);
      await j.drag(box, { x: box.x, y: box.y + 30 });
      const low = await gain();
      j.ok(low < -4 && low > -40, `the fader went down to ${low} dB`);
      await j.key("Mod+Z");
      j.equal(await gain(), 0, "a whole drag is one step");
      await j.eval((s) => document.querySelector(s).focus(), cap);
      await j.key("ArrowDown", 2);
      j.equal(await gain(), -1, "by keyboard");
      j.equal(await j.eval((s) => document.querySelector(s).getAttribute("aria-valuetext"), cap), "−1.0 decibels", "what is read");
      await j.click('[data-strip="t1"] .of-strip__db');
      await j.type("-7,5");
      await j.key("Enter");
      j.equal(await gain(), -7.5, "typed");
      await j.click(cap, { count: 2 });
      await j.until(() => window.openfini.soundUI.model().tracks.t1.gain === 0, "0 dB after a double click");
      // an effect and a send from the wide strip
      await j.click('[data-strip="t2"] .of-strip__name');
      await j.until(() => document.querySelector('[data-strip="t2"].is-wide .of-strip__slot.is-empty'), "the wide strip");
      await j.eval(async () => {
        const T = await import("/src/sound/arrange/tracks.js");
        T.addEffect(window.openfini.soundUI, "t2", "compressor");
        T.sendToNewRoom(window.openfini.soundUI, "t2");
      });
      await j.until(() => document.querySelector('[data-strip="t2"] .of-strip__send') && document.querySelector(".of-device"), "insert, send and device");
      j.equal(await model(j, (m) => Object.values(m.effects).map((e) => [e.type, e.params.mix ?? null]).filter(([x]) => x === "reverb")), [["reverb", 1]], "the room gives only echo");
      // the meters move, and they fall silent
      await j.key("Space");
      const lit = () => j.eval(() => { const c = document.querySelector('[data-strip="master"] canvas'); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 1] > d[i] + 40) n++; return n; });
      await j.until(() => window.openfini.soundUI.runtime.meters().master.peak[0] > -40, "sound");
      await new Promise((r) => setTimeout(r, 1500));
      j.ok((await lit()) > 50, "the master meter shows level");
      await j.shot("mixer");
      // the metronome is heard and is not part of the song
      const before = await model(j, (m) => Object.keys(m.tracks).length);
      await j.key("C");
      await j.until(() => window.openfini.soundUI.runtime.meters().tracks["metronome-click"]?.peak[0] > -40, "a click");
      j.equal(await model(j, (m) => Object.keys(m.tracks).length), before, "the song has no new track");
      await j.key("Space");
      await new Promise((r) => setTimeout(r, 4500));
      j.equal(await lit(), 0, "silent again");
      // calm: what is visible at the start
      await j.eval(() => { window.openfini.soundUI.set({ tracks: [], clips: [] }); });
    },
  },
  {
    name: "sound-arrange-audio",
    options: { studio: "vector", lang: "en", view: { width: 1440, height: 900 }, prefs: { labsSound: true } },
    async run(j) {
      await open(j);
      // a voice-like recording of eight bars at 96 bpm: 20 seconds with phrases
      await j.eval(() => {
        const n = 20 * 44100;
        const v = new DataView(new ArrayBuffer(44 + n * 2));
        const put = (at, text) => [...text].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
        put(0, "RIFF"), v.setUint32(4, 36 + n * 2, true), put(8, "WAVEfmt "), v.setUint32(16, 16, true), v.setUint16(20, 1, true), v.setUint16(22, 1, true);
        v.setUint32(24, 44100, true), v.setUint32(28, 88200, true), v.setUint16(32, 2, true), v.setUint16(34, 16, true), put(36, "data"), v.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) {
          const x = i / 44100;
          const phrase = Math.max(0, Math.sin((x / 2.5) * 2 * Math.PI)) ** 0.6 * (0.55 + 0.45 * Math.sin(x * 23) * Math.sin(x * 7.3));
          v.setInt16(44 + i * 2, Math.sin(x * 2 * Math.PI * 220) * phrase * 14000, true);
        }
        window.voice = new Uint8Array(v.buffer);
        window.drag = (type, x, y, ...names) => {
          const data = new DataTransfer();
          for (const name of names) data.items.add(new File([window.voice], name));
          document.querySelector(".of-sound-arrange").dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data, clientX: x, clientY: y }));
        };
      });
      const drag = (type, p, ...names) => j.eval((...a) => window.drag(...a), type, p.x, p.y, ...names);
      const audio = () => model(j, (m) => Object.values(m.clips).filter((c) => c.type === "audio").map((c) => [m.tracks[c.track].name, c.at]).sort((a, b) => a[1] - b[1]));
      // on a track with notes: a track of its own, at the bar that the line shows
      await drag("dragover", await at(j, "t1", BAR * 2 + 60), "Voice.wav");
      j.equal(await j.eval(() => window.openfini.soundUI.timeline.snapAt), BAR * 2, "the line is on the bar");
      await drag("drop", await at(j, "t1", BAR * 2 + 60), "Voice.wav");
      await j.until(() => Object.values(window.openfini.soundUI.model().clips).some((c) => c.type === "audio"), "the recording");
      j.equal(await audio(), [["Voice", BAR * 2]], "a new track, at bar 3");
      j.equal(await j.eval(() => window.openfini.soundUI.timeline.snapAt), null, "the line is gone");
      await j.key("Mod+Z");
      j.equal(await audio(), [], "one step back");
      // two files: two tracks that start together
      await drag("drop", await at(j, "t1", 0), "Voice.wav", "Guitar.wav");
      await j.until(() => Object.values(window.openfini.soundUI.model().clips).filter((c) => c.type === "audio").length === 2, "both recordings");
      j.equal((await audio()).map((x) => x[1]), [0, 0], "they start together");
      const [voice, guitar] = await model(j, (m) => ["Voice", "Guitar"].map((n) => Object.keys(m.tracks).find((id) => m.tracks[id].name === n)));
      // onto a track with recordings
      await j.eval((id) => window.openfini.soundUI.timeline.reveal(0, 1, id), guitar);
      await drag("dragover", await at(j, guitar, BAR * 4), "Solo.wav");
      j.equal(await j.eval(() => window.openfini.soundUI.timeline.dropRow), guitar, "the track is marked");
      await drag("drop", await at(j, guitar, BAR * 4), "Solo.wav");
      await j.until(() => Object.values(window.openfini.soundUI.model().clips).filter((c) => c.type === "audio").length === 3, "the third recording");
      j.equal(await model(j, (m, ws, id) => Object.values(m.clips).filter((c) => c.track === id).map((c) => c.at).sort((a, b) => a - b), guitar), [0, BAR * 4], "on the same track");
      await j.key("Mod+Z");
      // split, crossfade, fades: what is seen is what is heard
      const clipsOf = (id) => model(j, (m, ws, k) => Object.entries(m.clips).filter(([, c]) => c.track === k).sort((a, b) => a[1].at - b[1].at).map(([id]) => id), id);
      await j.eval((id) => window.openfini.soundUI.set({ tracks: [], clips: [id] }), (await clipsOf(voice))[0]);
      await j.eval(() => window.openfini.soundUI.transport.seek(48000 * 5.6));
      await j.key("S");
      const parts = await clipsOf(voice);
      j.equal(parts.length, 2, "split in two");
      await j.eval((ids) => window.openfini.soundUI.set({ clips: ids }), parts);
      await j.run("sound.clip.crossfade");
      j.ok(await model(j, (m, ws, a, b) => m.clips[a].fade[1] > 0 && m.clips[b].fade[0] > 0, ...parts), "both sides fade");
      const [clip] = await clipsOf(guitar);
      await j.eval((id) => window.openfini.soundUI.set({ clips: [id] }), clip);
      const corner = await at(j, guitar, 0, 0.36);
      await j.drag({ x: corner.x + 4, y: corner.y }, { x: (await at(j, guitar, BAR * 2)).x, y: corner.y });
      j.ok(await model(j, (m, ws, id) => Math.abs(m.clips[id].fade[0] / m.clips[id].frames - 0.25) < 0.02, clip), "a fade of two bars");
      const heard = (id, fade) => j.eval(async (track, clip, start) => {
        const { renderSong } = await import("/src/sound/export/index.js");
        const ws = window.openfini.soundUI;
        const m = ws.model();
        const tracks = Object.fromEntries(Object.entries(m.tracks).map(([k, x]) => [k, k === track || x.type === "master" ? x : { ...x, mute: true }]));
        const c = m.clips[clip];
        const alone = { ...m, tracks, clips: { ...m.clips, [clip]: { ...c, fade: start ? c.fade : [0, 0] } } };
        const [d] = (await renderSong({ model: () => alone, runtime: ws.runtime, mediaOf: ws.mediaOf })).channels;
        return [0.4, 2.9, 5.4].map((s) => d.subarray(s * 48000, (s + 0.2) * 48000).reduce((n, x) => Math.max(n, Math.abs(x)), 0));
      }, guitar, id, fade);
      const [faded, whole] = [await heard(clip, true), await heard(clip, false)];
      const share = faded.map((x, i) => x / whole[i]);
      // equal power: the sine of a quarter turn, as the timeline draws it
      j.ok([0.5, 3, 5].every((s, i) => Math.abs(share[i] - Math.sin((s / 5) * (Math.PI / 2))) < 0.06), `the fade that is drawn is heard: ${share.map((x) => x.toFixed(3))}`);
      await j.until(() => window.openfini.soundUI.timeline.rows.length >= 6, "all tracks");
      await j.settle();
      await j.shot("audio");
      // docs/concepts/suite-tools-and-skills.md: at most 75 with something selected; library entries are content and the pads an instrument
      const controls = await j.eval(() => [...document.querySelectorAll("button, input, select, textarea, sl-button, sl-select, sl-range, sl-switch, sl-input, [role=button], [role=slider], [role=tab], a[href]")].filter((e) => !e.closest(".of-library__list, .of-pads__main") && e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0).length);
      j.ok(controls <= 75, `${controls} visible controls`);
      // the slider of a fade reaches as far as the clip has room
      j.equal(await j.eval(() => document.querySelectorAll(".of-sound-details sl-range")[1].max), 20, "seconds");
      await j.eval(() => window.openfini.setPref("theme", "dark"));
      await j.settle();
      await j.shot("audio-dark");
      // a kit with few sounds: only those, all of them whole
      j.equal(await j.eval(() => {
        const room = document.querySelector(".of-pads__main").getBoundingClientRect();
        const pads = [...document.querySelectorAll(".of-pad")].filter((p) => p.checkVisibility());
        return [pads.length, pads.every((p) => { const r = p.getBoundingClientRect(); return r.top >= room.top && r.bottom <= room.bottom && r.height >= 40 && p.textContent.trim(); })];
      }), [4, true], "four pads, none cut off");
      await j.eval(() => window.openfini.dock.showPanel("sound-mixer"));
      await j.settle();
      await j.shot("mixer-dark");
    },
  },
  {
    name: "sound-arrange-narrow",
    options: { studio: "vector", view: { width: 390, height: 844 }, prefs: { labsSound: true } },
    async run(j) {
      await open(j);
      await j.shot("narrow");
      const page = await j.eval(() => [document.scrollingElement.scrollWidth, innerWidth]);
      j.ok(page[0] <= page[1], `the page is not wider than the window (${page})`);
      // a finger taps a clip, then drags it; two fingers zoom
      const touch = (type, ...points) => j.s("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, id) => ({ ...p, id })) });
      const a = await at(j, "t1", BAR);
      await touch("touchStart", a);
      await touch("touchEnd");
      await j.until(() => window.openfini.soundUI.session.clips[0] === "c1", "the tapped clip");
      const b = await at(j, "t1", BAR * 3);
      await touch("touchStart", a);
      for (const k of [0.25, 0.5, 0.75, 1]) await touch("touchMove", { x: a.x + (b.x - a.x) * k, y: a.y });
      await touch("touchEnd");
      j.equal(await model(j, (m) => m.clips.c1.at), BAR * 2, "dragged by two bars");
      const zoom = await j.eval(() => window.openfini.soundUI.timeline.view.zoom);
      await touch("touchStart", { x: 200, y: a.y }, { x: 240, y: a.y });
      await touch("touchMove", { x: 160, y: a.y }, { x: 290, y: a.y });
      await touch("touchEnd");
      j.ok((await j.eval(() => window.openfini.soundUI.timeline.view.zoom)) > zoom * 1.8, "two fingers zoom");
      await j.shot("zoomed");
    },
  },
  {
    name: "sound-arrange-empty",
    options: { studio: "vector", lang: "de", view: { width: 1280, height: 800 }, prefs: { labsSound: true } },
    async run(j) {
      await j.eval(async () => void (await (await import("/src/sound/index.js")).newSound(window.openfini, { start: "empty" })));
      await j.until(() => document.querySelector(".of-sound-arrange__empty button"), "the offers of an empty song");
      await j.shot("empty");
      await j.click(".of-sound-arrange__empty .of-btn--primary");
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=row]").length === 1, "the first track");
    },
  },
];

// Talking to the app (docs/vibe-voice.md ▸ "Hands-free") with a scripted recognizer, a scripted voice and a scripted model.
// No microphone is opened and nothing leaves the machine.

/** window.v: say(text) speaks one sentence into the bar, sees(text) waits for the bar, model(calls) scripts the assistant. */
function scripted() {
  return (async () => {
    const app = window.openfini;
    let rec = null;
    class Recognizer {
      start() { rec = this; }
      stop() { if (rec === this) rec = null; setTimeout(() => this.onend?.(), 0); }
    }
    window.SpeechRecognition = window.webkitSpeechRecognition = Recognizer;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: () => Promise.reject(new Error("no microphone in a journey")) });
    const read = [];
    let ending = null;
    class Utterance { constructor(text) { this.text = text; } }
    window.SpeechSynthesisUtterance = Utterance;
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
      getVoices: () => [{ voiceURI: "test", name: "Test", lang: "en-US", localService: true, default: true }, { voiceURI: "testde", name: "Test", lang: "de-DE", localService: true }],
      speak: (u) => { read.push(u.text); ending = u; if (!window.v.hold) setTimeout(() => u.onend?.(), 0); }, cancel: () => { const u = ending; ending = null; u?.onend?.(); }, addEventListener() {},
    } });
    const [{ getVibeHub }, { createMockProvider }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/providers/mock.js")]);
    const hub = getVibeHub(app);
    let calls = [];
    let answer = "Done.";
    const asked = [];
    hub.providerFor = async () => createMockProvider({ script: async function* (req) {
      const last = [...(req?.messages || [])].reverse().find((m) => m.role === "user");
      asked.push(JSON.stringify(last?.content ?? ""));
      const c = calls.shift();
      if (c === "wait") {
        await new Promise((r) => (window.v.go = r));
        return yield { type: "text", delta: answer };
      }
      if (!c) return yield { type: "text", delta: answer };
      yield { type: "tool_call", name: c[0], input: c[1] };
    } });
    const bar = () => document.querySelector(".of-voicebar");
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    window.v = {
      hub, read, asked, hold: false,
      model: (list, text = "Done.") => ((calls = list), (answer = text)),
      bar: () => ({ heard: bar()?.querySelector(".of-voicebar__heard").textContent, doing: bar()?.querySelector(".of-voicebar__doing").textContent, state: bar()?.dataset.state, buttons: [...(bar()?.querySelectorAll(".of-voicebar__acts button") || [])].map((b) => b.textContent.trim()), mode: bar()?.querySelector(".of-voicebar__mode").textContent }),
      click: (label) => [...bar().querySelectorAll("button")].find((b) => b.textContent.trim() === label || b.title === label).click(),
      listening: () => !!rec,
      partial: (text) => rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: false })] }),
      fail: (error) => rec.onerror({ error }),
      end: () => rec.stop(),
      async say(text) {
        for (let i = 0; !rec && i < 40; i++) {
          if (i === 5) app.voice.input.listening || app.voice.talk();
          await wait(25);
        }
        const r = rec;
        const words = text.split(" ");
        r.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: words[0] }], { isFinal: false })] });
        r.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
        if (r.continuous === false) r.stop();
        await app.voice.session.queue;
        await wait(80);
        return window.v.bar();
      },
    };
  })();
}
const start = async (j) => {
  await j.eval(scripted);
  await j.eval(() => void window.openfini.run("voice.talk"));
  await j.until(() => window.v.bar().buttons.includes("Start listening"), "the sentence that says where speech goes");
  j.equal(await j.eval(() => window.v.listening()), false, "the microphone is off until the person agrees");
  await j.eval(() => window.v.click("Start listening"));
  await j.until(() => window.v.listening(), "the recognizer");
};
const say = (j, text) => j.eval((s) => window.v.say(s), text);
const flyer = (j) => j.eval(async () => {
  const app = window.openfini;
  const { Doc } = await import("/src/core/doc.js");
  app.openDoc(new Doc({ name: "Flyer", width: 800, height: 600 }));
  app.setPref("aiEnabled", true);
  const { vibeStore } = await import("/src/vibe/store.js");
  await vibeStore.load();
  vibeStore.settings.model = "demo";
  const { addTextNode } = await import("/src/core/text-ops.js");
  const { createNode, solid } = await import("/src/core/nodes.js");
  addTextNode(app, { text: "Summer Festival", x: 60, y: 60, defaults: { char: { fontSize: 80 } } });
  app.doc.tx("Logo", () => app.doc.insert(createNode("rect", { name: "Logo", w: 100, h: 60, m: [1, 0, 0, 1, 300, 300], fill: solid("#ff0000") }), app.page.root, 1));
  app.select([]);
});
const node = (name) => {
  let hit = null;
  window.openfini.doc.walkAll((n) => (n.name === name ? (hit = n) : null));
  return hit && { m: hit.m, w: hit.w, h: hit.h, fill: hit.fill, visible: hit.visible };
};

/** What the bar lies over: the main area (the marks of the assistant are clipped to its canvas) and text fields. */
const under = () => {
  const b = document.querySelector(".of-voicebar").getBoundingClientRect();
  const over = (r) => r.width && r.height && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top;
  const list = [...document.querySelectorAll(".of-canvasarea, :is(input, textarea, select, [contenteditable=true]):not(.of-voicebar *)")];
  return { inside: b.top >= 0 && b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, covered: list.filter((el) => el.checkVisibility({ visibilityProperty: true }) && over(el.getBoundingClientRect())).map((el) => el.getAttribute("aria-label") || el.placeholder || el.className) };
};
const resize = async (j, width) => {
  await j.s("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
  await j.until((w) => window.innerWidth === w, `a window ${width} px wide`, 5000, width);
  await j.eval(() => new Promise((r) => setTimeout(r, 400)));
};

export const journeys = [
  {
    name: "voice-room",
    async run(j) {
      const clear = async (what) => j.equal(await j.eval(under), { inside: true, covered: [] }, what);
      await flyer(j);
      await j.eval(scripted);
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(() => document.querySelector(".of-composer textarea, .of-composer [contenteditable]"), "the message box");
      await j.eval(() => void window.openfini.run("voice.talk"));
      await j.until(() => window.v.bar().buttons.includes("Start listening"), "the bar at its largest");
      for (const width of [390, 768, 1024, 1280]) {
        await resize(j, width);
        await clear(`Vibe Studio at ${width} px`);
        await j.shot(`vibe-${width}`);
      }
      // the assistant works at the bottom of the page: the place stays visible, also in a narrower window
      await j.eval(() => window.openfini.setStudio("vector"));
      await j.eval(() => window.v.click("Start listening"));
      await j.eval(() => { const make = window.v.hub.create.bind(window.v.hub); window.v.hub.create = (o) => { const s = make(o); s.setOverrides({ approval: "auto" }); return s; }; });
      await j.eval(() => window.v.model([["add_shape", { type: "rect", x: 500, y: 480, w: 200, h: 100, name: "Sticker" }], "wait"]));
      await say(j, "design a funny little sticker for the corner");
      await j.until(() => window.v.go, "the assistant at work");
      const seen = () => {
        const m = document.querySelector(".of-aimark")?.getBoundingClientRect();
        const c = window.openfini.cv.stage.getBoundingClientRect();
        const [x, y] = m ? [m.left + m.width / 2, m.top + m.height / 2] : [];
        return !!m && x > c.left && x < c.right && y > c.top && y < c.bottom;
      };
      for (const width of [1280, 768, 390]) {
        await resize(j, width);
        await j.until(seen, `the place of the assistant in view at ${width} px`, 3000);
        await clear(`Vector Studio at ${width} px`);
        await j.shot(`place-${width}`);
      }
      await j.eval(() => window.v.go());
      await j.until(() => !window.v.hub.running.length, "the end");
      await j.eval(() => window.v.click("Close voice control"));
      j.equal(await j.eval(() => document.documentElement.style.getPropertyValue("--of-voicebar-h")), "", "the room is given back");
      j.equal(await j.eval(() => Math.round(document.querySelector(".of-layout").getBoundingClientRect().bottom - document.querySelector(".of-status").getBoundingClientRect().bottom)), 0, "the status bar is at the bottom");
    },
  },
  {
    name: "voice-commands",
    async run(j) {
      await flyer(j);
      await start(j);
      await j.shot("listening");
      const before = await j.eval(node, "Logo");
      await say(j, "make the logo bigger");
      const bigger = await j.eval(node, "Logo");
      j.ok(bigger.w > before.w, `the logo grew: ${before.w} to ${bigger.w}`);
      await say(j, "undo that");
      j.equal((await j.eval(node, "Logo")).w, before.w, "undone");
      await say(j, "make the logo blue");
      j.ok((await j.eval(node, "Logo")).fill.color !== "#ff0000", "painted");
      const m = (await j.eval(node, "Summer Festival")).m;
      await say(j, "make the headline bigger");
      j.ok((await j.eval(node, "Summer Festival")).m[0] > m[0], "the headline grew");
      const studio = await j.eval(() => window.openfini.studio);
      let bar = await say(j, "open World Studio");
      j.ok(bar.doing.includes("Labs"), "a studio that is switched off asks first");
      await say(j, "turn World Studio on");
      await j.until(() => window.openfini.studio === "world", "World Studio");
      await say(j, "go back");
      bar = await say(j, "open World Studio");
      j.equal(await j.eval(() => window.openfini.studio), "world", "now at once");
      await say(j, "go back");
      j.equal(await j.eval(() => window.openfini.studio), studio, "back");
      await say(j, "open the help menu");
      await j.until(() => document.querySelector('sl-dropdown[data-menu="Help"]').open, "the menu");
      await say(j, "cancel");
      await j.until(() => !document.querySelector('sl-dropdown[data-menu="Help"]').open, "the closed menu");
      j.equal((await j.eval(() => window.v.asked)).length, 0, "the assistant heard nothing");
    },
  },
  {
    name: "voice-confirm",
    async run(j) {
      await flyer(j);
      await start(j);
      let bar = await say(j, "delete the logo");
      j.equal(bar.state, "ask", "a question");
      j.ok(bar.doing.includes("delete Logo"), bar.doing);
      await j.shot("question");
      bar = await say(j, "yes");
      j.ok(await j.eval(node, "Logo"), "yes deletes nothing");
      j.equal(bar.state, "ask", "still asking");
      await j.eval(() => { const a = document.createElement("audio"); a.id = "film"; for (const [k, v] of [["paused", false], ["ended", false], ["muted", false], ["volume", 1]]) Object.defineProperty(a, k, { value: v }); document.body.append(a); });
      await say(j, "delete the logo");
      j.ok(await j.eval(node, "Logo"), "not while a film plays");
      await j.eval(() => document.getElementById("film").remove());
      await new Promise((r) => setTimeout(r, 3000));
      await say(j, "delete the logo");
      j.equal(await j.eval(node, "Logo"), null, "deleted");
      // a dialog of the app
      await j.eval(() => { window.answer = null; void import("/src/ui/dialogs.js").then((m) => m.confirmDialog({ title: "Delete page", message: "Delete the page “Prices”?", ok: "Delete", danger: true }).then((v) => (window.answer = v))); });
      await j.until(() => document.querySelector("sl-dialog[open]"), "the dialog");
      await new Promise((r) => setTimeout(r, 3000));
      await say(j, "delete");
      j.equal(await j.eval(() => window.answer), null, "the button name alone is not enough");
      await new Promise((r) => setTimeout(r, 3000));
      await say(j, "delete prices");
      await j.until(() => window.answer === true, "the confirmed dialog");
    },
  },
  {
    name: "voice-assistant",
    async run(j) {
      await flyer(j);
      await start(j);
      await j.eval(() => { const make = window.v.hub.create.bind(window.v.hub); window.v.hub.create = (o) => { const s = make(o); s.setOverrides({ approval: "auto" }); return s; }; });
      await j.eval(() => window.v.model([["add_shape", { type: "rect", x: 10, y: 10, w: 40, h: 40, name: "Sticker" }]], "I added a sticker. It is in the corner. It is small."));
      await say(j, "design a funny little sticker for the corner");
      await j.until(() => window.v.bar().doing.startsWith("I added a sticker"), "the answer");
      j.ok((await j.eval(() => window.v.asked[0])).includes("design a funny little sticker"), "the request");
      j.ok((await j.eval(() => window.v.asked[0])).includes("Flyer"), "with its context");
      await j.until(() => window.v.read.join(" ").includes("I added a sticker. It is in the corner."), "the short answer read aloud");
      j.ok(!(await j.eval(() => window.v.read.join(" "))).includes("It is small"), "only two sentences");
      j.ok(await j.eval(node, "Sticker"), "the sticker");
      await j.shot("answer");
      await j.eval(() => window.v.model([], "Here it is."));
      await say(j, "no, I meant a round one");
      await j.until(() => window.v.asked.at(-1).includes("a round one"), "the correction");
      j.equal(await j.eval(node, "Sticker"), null, "the wrong step was taken back");
      // stop: said while it works, before the sentence is over
      await j.until(() => !window.v.hub.running.length, "the end");
      await j.eval(() => window.v.model(["wait"]));
      await say(j, "write a very long story about the sea");
      await j.until(() => window.v.hub.running.length, "the run");
      j.equal(await j.eval(() => getComputedStyle(document.querySelector(".of-aipill")).display), "none", "one status display");
      await j.eval(() => window.openfini.voice.talk());
      await j.until(() => window.v.listening(), "listening");
      await j.eval(() => window.v.partial("stop"));
      j.equal(await j.eval(() => window.v.hub.running[0].abortCtl.signal.aborted), true, "the run was told to stop, before the sentence was over");
      await j.eval(() => window.v.go()); // the scripted model does not notice an abort by itself
      await j.until(() => !window.v.hub.running.length, "the stopped run");
      await j.until(() => window.v.bar().doing === "Stopped.", "the word that it stopped");
      // speaking over the answer
      await j.eval(() => { window.openfini.voice.quiet(); window.v.hold = true; window.v.model([], "This is a rather long answer that goes on."); });
      await say(j, "tell me something about the sea");
      await j.until(async () => (await import("/src/vibe/speech-runtime.js")).isSpeaking(), "the voice");
      j.ok(await j.eval(async () => {
        const R = await import("/src/vibe/speech-runtime.js");
        await window.openfini.voice.keepListening(true);
        return !R.isSpeaking();
      }), "pressing the microphone silences it");
    },
  },
  {
    name: "voice-approval",
    async run(j) {
      await flyer(j);
      await start(j);
      await j.eval(() => { const make = window.v.hub.create.bind(window.v.hub); window.v.hub.create = (o) => { const s = make(o); s.setOverrides({ approval: "careful" }); return s; }; });
      await j.eval(() => window.v.model([["add_shape", { type: "rect", x: 10, y: 10, w: 40, h: 40, name: "Sticker" }]]));
      await say(j, "design a funny little sticker for the corner");
      await j.until(() => window.v.bar().buttons.includes("Allow"), "the approval, outside Vibe Studio");
      await j.eval(() => window.openfini.voice.talk());
      await say(j, "yes");
      await say(j, "allow it");
      j.equal(await j.eval(node, "Sticker"), null, "a yes allows nothing");
      await j.shot("approval");
      await j.eval(() => window.v.click("Allow"));
      await j.until(() => !window.v.hub.running.length, "the end");
      j.ok(await j.eval(node, "Sticker"), "allowed with a click");
      await j.eval(() => window.openfini.setPref("offlineMode", true));
      await j.eval(() => { window.openfini.voice.quiet(); void window.openfini.voice.talk(); });
      await j.until(() => window.v.bar().doing.includes("Offline mode is on"), "offline mode");
      j.equal(await j.eval(() => window.v.listening()), false, "no online service in offline mode");
    },
  },
  {
    name: "voice-bare-yes",
    async run(j) {
      await flyer(j);
      await start(j);
      // "Auto-apply": the question of the assistant is the only one
      await j.eval(() => { const make = window.v.hub.create.bind(window.v.hub); window.v.hub.create = (o) => { const s = make(o); s.setOverrides({ approval: "auto" }); return s; }; });
      await j.eval(() => window.v.model([["ask_user", { question: "Shall I send the invitation now?", options: ["Yes", "No"], kind: "permission" }]], "Sent."));
      await say(j, "write an invitation for the summer party");
      await j.until(() => window.openfini.voice.state.question, "the question");
      await j.eval(() => window.openfini.voice.talk());
      const bar = await say(j, "Okay.");
      j.ok(bar.doing.includes("not enough"), bar.doing);
      await j.eval(() => window.openfini.voice.talk());
      await say(j, "yes");
      j.ok(await j.eval(() => !!window.openfini.voice.state.question && window.v.hub.running.length === 1), "still asking");
      await j.shot("bare-yes");
      await j.eval(() => window.v.click("No"));
      await j.until(() => !window.v.hub.running.length, "answered with a click");
      // the voice chat in the composer
      await j.eval(async () => { window.openfini.voice.quiet(); const { vibeStore } = await import("/src/vibe/store.js"); await vibeStore.saveSettings({ voice: { ...vibeStore.settings.voice, voiceMode: true } }); await window.openfini.run("studio.vibe"); });
      await j.until(() => document.querySelector(".of-composer textarea, .of-vibe textarea")?.offsetParent, "the composer");
      const before = await j.eval(() => window.v.asked.length);
      const speak = (text) => j.eval(async (s) => {
        const b = [...document.querySelectorAll("button")].find((x) => x.offsetParent && x.getAttribute("aria-label") === "Voice chat");
        b.click();
        for (let i = 0; !window.v.listening() && i < 80; i++) await new Promise((r) => setTimeout(r, 25));
        window.v.partial(s);
        window.v.end();
        await new Promise((r) => setTimeout(r, 400));
      }, text);
      await speak("Okay.");
      j.equal(await j.eval(() => window.v.asked.length), before, "a bare yes is not sent");
      j.equal(await j.eval(() => [...document.querySelectorAll("textarea")].find((x) => x.offsetParent).value), "Okay.", "it stays in the field");
      await j.eval(() => { const f = [...document.querySelectorAll("textarea")].find((x) => x.offsetParent); f.value = ""; f.dispatchEvent(new Event("input", { bubbles: true })); });
      await speak("write a poem about the sea");
      await j.until((n) => window.v.asked.length > n, "a sentence is sent", 15000, before);
    },
  },
  {
    name: "voice-ways-out",
    async run(j) {
      await flyer(j);
      await start(j);
      await j.eval(() => window.v.fail("not-allowed"));
      await j.until(() => window.v.bar().doing.includes("blocked") && window.v.bar().buttons.includes("Try again"), "permission refused");
      await j.eval(() => window.openfini.voice.talk());
      await j.until(() => window.v.listening(), "again");
      await j.eval(() => window.v.fail("network"));
      await j.until(() => window.v.bar().doing.includes("not of your microphone"), "the online service refuses");
      await j.eval(() => { delete window.SpeechRecognition; window.SpeechRecognition = window.webkitSpeechRecognition = undefined; void window.openfini.voice.talk(); });
      await j.until(() => window.v.bar().doing.includes("cannot turn speech into text"), "no recognizer");
      j.ok(await j.eval(() => !document.querySelector(".of-voicebar__form").hidden), "the field to type into is open");
      await j.shot("typing");
      await j.eval(() => { const f = document.querySelector(".of-voicebar__form"); f.querySelector("input").value = "open Pixel Studio"; f.requestSubmit(); });
      await j.until(() => window.openfini.studio === "pixel", "the typed command");
      await j.eval(async () => { const { vibeStore } = await import("/src/vibe/store.js"); vibeStore.settings.model = ""; vibeStore.settings.activeProvider = null; void window.openfini.voice.typed("write a poem about the sea"); });
      await j.until(() => window.v.bar().buttons.includes("Set up private AI"), "no assistant connected");
      await j.eval(() => window.v.click("Close voice control"));
      j.equal(await j.eval(() => document.querySelector(".of-voicebar")), null, "closed");
    },
  },
  {
    name: "voice-dictation",
    async run(j) {
      await j.eval(() => { const i = document.createElement("textarea"); i.id = "note"; i.setAttribute("aria-label", "Note"); i.style.cssText = "position:fixed;top:200px;left:300px;z-index:2000"; document.body.append(i); const p = document.createElement("input"); p.id = "secret"; p.type = "password"; document.body.append(p); });
      await j.eval(() => document.getElementById("note").focus());
      await start(j);
      j.equal((await j.eval(() => window.v.bar())).mode, "Dictating into “Note”", "the bar says where the words go");
      await say(j, "delete the logo");
      await say(j, "new line");
      await say(j, "Hello world");
      j.equal(await j.eval(() => document.getElementById("note").value), "delete the logo\nHello world", "written, not done");
      await j.shot("dictation");
      await say(j, "stop dictation");
      j.equal((await j.eval(() => window.v.bar())).mode, "Commands", "back to commands");
      await j.eval(() => { document.getElementById("secret").focus(); window.openfini.voice.field = null; });
      await say(j, "start dictation");
      await say(j, "hunter two");
      j.equal(await j.eval(() => document.getElementById("secret").value), "", "never into a password field");
    },
  },
];

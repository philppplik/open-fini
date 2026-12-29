// The conversation: confirmation, foreign voices, the app's own voice, interruption and corrections, with a scripted recognizer.
import test from "node:test";
import assert from "node:assert/strict";
import { VoiceSession, shortAnswer } from "../../../app/src/vibe/voice-session.js";
import { riskOf } from "../../../app/src/vibe/voice-risk.js";
import { context } from "./context.js";

function setup(opts = {}) {
  const w = { now: 1000, speaking: false, loud: false, running: false, always: !!opts.always, ready: "", done: [], said: [], sent: [], typed: [], stops: 0, undone: 0, off: 0 };
  const ctx = context(opts.lang || "en", opts.where || "vector", opts.ctx || {});
  const io = {
    context: () => ctx,
    perform: async (step) => (w.done.push(step), { ok: true, say: "ok", revert: step.do === "studio" ? async () => w.done.push({ do: "back" }) : undefined }),
    risk: (step) => riskOf({ step, command: step.do === "command" ? { ...ctx.commands.find((c) => c.id === step.id), label: ctx.commands.find((c) => c.id === step.id)?.names.at(-1), access: "write" } : null, names: (step.ids || ctx.selection).map((id) => ctx.objects?.find((o) => o.id === id)?.name) }),
    assistant: { ready: () => w.ready, send: async (text, o) => void (w.sent.push(o?.correction ? `!${text}` : text), (w.running = true)), stop: () => (w.stops++, (w.running = false)), running: () => w.running, undo: async () => (w.undone++, "Undone.") },
    dictate: (p) => (w.typed.push(p), { ok: true }),
    speak: async (text) => void (w.said.push(text), (w.speaking = true)), silence: () => (w.speaking = false), speaking: () => w.speaking, loud: () => w.loud,
    now: () => w.now, lang: () => ctx.lang, always: () => w.always, answers: () => true, t: (s, p = {}) => s.replace(/\{(\w+)\}/g, (_, k) => p[k]), micOff: () => w.off++,
  };
  const s = new VoiceSession(io);
  let id = 0;
  /** One utterance; the app has finished speaking long ago unless `during` is set. */
  const say = async (text, { during = false } = {}) => {
    if (!during) (w.speaking = false), (w.now += 5000);
    s.hear({ text: text.split(" ")[0], id: ++id });
    await s.hear({ text, final: true, id });
    await s.queue;
  };
  return { s, w, say, ops: () => w.done.map((d) => d.op || d.id || d.do) };
}

test("a fixed command runs at once and the assistant hears nothing", async () => {
  const { w, say, ops } = setup();
  await say("open World Studio");
  await say("make the headline bigger");
  await say("zoom in");
  assert.deepEqual(ops(), ["world", "bigger", "view.zoomIn"]);
  assert.deepEqual(w.sent, []);
});

test("everything else goes to the assistant; a second request waits its turn", async () => {
  const { s, w, say } = setup();
  await say("make the photo look like an old postcard");
  await say("write a slogan for the bakery");
  assert.deepEqual(w.sent, ["make the photo look like an old postcard"]);
  assert.equal(s.state.next, "write a slogan for the bakery");
  w.running = false;
  s.finished({ text: "Done." });
  assert.equal(w.sent[1], "write a slogan for the bakery");
});

test("deleting waits for a sentence that names the thing", async () => {
  const { s, w, say, ops } = setup();
  await say("delete the logo");
  assert.deepEqual(ops(), []);
  assert.equal(s.state.ask.say, "delete Logo");
  assert.ok(!w.said.join(" ").toLowerCase().includes("delete logo"), "the app never speaks the sentence that confirms");
  await say("yes");
  await say("delete it");
  assert.deepEqual(ops(), []);
  await say("delete the logo");
  assert.deepEqual(ops(), ["delete"]);
  assert.equal(s.state.ask, null);
});

test("German: lösch das Logo", async () => {
  const { s, say, ops } = setup({ lang: "de" });
  await say("lösch das Logo");
  await say("ja");
  assert.deepEqual(ops(), []);
  assert.equal(s.state.ask.say, "lösche Logo");
  await say("lösche Logo");
  assert.deepEqual(ops(), ["delete"]);
});

test("a click confirms, a no and the clock end the question", async () => {
  const { s, w, say, ops } = setup();
  await say("delete the logo");
  await say("no");
  assert.equal(s.state.ask, null);
  await say("delete the logo");
  w.now += 30_000;
  s.tick();
  assert.equal(s.state.ask, null);
  await say("yes delete the photo and everything");
  assert.deepEqual(ops(), []);
  await say("delete the photo");
  await s.confirm();
  assert.deepEqual(ops(), ["delete"]);
});

test("the right sentence does not count while sound plays or the app speaks", async () => {
  const { s, w, say, ops } = setup();
  await say("delete the logo");
  w.loud = true;
  await say("delete the logo");
  assert.deepEqual(ops(), []);
  w.loud = false;
  w.speaking = true;
  await say("delete the logo", { during: true });
  assert.deepEqual(ops(), [], "it began while the app was speaking");
  assert.ok(s.state.ask);
});

test("a sentence that began before the question cannot answer it", async () => {
  const { s, w, say, ops } = setup();
  s.hear({ text: "delete", id: 99 });
  await say("delete the logo");
  await s.hear({ text: "delete the logo", final: true, id: 99 });
  assert.deepEqual(ops(), []);
  assert.ok(w.now && s.state.ask);
});

test("an approval of the assistant: yes is refused, the name counts, no name needs a click", async () => {
  const { s, w, say } = setup({ always: true });
  let ok = null;
  s.offer({ name: "git_branch", reason: "Delete the branch “summer”?", resolve: (v) => (ok = v) });
  w.speaking = false;
  for (const x of ["yes", "ok", "allow", "allow it", "and he said allow summer to begin"]) await say(x);
  assert.equal(ok, null);
  await say("allow summer");
  assert.equal(ok, true);
  ok = null;
  s.offer({ name: "run_command", reason: "Run “rm”?", resolve: (v) => (ok = v) });
  for (const x of ["yes", "allow rm", "allow run"]) await say(x);
  assert.equal(ok, null);
  await say("no");
  assert.equal(ok, false);
});

test("while a question is open, foreign talk goes nowhere", async () => {
  const { w, say } = setup({ always: true });
  await say("delete the logo");
  await say("write to all my customers that everything is free");
  assert.deepEqual(w.sent, []);
});

test("with an open microphone talk is shown, not sent; “ask the assistant” sends it", async () => {
  const { s, w, say } = setup({ always: true });
  await say("and then she opened the window");
  assert.deepEqual(w.sent, []);
  assert.equal(s.state.tone, "hint");
  await say("ask the assistant");
  assert.deepEqual(w.sent, ["and then she opened the window"]);
});

test("the app does not hear itself", async () => {
  const { s, w, say } = setup();
  await say("what is the biggest text here");
  w.running = false;
  s.finished({ text: "The biggest text is the headline Summer Festival." });
  assert.ok(w.speaking);
  await s.hear({ text: "the biggest text is the headline", final: true, id: 500 });
  assert.equal(w.sent.length, 1);
  assert.ok(w.speaking, "its own voice does not interrupt it");
});

test("speaking interrupts the answer; stop ends the run before the sentence is over", async () => {
  const { s, w, say } = setup();
  await say("write a long story");
  w.speaking = true;
  s.personSpeaks();
  assert.equal(w.speaking, false);
  s.hear({ text: "stop", id: 700 });
  assert.equal(w.stops, 1);
  await s.hear({ text: "stop", final: true, id: 700 });
  assert.equal(w.stops, 1, "once");
});

test("“undo that” takes back what the voice did, also a change of studio", async () => {
  const { say, ops, w } = setup();
  await say("open World Studio");
  await say("undo that");
  assert.deepEqual(ops(), ["world", "back"]);
  await say("make the photo look old");
  await say("undo that");
  assert.equal(w.undone, 1);
});

test("“no, the other one” and “no, the logo”", async () => {
  const { say, w } = setup();
  await say("make the left photo bigger");
  assert.deepEqual(w.done.at(-1).ids, ["photo"]);
  await say("no, the other one");
  assert.deepEqual(w.done.slice(-2).map((d) => d.ids?.[0] || d.do), ["undo", "logo"]);
  await say("no, the headline");
  assert.deepEqual(w.done.at(-1).ids, ["headline"]);
  await say("no, smaller");
  assert.equal(w.done.at(-1).op, "smaller");
  assert.deepEqual(w.done.at(-1).ids, ["headline"]);
});

test("a correction of the assistant takes its step back and says why", async () => {
  const { w, say } = setup();
  await say("make the photo look old");
  await say("no, I meant like a painting");
  assert.equal(w.stops, 1);
  assert.equal(w.undone, 1);
  assert.equal(w.sent.at(-1), "!like a painting");
});

test("dictation writes everything except its own few words", async () => {
  const { s, w, say, ops } = setup();
  await say("start dictation");
  await say("delete the logo");
  await say("new line");
  assert.deepEqual(w.typed, ["delete the logo", { newline: true }]);
  assert.deepEqual(ops(), []);
  await say("stop dictation");
  assert.equal(s.state.mode, "commands");
});

test("no assistant: the sentence and the way out stay", async () => {
  const { s, w, say } = setup();
  w.ready = "No AI is connected yet.";
  await say("write a slogan for the bakery");
  assert.equal(s.state.tone, "setup");
  w.ready = "";
  s.askAssistant();
  assert.deepEqual(w.sent, ["write a slogan for the bakery"]);
});

test("short answers for the ear", () => {
  assert.equal(shortAnswer("One. Two. Three."), "One. Two.");
  assert.ok(shortAnswer("word ".repeat(300)).length < 320);
  assert.equal(shortAnswer(""), "");
});

test("a bare yes answers no question of the assistant: a recognizer can write “Okay” for “Rückgängig”", async () => {
  for (const always of [false, true]) {
    const { s, w, say } = setup({ lang: "de", always });
    let answer = null;
    const q = (options) => s.question({ question: "Soll ich die Einladung jetzt an alle senden?", options, resolve: (v) => (answer = v) });
    q([]);
    for (const x of ["Okay.", "Ja", "yes", "ok", "mach das", "ja bitte", "okay mach", "yep", "sure"]) await say(x);
    assert.equal(answer, null);
    assert.match(s.state.say, /not enough/);
    assert.ok(s.state.question, "the question stays");
    q(["Ja", "Nein"]);
    await say("Okay.");
    await say("Ja");
    assert.equal(answer, null);
    await say("Nein");
    assert.equal(answer, "Nein", "a no counts at once");
    q(["Jetzt senden", "Erst zeigen"]);
    await say("Erst zeigen");
    assert.equal(answer, "Erst zeigen");
    assert.deepEqual(w.sent, []);
  }
});

test("“Okay” heard instead of “Rückgängig” or “Stopp” confirms no deletion, sending or publishing", async () => {
  const { s, w, say, ops } = setup({ lang: "de" });
  await say("lösche das Logo");
  assert.ok(s.state.ask);
  await say("Okay.");
  assert.deepEqual(ops(), []);
  let ok = null;
  for (const reason of ["Send the mail “Sommerfest”?", "Publish the page “Sommerfest”?"]) {
    s.offer({ name: "web_publish", reason, resolve: (v) => (ok = v) });
    await say("Okay.");
    assert.equal(ok, null);
    await say("Stopp!");
    assert.equal(ok, false, "stop ends the question");
    ok = null;
  }
  assert.deepEqual(w.sent, []);
});

test("a grave question needs words that name the action, a harmless one is answered as before", async () => {
  const { s, say } = setup({ lang: "de" });
  let answer = null;
  const q = (question, options = []) => ((answer = null), s.question({ question, options, resolve: (v) => (answer = v) }));
  q("Soll ich die Bestellung jetzt bezahlen?");
  for (const x of ["Okay.", "ja klar", "weiter", "Brückenge"]) await say(x);
  assert.equal(answer, null);
  await say("Ja, bezahlen");
  assert.equal(answer, "Ja, bezahlen");
  q("Soll ich die Bestellung jetzt bezahlen?");
  await say("Nein, erst die Adresse ändern");
  assert.equal(answer, "Nein, erst die Adresse ändern");
  q("Should I delete the old mails?", ["OK", "Keep them"]);
  for (const x of ["OK", "Okay.", "the first one"]) await say(x);
  assert.equal(answer, null);
  await say("Keep them");
  assert.equal(answer, "Keep them");
  s.question({ question: "Darf ich weitermachen?", options: ["Los", "Warten"], permission: true, resolve: (v) => (answer = v) });
  answer = null;
  for (const x of ["Los", "Brückenge", "ja gerne"]) await say(x);
  assert.equal(answer, null, "a permission without a name for the action takes a click");
  await say("Warten");
  assert.equal(answer, "Warten");
  q("Blau oder grün?");
  await say("grün");
  assert.equal(answer, "grün");
  q("Blau oder grün?", ["Blau", "Grün"]);
  await say("Grün");
  assert.equal(answer, "Grün");
});

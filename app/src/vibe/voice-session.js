// One voice conversation with the app (docs/vibe-voice.md ▸ "Hands-free"): takes what a recognizer hears, runs fixed
// commands, asks before risky ones, hands everything else to the assistant and handles interruptions and corrections.
// Pure: no DOM, no microphone and no app; those come in as `io` (vibe/voice-control.js has the real one, tests a script).
//
//   const s = new VoiceSession(io)
//   s.hear({ text, final, id })       from any recognizer; `id` is the same for all versions of one utterance
//   s.personSpeaks()                  sound from the person began: the spoken answer falls silent at once
//   s.stop() / s.confirm() / s.deny() / s.choose(i) / s.setMode("commands" | "dictation") / s.askAssistant()   also for clicks
//   s.offer(request, text) / s.question(q)  an approval or a question of the assistant;  s.finished({ text, stopped })  its answer
//   s.state → { mode, heard, final, say, tone, ask, choices, question, next, busy }      s.on("change")
//
//   io: { context() → ctx of voice-commands.js, perform(step) → { ok, say, tone?, revert?, needsClick? }, risk(step) → risk | null,
//         assistant: { ready() → "" | reason, send(text, { correction }), stop(), running(), busy?() (any chat), undo() → Promise<string> },
//         dictate(text | { newline | paragraph | undo }), speak(text), silence(), speaking() → boolean, loud() → boolean, now(), lang(),
//         always() → boolean, answers() → boolean, t(text, params), micOff() }
//
// Invariants
//   - A confirmation belongs to one question, shown before the person began to speak. It names the thing (voice-risk.js), is
//     never taken from the app's own voice or while sound plays in the app, and runs out after 20 seconds.
//   - While a question is open, talk that is neither an answer nor a command goes nowhere.
//   - With an open microphone only sentences that read like a request reach the assistant; the rest is shown, not sent.
import { Emitter } from "../core/util.js";
import { N_ } from "../i18n/index.js";
import { interpret, normalize, resolveOther } from "./voice-commands.js";
import { answers, approvalAsk, makeAsk, replies } from "./voice-risk.js";
import { isYes } from "./grave.js";
import { LANGUAGES } from "./voice-words.js";

const ASK_MS = 20_000;
const ECHO_MS = 1500; // a recognizer reports what the loudspeaker said a moment late
const RECENT_MS = 60_000; // how long "undo that" and "no, the other one" mean the last thing

export class VoiceSession extends Emitter {
  constructor(io) {
    super();
    this.io = io;
    this.state = { mode: "commands", heard: "", final: false, say: "", tone: "", ask: null, choices: null, question: null, next: "" };
    this.last = null; // the last thing done by voice: { kind: "fixed" | "assistant", step, result, at }
    this.begun = new Map(); // utterance id -> when its first word arrived, and whether the app was speaking or playing then
    this.unsent = "";
    this.spoken = "";
    this.spokeAt = -Infinity;
    this.queue = Promise.resolve();
  }

  #set(patch) {
    Object.assign(this.state, patch);
    this.emit("change", this.state);
  }
  #say(say, tone = "") {
    this.#set({ say, tone });
  }
  /** Reads a short text aloud, if the person wants that. */
  #aloud(text) {
    if (!text || !this.io.answers()) return;
    this.spoken = normalize(text);
    this.io.speak(text)?.catch?.(() => {})?.finally?.(() => (this.spokeAt = this.io.now()));
  }
  #busy() {
    const a = this.io.assistant;
    return a.busy ? a.busy() : a.running();
  }
  /** A sentence from outside, for example that a plan waits; `tone` "plan" offers the way there. */
  note(text, tone = "") {
    this.#say(text, tone);
    this.#aloud(text);
  }
  silence() {
    if (!this.io.speaking()) return;
    this.io.silence();
    this.spokeAt = this.io.now();
  }
  personSpeaks() {
    this.silence();
  }

  // ------------------------------------------------------------------ hearing

  /** Resolves when the sentence has been dealt with. */
  hear({ text, final = false, id = 0 }) {
    const s = String(text || "").trim();
    if (!s) return this.queue;
    const now = this.io.now();
    if (!this.begun.has(id)) {
      const own = this.io.speaking();
      this.begun.set(id, { at: now, tainted: own || this.io.loud(), echo: own || now - this.spokeAt < ECHO_MS });
      if (this.begun.size > 20) this.begun.delete(this.begun.keys().next().value);
    }
    const since = this.begun.get(id);
    if (this.#echo(s, since)) return this.queue;
    this.silence();
    this.#set({ heard: s, final });
    if (!final) {
      // "stop" does not wait for the end of the sentence
      if (!since.stopped && this.state.mode === "commands" && (this.#busy() || this.io.speaking()) && Object.values(LANGUAGES).some((L) => L.stop.test(normalize(s)))) {
        since.stopped = true;
        this.stop();
      }
      return this.queue;
    }
    this.begun.delete(id);
    if (since.stopped && Object.values(LANGUAGES).some((L) => L.stop.test(normalize(s)))) return this.queue;
    this.queue = this.queue.then(() => this.#sentence(s, since)).catch((err) => this.#say(err?.message || String(err), "warn"));
    return this.queue;
  }

  /** The app's own voice coming back through the microphone. */
  #echo(text, since) {
    if (!since.echo || !this.spoken) return false;
    const words = normalize(text).split(" ");
    const own = new Set(this.spoken.split(" "));
    return words.length > 1 && words.filter((w) => own.has(w)).length / words.length >= 0.7;
  }

  async #sentence(text, since) {
    const { io, state } = this;
    if (state.mode === "dictation") return this.#dictation(text);
    if (state.ask && !state.ask.stays && io.now() > state.ask.until) this.#drop(io.t(N_("The question has run out. Nothing was done.")));
    if (state.ask) {
      const done = await this.#answer(text, since);
      if (done) return;
    }
    if (state.question && !since.tainted && this.#reply(text)) return;
    if (state.choices) {
      const i = this.#choice(text);
      if (i >= 0) return this.choose(i);
    }
    const ctx = io.context();
    const fresh = this.#recent();
    const r = interpret(text, { ...ctx, always: io.always(), last: fresh?.step?.ids || ctx.last, canFix: !!fresh });
    if (state.ask) {
      // an open question: other talk is ignored, another command takes its place
      if (r.type !== "run") return this.#say(this.#howTo(state.ask), "ask");
      if (!state.ask.stays) this.#drop("");
      else {
        // the assistant is waiting for its answer: harmless commands run meanwhile, the question stays
        if (r.steps.some((s) => io.risk(s))) return this.#say(this.#howTo(state.ask), "ask");
        await this.#steps(r.steps);
        return state.ask && this.#say(this.#howTo(state.ask), "ask");
      }
    }
    if (state.choices) this.#set({ choices: null });
    switch (r.type) {
      case "run":
        return this.#steps(r.steps);
      case "choose":
        this.#set({ choices: r.options, say: io.t(N_("Which one?")), tone: "ask" });
        return this.#aloud(io.t(N_("Which one?")));
      case "need":
        return this.#say(r.what === "page" ? io.t(N_("There is no page with this number.")) : io.t(N_("Nothing is selected. Select something, or say what it is called.")), "warn");
      case "assistant":
        return this.#request(r);
      default:
        return this.#say(io.t(N_("There is nothing to answer right now.")));
    }
  }

  // ------------------------------------------------------------------ doing

  async #steps(steps) {
    for (let i = 0; i < steps.length; i++) {
      const risk = this.io.risk(steps[i]);
      if (risk) return this.#ask(makeAsk(risk, this.io.lang()), () => this.#do(steps[i]).then((ok) => ok && this.#steps(steps.slice(i + 1))));
      if (!(await this.#do(steps[i]))) return;
    }
  }

  async #do(step) {
    const { io } = this;
    switch (step.do) {
      case "stop":
        this.stop();
        return true;
      case "cancel":
        if (this.state.choices || this.unsent) this.#set({ choices: null, say: io.t(N_("Okay.")), tone: "" });
        else if (io.assistant.running() || io.speaking()) this.stop();
        else this.#result(await io.perform(step));
        this.unsent = "";
        return true;
      case "dictate":
      case "commands":
        this.setMode(step.do === "dictate" ? "dictation" : "commands");
        return true;
      case "micOff":
        io.micOff();
        return true;
      case "ask":
        return this.askAssistant();
      case "fix":
        return this.#fix(step);
      case "undo":
        if (step.that && this.#recent()) return this.#undoLast();
        break;
      default:
    }
    this.#say("", "busy");
    const result = await io.perform(step);
    this.#result(result);
    if (result?.ok && !["undo", "redo", "help"].includes(step.do)) this.last = { kind: "fixed", step, result, at: io.now() };
    else if (result?.ok) this.last = null;
    return !!result?.ok;
  }
  #result(r) {
    this.#say(r?.say || "", r?.ok ? "ok" : r?.tone || "warn");
  }

  #recent() {
    return this.last && this.io.now() - this.last.at < RECENT_MS ? this.last : null;
  }
  async #undoLast() {
    const { io } = this;
    const last = this.last;
    this.last = null;
    if (last.kind === "assistant") {
      if (io.assistant.running()) io.assistant.stop();
      this.#say(await io.assistant.undo(), "ok");
      return true;
    }
    if (last.result.revert) {
      const why = await last.result.revert(); // a sentence when it cannot be taken back
      this.#say(typeof why === "string" ? why : io.t(N_("Undone.")), typeof why === "string" ? "warn" : "ok");
      return true;
    }
    const r = await io.perform({ do: "undo" });
    this.#result(r);
    return !!r?.ok;
  }

  /** "No, the other one", "no, the logo", "I meant smaller". */
  async #fix({ other, text }) {
    const { io } = this;
    const last = this.#recent();
    if (!last) return this.#say(io.t(N_("There is nothing to correct. Say what you want to do.")), "warn"), false;
    const ctx = io.context();
    if (last.kind === "fixed") {
      let steps = null;
      if (other && last.step.others?.length) steps = [{ ...last.step, ids: [last.step.others[0]], others: [...last.step.others.slice(1), ...last.step.ids] }];
      else if (text) {
        // "no, smaller" is another action on the same thing, "no, the logo" the same action on another thing
        const r = interpret(text, { ...ctx, ...(last.step.ids && { last: last.step.ids, selection: last.step.ids }), canFix: false });
        const action = r.type === "run" && r.steps[0].do === "object";
        const swapped = action ? null : resolveOther(text, last.step, ctx);
        steps = swapped ? [swapped] : r.type === "run" ? r.steps : null;
        if (!steps && r.type === "assistant") {
          await this.#undoLast();
          return this.#request({ text, request: true });
        }
      }
      if (!steps) return this.#say(io.t(N_("I do not know which other one. Say its name, for example “no, the logo”.")), "warn"), false;
      await this.#undoLast();
      return this.#steps(steps);
    }
    // the assistant's last step goes, and it hears why
    if (io.assistant.running()) io.assistant.stop();
    await io.assistant.undo();
    return this.#request({ text: other ? io.t(N_("No, not that one. I meant the other one.")) : text, request: true }, true);
  }

  // ------------------------------------------------------------------ asking

  #howTo(ask) {
    return ask.say ? this.io.t(N_("To confirm, say “{phrase}” or click."), { phrase: ask.say }) : this.io.t(N_("Please confirm this one with a click."));
  }
  #ask(ask, run, deny) {
    const a = { ...ask, run, deny, since: this.io.now(), until: this.io.now() + ASK_MS };
    this.#set({ ask: a, say: this.#howTo(a), tone: "ask" });
    // the sentence that confirms is never spoken by the app
    this.#aloud(ask.say ? this.io.t(N_("This needs your confirmation. Say what to do and its name.")) : this.io.t(N_("Please confirm this one with a click.")));
    return false;
  }
  #drop(say) {
    this.#set({ ask: null, say, tone: "" });
  }
  async #answer(text, since) {
    const { io, state } = this;
    const a = answers(text, state.ask, io.lang());
    if (a === "no") return this.deny(), true;
    if (!a) return false;
    if (a === "yes") {
      if (since.tainted || io.loud()) return this.#say(io.t(N_("Sound was playing, so this does not count. Please say it again, or click.")), "ask"), true;
      if (since.at <= state.ask.since) return this.#say(this.#howTo(state.ask), "ask"), true;
      await this.confirm();
      return true;
    }
    this.#say(state.ask.say ? io.t(N_("A “yes” is not enough here. Say “{phrase}” or click."), { phrase: state.ask.say }) : this.#howTo(state.ask), "ask");
    return true;
  }
  /** A click on the button, or the sentence that names the thing. */
  async confirm() {
    const { ask } = this.state;
    if (!ask) return;
    this.#set({ ask: null, say: "", tone: "busy" });
    await ask.run();
  }
  deny() {
    this.state.ask?.deny?.();
    this.#drop(this.io.t(N_("Okay, nothing was done.")));
  }
  /** Runs out by itself (called now and then by the owner). */
  tick() {
    if (this.state.ask && !this.state.ask.stays && this.io.now() > this.state.ask.until) this.#drop(this.io.t(N_("The question has run out. Nothing was done.")));
  }

  /** An approval of the assistant: { name, reason, resolve(ok) }. The same question as in the chat, answered once. */
  offer(req, text = req.reason || "") {
    const ask = makeAsk(approvalAsk(req), this.io.lang());
    this.#ask({ ...ask, text, request: req, stays: true }, async () => req.resolve(true), () => req.resolve(false));
  }
  /** The approval was answered somewhere else (in the chat). */
  settled(req) {
    if (this.state.ask?.request === req) this.#set({ ask: null, say: "", tone: "" });
    if (this.state.question === req) this.#set({ question: null, say: "", tone: "" });
  }

  /** A question of the assistant: { question, options, resolve(text) }. */
  question(q) {
    this.#set({ question: q, say: q.question, tone: "ask" });
    this.#aloud(q.question);
  }
  #reply(text) {
    const q = this.state.question;
    const said = normalize(text);
    const hit = (q.options || []).find((o) => normalize(o) === said) ?? (q.options || [])[this.#ordinal(said)];
    // free words only after a press of the button: with an open microphone anybody could answer
    const answer = hit ?? (this.io.always() || Object.values(LANGUAGES).some((L) => L.stop.test(said) || L.cancel.test(said)) ? null : text);
    if (answer == null && !isYes(text)) return false;
    // agreeing takes a click, or words that say what should happen
    if (answer == null || replies(text, q, hit) == null) return this.#say(this.io.t(N_("“Yes” alone is not enough by voice. Say what should happen, or click an answer.")), "ask"), true;
    this.#set({ question: null, say: "", tone: "busy" });
    q.resolve(answer);
    return true;
  }

  #ordinal(said) {
    for (const L of Object.values(LANGUAGES)) {
      const w = said.replace(L.article, "").trim().split(" ")[0];
      for (const n of [1, 2, 3]) if (L.pick[n].test(w)) return n - 1;
      const i = /^\d$/.test(w) ? Number(w) : L.numbers.indexOf(w);
      if (i > 0 && said.split(" ").length <= 2) return i - 1;
    }
    return -1;
  }
  #choice(text) {
    const said = normalize(text);
    const { choices } = this.state;
    const i = choices.findIndex((c) => normalize(c.label) === said || normalize(c.label).split(" ")[0] === said);
    const n = i >= 0 ? i : this.#ordinal(said);
    return n < choices.length ? n : -1;
  }
  choose(i) {
    const c = this.state.choices?.[i];
    if (!c) return null;
    this.#set({ choices: null });
    return this.#steps([c.step]);
  }

  // ------------------------------------------------------------------ the assistant

  async #request({ text, request }, correction = false) {
    const { io } = this;
    if (io.always() && !request) {
      this.unsent = text;
      return this.#say(io.t(N_("I did not find a command for this. Say “ask the assistant” to send it.")), "hint"), false;
    }
    const why = io.assistant.ready();
    if (why) {
      this.unsent = text;
      return this.#say(why, "setup"), false;
    }
    this.unsent = "";
    if (io.assistant.running() && !correction) {
      this.#set({ next: text, say: io.t(N_("I do this next.")), tone: "" });
      return true;
    }
    this.last = { kind: "assistant", at: io.now() };
    this.#set({ say: "", tone: "busy", next: "" });
    Promise.resolve(io.assistant.send(text, { correction })).catch((err) => this.#say(err?.message || String(err), "warn"));
    return true;
  }
  /** Sends the last sentence that was not sent. */
  askAssistant() {
    const text = this.unsent;
    if (!text) return this.#say(this.io.t(N_("Say what the assistant should do.")), "warn"), false;
    return this.#request({ text, request: true });
  }
  /** The assistant is done: `text` is its answer, already short. */
  finished({ text = "", stopped = false, failed = "" } = {}) {
    if (this.last?.kind === "assistant") this.last.at = this.io.now(); // "undo that" counts from the end
    const { next } = this.state;
    if (failed) this.#say(failed, "warn");
    else if (!stopped) {
      this.#say(text || this.io.t(N_("Done.")), "ok");
      if (!next) this.#aloud(text || this.io.t(N_("Done.")));
    }
    this.#set({ next: "" });
    if (next && !stopped) this.#request({ text: next, request: true });
  }

  /** The spoken answer, the run and every open question end. */
  stop() {
    this.silence();
    const was = this.#busy();
    this.#set({ next: "", choices: null });
    if (this.state.ask) this.deny();
    if (was) this.io.assistant.stop();
    this.#say(this.io.t(N_("Stopped.")), "ok");
  }

  // ------------------------------------------------------------------ dictation

  setMode(mode) {
    if (mode === this.state.mode) return;
    if (this.state.ask) this.deny();
    this.#set({ mode, choices: null, heard: "", say: mode === "dictation" ? this.io.t(N_("Dictation: what you say is written. Say “stop dictation” to go back to commands.")) : this.io.t(N_("Commands: say what to do.")), tone: "" });
  }
  #dictation(text) {
    const said = normalize(text);
    const is = (key) => Object.values(LANGUAGES).some((L) => L[key].test(said));
    if (is("commands") || is("stop")) return this.setMode("commands");
    if (is("micOff")) return this.io.micOff();
    const piece = is("newline") ? { newline: true } : is("paragraph") ? { paragraph: true } : is("undoThat") ? { undo: true } : text;
    const r = this.io.dictate(piece);
    if (r?.say) this.#say(r.say, r.ok ? "" : "warn");
    return null;
  }
}

/** The first sentences of an answer, for the ear: no lists, no code, at most about ten seconds. */
export function shortAnswer(plain, max = 200) {
  const s = String(plain || "").replace(/\s+/g, " ").trim();
  const out = [];
  for (const p of s.match(/[^.!?…]+(?:[.!?…]+|$)/g) || []) {
    if (out.length && (out.length === 2 || out.join(" ").length + p.length > max)) break;
    out.push(p.trim());
  }
  const r = out.join(" ");
  return r.length > max * 1.5 ? `${r.slice(0, max).replace(/\s\S*$/, "")}…` : r;
}

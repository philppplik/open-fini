// Voice control, put together: ears (voice-input.js), conversation (voice-session.js), hands (voice-actions.js), the
// assistant (vibe/hub.js) and the bar the person sees (ui/voice-bar.js). Loaded by the first press of the microphone.
//
//   const voice = await openVoice(app, { talk, dictate })     also app.voice; one per window
//   voice.talk() / keepListening(on) / close() / speaks(chatId)
//
// Rights: spoken requests run through the same session, tools and approval settings as typed ones. Voice adds questions
// (voice-risk.js), it never answers one by itself. docs/security.md ▸ "Voice control".
import { Emitter } from "../core/util.js";
import { t, locale } from "../i18n/index.js";
import { vibeStore } from "./store.js";
import { getVibeHub } from "./hub.js";
import { normalizeVoice, speakableText } from "./speech.js";
import * as R from "./speech-runtime.js";
import { interpret } from "./voice-commands.js";
import { VoiceSession, shortAnswer } from "./voice-session.js";
import { createVoiceInput, watchOnset, PROBLEMS } from "./voice-input.js";
import { accessOf, buildContext, labelNames, perform, riskInput, topDialog } from "./voice-actions.js";
import { dialogAsk, riskOf } from "./voice-risk.js";
import { doing } from "../ui/vibe/now-text.js";
import { messageMarkdown } from "./chat-ops.js";

const TAGS = { en: "en-US", de: "de-DE" };
const CONTEXT = "\n\n[Vibe context]\n";
/** Fields the voice may write into. Passwords, numbers and dates never. */
const WRITABLE = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

const deepActive = () => {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
};
const writable = (el) => (el?.matches?.(WRITABLE) && !el.closest(".of-voicebar") ? el : null);

/** The first sentence of the selection, page and zoom for the assistant; the rest is in its system prompt. */
function spokenContext(app, correction) {
  const lines = [];
  if (correction) lines.push("This corrects your previous step. It has been taken back; do it again the way the person says now.");
  const sel = app.selection || [];
  if (sel.length) lines.push(`Selected: ${sel.slice(0, 20).map((n) => `${n.id} “${n.name || n.type}”`).join(", ")}${sel.length > 20 ? ` and ${sel.length - 20} more` : ""}.`);
  if (app.doc) lines.push(`In front: “${app.doc.name}” in the ${app.studio} studio${app.page && !app.doc.office ? `, page “${app.page.name}”, zoom ${Math.round((app.view?.zoom || 1) * 100)} %` : ""}.`);
  lines.push("This request was spoken: small mistakes of the speech recognition are possible. Work with the tools, then answer in one or two short sentences without lists or code, because the answer is read aloud.");
  return lines.join("\n");
}

class Voice extends Emitter {
  constructor(app, { names, access }) {
    super();
    this.app = app;
    this.hub = getVibeHub(app);
    this.names = names;
    this.access = access;
    this.always = false;
    this.problem = "";
    this.place = "browser";
    this.field = null; // the text field that dictation writes into
    this.chat = null; // the chat of the spoken requests
    this.stopped = false;
    this.offChat = [];
    this.input = createVoiceInput({
      settings: () => this.settings,
      lang: () => TAGS[this.lang] || this.lang,
      // a whole command does not wait for the end of a pause; dictation and requests in words do
      complete: (text) => this.session.state.mode !== "dictation" && interpret(text, buildContext(app, this.lang, this.names)).type === "run",
      onHear: (u) => {
        this.problem = "";
        this.session.hear(u).then(() => this.#after(u));
      },
      onState: () => this.emit("change"),
      onProblem: (code) => {
        this.#fail(code);
      },
    });
    this.session = new VoiceSession({
      context: () => buildContext(app, this.lang, this.names),
      perform: (step) => perform(app, step),
      risk: (step) => this.#risk(step),
      assistant: { ready: () => this.ready(), send: (text, o) => this.#send(text, o), stop: () => this.#stop(), running: () => !!this.chat?.running, busy: () => this.hub.running.length > 0, undo: () => this.#undo() },
      dictate: (piece) => this.#type(piece),
      speak: (text) => this.#speak(text),
      silence: () => R.stopSpeaking(),
      speaking: () => R.isSpeaking(),
      loud: () => this.#loud(),
      now: () => performance.now(),
      lang: () => this.lang,
      always: () => this.always,
      answers: () => this.settings.answers && !document.hidden,
      micOff: () => this.quiet(),
      t,
    });
    this.session.on("change", () => this.emit("change"));
    this.timer = setInterval(() => this.#tick(), 500);
    this.offs = [app.on("studio", () => this.emit("change")), app.on("doc", () => this.emit("change")), this.hub.on("activity", () => this.#tick()), this.hub.on("sessions", () => this.#tick())];
    // dictation follows the person: a text field they click or tab into, never one that takes the focus by itself
    let byHand = 0;
    const hand = (e) => (e.type !== "keydown" || e.key === "Tab") && (byHand = performance.now());
    const focus = () => performance.now() - byHand < 400 && this.#focus(writable(deepActive()));
    for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, hand, true);
    const later = () => setTimeout(focus, 0);
    window.addEventListener("focusin", later);
    const esc = (e) => {
      if (e.key !== "Escape" || e.isComposing) return;
      if (R.isSpeaking() || this.hub.running.length) this.session.stop();
      else if (this.session.state.ask) this.session.deny();
    };
    window.addEventListener("keydown", esc, true);
    this.offs.push(() => {
      for (const type of ["pointerdown", "keydown"]) window.removeEventListener(type, hand, true);
      window.removeEventListener("focusin", later);
      window.removeEventListener("keydown", esc, true);
    });
  }

  get settings() {
    return normalizeVoice(vibeStore.settings.voice);
  }
  get lang() {
    return (this.settings.lang || locale() || "en").split("-")[0];
  }
  get state() {
    return this.session.state;
  }
  get now() {
    const { hub, app } = this;
    const s = this.chat?.running ? this.chat : hub.running.at(-1);
    if (!s) return null;
    // in Vibe Studio the line above the message field says it already
    return app.studio === "vibe" && s === hub.active ? { text: "" } : hub.live?.now(s) || { text: "" };
  }

  // ------------------------------------------------------------------ microphone

  /** One utterance. Pressed again while listening: done speaking. */
  async talk() {
    R.stopSpeaking();
    if (this.input.listening) {
      this.always = false;
      this.input.finish();
      return void this.emit("change");
    }
    this.problem = "";
    this.place = await this.input.where();
    if (this.place === "browser" && this.app.network?.offline) {
      return this.#fail("offlineMode");
    }
    if (!this.settings.told && (this.place === "browser" || this.place === "device")) return this.emit("tell"); // once: where speech is processed
    await this.input.start({ once: !this.always });
  }
  async keepListening(on) {
    this.always = on;
    this.input.stop();
    this.emit("change");
    if (on) await this.talk();
  }
  /** Says what is wrong and, where it helps, offers speech recognition on this device at once. */
  async #fail(code) {
    this.problem = code;
    this.offer = null;
    this.emit("change");
    const s = ["refused", "offline", "offlineMode", "setup"].includes(code) && (await R.deviceSpeech());
    if (!s || s.installed || this.problem !== code) return;
    this.offer = s;
    this.emit("change");
  }
  quiet() {
    this.always = false;
    this.input.stop();
    this.emit("change");
  }
  /** After a spoken command that ended in a question the microphone listens once more, visibly. */
  #after({ final }) {
    const { ask, choices } = this.state;
    if (!final || this.always || this.input.listening || !(choices || (ask && !ask.stays))) return;
    const wait = () => (R.isSpeaking() ? setTimeout(wait, 150) : setTimeout(() => (this.state.ask || this.state.choices) && !this.input.listening && this.input.start({ once: true }), 300));
    setTimeout(wait, 100);
  }
  #speak(text) {
    const p = R.speak(text, this.settings, TAGS[this.lang] || this.lang).catch((err) => this.#mute(err));
    if (!this.always || !this.input.listening) return p;
    const off = watchOnset(() => this.session.personSpeaks());
    return p.finally(off);
  }
  /** No voice: the bar shows the text, and the reason is said once. */
  #mute(err) {
    if (this.muted === err.message) return;
    this.muted = err.message;
    this.app.toast(t(err.message), "warning", 6000);
  }
  /** Sound from the app itself: a film, a clip on the timeline, a video on a page. */
  #loud() {
    if (this.app.sceneUI?.playing) return true;
    return [...document.querySelectorAll("video, audio")].some((m) => !m.paused && !m.ended && !m.muted && m.volume > 0);
  }

  // ------------------------------------------------------------------ risk

  #risk(step) {
    if (step.do === "studio") {
      const risk = riskOf(riskInput(this.app, step, this.access));
      return risk && { ...risk, text: t("{studio} is a preview in Labs and switched off.", { studio: risk.object }) };
    }
    if (step.do !== "dialog") return riskOf(riskInput(this.app, step, this.access));
    const dlg = topDialog();
    const b = dlg?.buttons.find((x) => x.label === step.button);
    return !b || b.harmless ? null : dialogAsk({ title: dlg.title, message: dlg.message, ok: b.label });
  }

  // ------------------------------------------------------------------ assistant

  /** "" when a request can be sent, else why not (the bar offers the way out). */
  ready() {
    const { app } = this;
    const s = vibeStore.settings;
    if (!app.prefs.aiEnabled) return t("The assistant is switched off. Fixed commands still work.");
    if (vibeStore.locked) return t("Your keys are locked. Unlock them in the settings, then ask again.");
    if (!s.activeProvider && s.model !== "demo" && !s.activeRoute) return t("For this I need an assistant, and none is connected yet. Fixed commands still work.");
    if (app.network?.offline && s.activeProvider && vibeStore.provider(s.activeProvider)?.preset !== "openfini-local") return t("You are offline, so the assistant cannot be reached. Fixed commands still work.");
    return "";
  }

  /** The open chat in Vibe Studio; elsewhere one chat for each document, so that no request reaches the wrong one. */
  #session() {
    const { app, hub } = this;
    const fits = (s) => s && hub.get(s.id) === s && !s.running && !s.starting;
    if (app.studio === "vibe" && fits(hub.active)) return hub.active;
    if (fits(this.chat) && (!this.chat.pinnedDoc || this.chat.pinnedDoc === app.doc)) return this.chat;
    return hub.create();
  }

  async #send(text, { correction } = {}) {
    await vibeStore.load();
    const s = this.#session();
    if (s !== this.chat) this.#bind(s);
    this.stopped = false;
    s.chat.source ||= "voice";
    let res = null;
    let failed = "";
    const offs = [s.on("done", (r) => (res = r)), s.on("error", (e) => (failed = e?.message || String(e)))];
    const count = s.chat.messages.length;
    try {
      await s.send(`${text}${CONTEXT}${spokenContext(this.app, correction)}`);
    } catch (err) {
      failed = err?.message || String(err);
    } finally {
      for (const off of offs) off();
    }
    if (res?.stopReason === "error") failed ||= res.error || t("The request failed.");
    const last = s.chat.messages.slice(count).findLast((m) => m.role === "assistant" && messageMarkdown(m).trim());
    const stopped = this.stopped || res?.stopReason === "aborted";
    this.session.finished({ text: last && !stopped ? shortAnswer(speakableText(messageMarkdown(last))) : "", stopped, failed: stopped ? "" : failed });
  }
  #bind(s) {
    for (const off of this.offChat) off();
    this.chat = s;
    this.offChat = [
      s.on("approval", (req) => {
        const { doc, page } = this.app;
        const plain = !req.reason || req.reason.includes(req.name); // a reason with a tool name in it says nothing to a person
        this.session.offer(req, plain ? `${doing(req, doc, doc?.office ? null : page)}. ${t("Allow this?")}` : req.reason);
      }),
      s.on("ask", (q) => this.session.question(q)),
      s.on("propose", () => this.session.note(t("The assistant has made a plan and waits for you in Vibe Studio."), "plan")),
    ];
  }
  #stop() {
    this.stopped = true;
    this.hub.stopAll();
  }
  /** Takes back the last step of the assistant. */
  async #undo() {
    const s = this.chat;
    for (let i = 0; s?.running && i < 60; i++) await new Promise((r) => setTimeout(r, 50)); // stopping takes a moment
    const run = s?.runs.at(-1);
    const step = run && s.stepsOf(run.run).findLast((x) => this.hub.steps.state(x) === "done");
    if (!step) return t("The assistant changed nothing that could be taken back.");
    const r = await s.undoStep(step);
    return r.undone ? t("Took back the last step of the assistant.") : t("This step cannot be taken back alone, because something later builds on it. Vibe Studio shows all steps.");
  }

  /** Answers given with a click somewhere else end the question here too. */
  #tick() {
    this.session.tick();
    const { ask, question } = this.state;
    if (ask?.request && !this.chat?.pendingApprovals.includes(ask.request)) this.session.settled(ask.request);
    if (question && !this.chat?.pendingAsks.includes(question)) this.session.settled(question);
    if (this.hub.running.length) this.emit("change");
    if (this.field && !this.field.isConnected) this.#focus(null);
  }

  // ------------------------------------------------------------------ dictation

  #focus(el) {
    if (deepActive()?.closest?.(".of-voicebar")) return;
    // the message field of the chat stays a place to talk to the assistant
    const field = el && !el.closest(".of-composer") ? el : null;
    if (field === this.field) return;
    this.field = field;
    this.session.setMode(field ? "dictation" : "commands");
    this.emit("change");
  }
  get fieldName() {
    const f = this.field;
    if (!f?.isConnected) return "";
    const host = f.getRootNode()?.host;
    return (f.getAttribute("aria-label") || f.labels?.[0]?.textContent || f.placeholder || host?.label || host?.getAttribute?.("aria-label") || t("Text")).trim().slice(0, 40);
  }
  #type(piece) {
    const el = this.field?.isConnected ? this.field : writable(deepActive());
    if (!el) return { ok: false, say: t("Click into a text field first. What you say is written there.") };
    this.field = el;
    if (deepActive() !== el) el.focus();
    if (piece.undo) document.execCommand("undo");
    else if (piece.newline || piece.paragraph) {
      if (el.matches("input")) return { ok: false, say: t("This field has only one line.") };
      for (let i = piece.paragraph ? 2 : 1; i > 0; i--) document.execCommand("insertText", false, "\n");
    } else {
      const before = "value" in el ? el.value.slice(0, el.selectionStart ?? undefined) : getSelection()?.focusNode?.textContent?.slice(0, getSelection().focusOffset) || "";
      document.execCommand("insertText", false, (before && !/\s$/.test(before) ? " " : "") + piece);
    }
    return { ok: true, say: "" };
  }

  // ------------------------------------------------------------------

  /** A typed sentence takes the same way as a spoken one. */
  typed(text) {
    this.problem = "";
    return this.session.hear({ text, final: true, id: `typed-${performance.now()}` });
  }
  /** True while the bar reads the answers of this chat: the chat then stays silent. */
  speaks(chatId) {
    return !this.closed && this.chat?.id === chatId;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.always = false;
    this.input.stop();
    R.stopSpeaking();
    clearInterval(this.timer);
    for (const off of [...this.offs, ...this.offChat]) off();
    this.app.voice = null;
    this.emit("close");
    this.app.emit("voice", null);
  }
}

export { PROBLEMS };

/** Opens the bar (or uses the open one). `talk`: listen at once, `dictate`: write into the focused text field. */
export async function openVoice(app, { talk = true, dictate = false } = {}) {
  if (!app.voice) {
    const field = writable(deepActive());
    await vibeStore.load();
    const lang = (normalizeVoice(vibeStore.settings.voice).lang || locale() || "en").split("-")[0];
    const [{ createVoiceBar }, names, access] = await Promise.all([import("../ui/voice-bar.js"), labelNames(lang), accessOf()]);
    if (!app.voice) {
      app.voice = new Voice(app, { names, access });
      if (field && !field.closest(".of-composer")) (app.voice.field = field), app.voice.session.setMode("dictation");
      createVoiceBar(app, app.voice);
      app.emit("voice", app.voice);
    }
  }
  const { voice } = app;
  if (dictate) voice.session.setMode("dictation");
  if (talk) await voice.talk();
  return voice;
}

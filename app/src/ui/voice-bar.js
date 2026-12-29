// The voice bar (docs/vibe-voice.md ▸ "Hands-free"): one calm line at the bottom of every studio with what was heard, what is
// being done and Stop. It also carries the questions (confirmations, choices, questions of the assistant), the switch
// between commands and dictation, and a field to type into, so that nobody is stuck without a microphone.
// While it is open the AI pill hides (styles/vibe-engine.css): there is one status display, not two.
// The bar covers nothing: the studio above it gets smaller by its height, so the field a person writes in and the place
// where the assistant works stay visible.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { iconEl } from "./toolbox.js";
import { vibeStore } from "../vibe/store.js";
import { gb } from "../ai/local.js";
import { PROBLEMS } from "../vibe/voice-control.js";
import { announcer } from "./announce.js";
import { followSwitch } from "./vibe/live-view.js";

const SHORT = { device: () => t("Speech: on this device"), browser: () => t("Speech: online service of the browser") };
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const WHERE = {
  device: () => t("Speech becomes text on this device."),
  browser: () => t("Your browser turns speech into text, usually with an online service of its maker."),
};

export function createVoiceBar(app, voice) {
  const { session } = voice;
  const btn = (label, onclick, { icon, cls = "", title } = {}) => h(`button.of-btn.of-btn--sm${cls}`, { type: "button", title: title || undefined, onclick }, icon ? iconEl(icon) : null, label);
  const round = (icon, onclick, cls) => h(`button.of-voicebar__btn${cls || ""}`, { type: "button", onclick }, iconEl(icon));
  const name = (el, label) => {
    if (el.title === label) return;
    el.title = label;
    el.setAttribute("aria-label", label);
  };

  const mic = round("mic", () => voice.talk(), ".of-voicebar__mic");
  const heard = h("span.of-voicebar__heard");
  const doing = h("span.of-voicebar__doing");
  const spoken = h("span.of-sr-only", { role: "status" });
  const say = announcer((s) => (spoken.textContent = s));
  const follow = voice.hub.live ? followSwitch(voice.hub.live) : null;
  const stop = h("button.of-btn.of-btn--sm.of-voicebar__stop", { type: "button", onclick: () => session.stop() }, iconEl("stop-fill"), t("Stop"));
  const close = round("x-lg", () => voice.close());
  const acts = h("div.of-voicebar__acts");
  const mode = h("button.of-voicebar__mode", { type: "button", role: "switch", onclick: () => session.setMode(session.state.mode === "dictation" ? "commands" : "dictation") });
  const keep = h("label.of-voicebar__keep", h("input", { type: "checkbox", onchange: (e) => voice.keepListening(e.target.checked) }), t("Keep listening"));
  const where = h("small.of-voicebar__where");
  const input = h("input.of-voicebar__input", { type: "text", spellcheck: false, autocomplete: "off", "aria-label": t("Type what to do"), placeholder: t("Type what to do, for example “open World Studio”") });
  const form = h("form.of-voicebar__form", { hidden: true, onsubmit: (e) => {
    e.preventDefault();
    const text = input.value.trim();
    input.value = "";
    if (text) voice.typed(text);
  } }, input, h("button.of-btn.of-btn--sm", { type: "submit" }, t("Do it")));
  const type = btn(t("Type text"), () => showForm(form.hidden), { icon: "keyboard" });
  const settings = round("gear", () => openSettings("voice"), ".is-small");
  name(settings, t("Voice settings"));
  name(close, t("Close voice control"));
  const el = h("section.of-voicebar", { role: "region", "aria-label": t("Voice control") },
    h("div.of-voicebar__main", mic, h("div.of-voicebar__text", heard, doing), follow, stop, close),
    acts, form, h("div.of-voicebar__foot", mode, keep, type, where, settings), spoken);
  // the bar never takes the focus from the text field the person writes in
  el.addEventListener("mousedown", (e) => !e.target.closest("input") && e.preventDefault());
  document.body.append(el);

  // room for the bar: more at once, less only after a moment, so that the studio does not jump with every sentence
  const root = document.documentElement.style;
  let room = 0;
  let less = 0;
  const setRoom = (px) => root.setProperty("--of-voicebar-h", `${(room = px)}px`);
  const size = new ResizeObserver(() => {
    clearTimeout(less);
    const need = Math.ceil(el.offsetHeight) + 12; // and a gap above and below
    if (need >= room) setRoom(need);
    else less = setTimeout(setRoom, 1500, need);
  });
  size.observe(el);

  function showForm(on) {
    form.hidden = !on;
    type.setAttribute("aria-expanded", String(on));
    if (on) input.focus();
  }
  const openSettings = (tab) => app.run("settings.open", { section: "ai", tab });

  // ---- questions and ways out; rebuilt only when they change, so that a button is not replaced under the pointer
  let telling = false;
  let shown = "";
  function paintActs() {
    const { ask, choices, question, tone } = session.state;
    const { problem } = voice;
    const key = JSON.stringify([telling, problem, voice.offer?.need, ask && [ask.say, ask.since], choices?.map((c) => c.label), question?.question, ask || choices || question ? "" : tone, app.prefs.aiEnabled]);
    if (key === shown) return;
    shown = key;
    const kids = [];
    if (telling) {
      kids.push(btn(t("Start listening"), async () => {
        telling = false;
        await vibeStore.saveSettings({ voice: { ...voice.settings, told: true } });
        voice.talk();
      }, { icon: "mic", cls: ".of-btn--primary" }), btn(t("Type instead"), () => ((telling = false), showForm(true), paint())));
    } else if (ask) {
      kids.push(btn(ask.request ? t("Allow") : upper(ask.say) || ask.label || ask.ok || t("Confirm"), () => session.confirm(), { cls: ask.verb === "delete" ? ".of-btn--danger" : ".of-btn--primary" }), btn(ask.request ? t("Do not allow") : t("Cancel"), () => session.deny()));
    } else if (question) for (const o of question.options || []) kids.push(btn(o, () => (question.resolve(o), session.settled(question))));
    else if (choices) choices.forEach((c, i) => kids.push(btn(`${i + 1}. ${c.label}`, () => session.choose(i))));
    else if (problem) {
      if (voice.offer) kids.push(btn(t("Set up speech on this device ({size} GB)", { size: gb(voice.offer.need) }), () => openSettings("voice"), { cls: ".of-btn--primary", icon: "shield-check" }));
      if (problem === "off") kids.push(btn(t("Turn on"), () => vibeStore.saveSettings({ voice: { ...voice.settings, stt: "auto" } }).then(() => voice.talk()), { cls: ".of-btn--primary" }));
      else if (problem === "offlineMode") kids.push(btn(t("Privacy settings"), () => app.run("settings.open", { section: "security" })));
      else if (!["none", "setup"].includes(problem)) kids.push(btn(t("Try again"), () => voice.talk(), { icon: "mic" }));
      if (form.hidden && !["none", "nomic", "offlineMode", "setup"].includes(problem)) kids.push(btn(t("Type instead"), () => showForm(true), { icon: "keyboard" }));
      if (problem === "none") kids.push(btn(t("Voice settings"), () => openSettings("voice")));
    } else if (tone === "hint") kids.push(btn(t("Ask the assistant"), () => session.askAssistant(), { icon: "stars" }));
    else if (tone === "setup" && !app.prefs.aiEnabled) {
      kids.push(btn(t("Turn on the assistant"), () => (app.setPref("aiEnabled", true), session.askAssistant()), { icon: "stars", cls: ".of-btn--primary" }));
    } else if (tone === "setup") {
      kids.push(btn(t("Set up private AI"), () => import("./vibe/settings-ai.js").then((m) => m.openLocalModels(app)), { icon: "stars", cls: ".of-btn--primary" }), btn(t("Connect a service"), () => openSettings("models")), btn(t("Try again"), () => session.askAssistant()));
    } else if (tone === "plan") kids.push(btn(t("Open in Vibe Studio"), () => app.setStudio("vibe").then?.(() => voice.hub.activate(voice.chat.id)) || voice.hub.activate(voice.chat.id)));
    acts.replaceChildren(...kids);
    acts.hidden = !kids.length;
    // a problem without a microphone: the field is there at once
    if (["none", "nomic", "offlineMode", "setup"].includes(problem) && form.hidden) showForm(true);
  }

  let timer = 0;
  function paint() {
    timer = 0;
    const s = session.state;
    const listening = voice.input.listening;
    const dictating = s.mode === "dictation";
    const now = voice.now;
    el.dataset.state = s.ask || s.question ? "ask" : listening ? "listening" : now ? "doing" : "idle";
    name(mic, listening ? t("Stop listening") : t("Speak"));
    mic.setAttribute("aria-pressed", String(listening));
    heard.textContent = s.heard ? (dictating ? s.heard : `“${s.heard}”`) : "";
    heard.classList.toggle("is-open", !s.final);
    const line = telling ? t("{where} OpenFini keeps no sound recordings.", { where: (WHERE[voice.place] || WHERE.browser)() })
      : voice.problem ? t(PROBLEMS[voice.problem])
        : s.ask || s.question ? [s.ask?.text, s.say].filter(Boolean).join(" ")
          : now?.text || s.say || (listening ? (dictating ? t("Listening. What you say is written.") : t("Listening. Say what to do.")) : s.tone === "busy" ? "" : t("Press the microphone and say what to do."));
    if (doing.textContent !== line) doing.textContent = line;
    doing.classList.toggle("of-shimmer", !!now && !s.ask);
    doing.classList.toggle("is-warn", s.tone === "warn" || !!voice.problem);
    if (follow) follow.classList.toggle("hidden", !now);
    stop.classList.toggle("hidden", !now);
    const target = voice.fieldName;
    mode.textContent = dictating ? (target ? t("Dictating into “{field}”", { field: target }) : t("Dictation")) : t("Commands");
    mode.setAttribute("aria-checked", String(dictating));
    mode.setAttribute("aria-label", t("Dictation: write what I say"));
    mode.title = dictating ? t("What you say is written. Click for commands.") : t("What you say is done. Click to dictate text.");
    keep.firstChild.checked = voice.always;
    where.textContent = SHORT[voice.place]?.() || "";
    where.title = WHERE[voice.place]?.() || "";
    paintActs();
    if (s.next && now) heard.textContent = t("Next: “{text}”", { text: s.next });
    say(line, el.dataset.state === "ask");
  }
  // a timer, not requestAnimationFrame: it must also update while the window is in the background
  const schedule = () => (timer ||= setTimeout(paint, 40));
  voice.on("change", schedule);
  voice.on("tell", () => ((telling = true), schedule()));
  voice.on("close", () => {
    clearTimeout(timer);
    clearTimeout(less);
    size.disconnect();
    root.removeProperty("--of-voicebar-h");
    el.remove();
  });
  paint();
  return { el };
}

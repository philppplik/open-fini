// Settings ▸ Artificial intelligence ▸ Voice: spoken replies (on-device voices, expressive reading), speech recognition on
// this device (one download, ../../vibe/local-speech.js), and which recognizer is used. Logic: ../../vibe/speech.js (pure) and
// ../../vibe/speech-runtime.js. docs/vibe-voice.md.
import { h, empty, formatBytes } from "../../core/util.js";
import { t, tm, N_ } from "../../i18n/index.js";
import { activity } from "../../core/activity.js";
import { vibeStore } from "../../vibe/store.js";
import { confirmDialog } from "../dialogs.js";
import { iconEl } from "../toolbox.js";
import { openLink } from "../links.js";
import { platform } from "../../platform/index.js";
import { invokeNet, onNetProgress } from "../../platform/native-net.js";
import { gb } from "../../ai/local.js";
import { DEFAULT_VOICE, normalizeVoice } from "../../vibe/speech.js";

const STT = [
  ["auto", N_("Automatic: on this device when it is set up")],
  ["local", N_("Only on this device")],
  ["online", N_("Always the recognizer of the system")],
  ["off", N_("Off")],
];

let job = null; // the running download, kept across redraws: { id, done, total, what, paint }

export function createVoicePanel(vs) {
  const { app } = vs;
  const el = h("div.of-vweb");
  const get = () => normalizeVoice(vibeStore.settings.voice);
  const save = (patch) => vibeStore.saveSettings({ voice: { ...get(), ...patch } });
  const field = (label, control, hint) => h("label.of-vfield", h("span", label), control, hint ? h("small", hint) : null);

  let gen = 0;
  async function render() {
    const my = ++gen;
    const R = await import("../../vibe/speech-runtime.js");
    const v = get();
    const all = await R.voices();
    const speech = await R.deviceSpeech({ fresh: !job });
    const old = await R.oldModels();
    const who = await R.speechInput(v.stt);
    if (my !== gen) return; // a newer render started meanwhile
    empty(el);

    // ---- spoken replies
    const tts = h("sl-switch", { size: "small", disabled: !R.ttsAvailable() }, t("Read Vibe's replies aloud"));
    tts.checked = v.tts;
    tts.addEventListener("sl-change", () => save({ tts: tts.checked }).then(render));
    const pool = all.filter((x) => !v.localVoicesOnly || x.localService);
    const voiceSel = h("select.of-vfield__in", { "aria-label": t("Voice") }, h("option", { value: "" }, t("Automatic (language of the interface)")), ...pool.map((x) => h("option", { value: x.voiceURI, selected: x.voiceURI === v.voice }, `${x.name} (${x.lang})${x.localService ? "" : ` · ${t("online")}`}`)));
    voiceSel.addEventListener("change", () => save({ voice: voiceSel.value }));
    const local = h("sl-switch", { size: "small" }, t("Only voices that run on this device"));
    local.checked = v.localVoicesOnly;
    local.addEventListener("sl-change", () => save({ localVoicesOnly: local.checked }).then(render));
    const expr = h("sl-switch", { size: "small" }, t("Expressive reading"));
    expr.checked = v.expressive;
    expr.addEventListener("sl-change", () => save({ expressive: expr.checked }));
    const slider = (key, min, max, label) => {
      const r = h("input", { type: "range", min, max, step: "0.05", value: String(v[key]), "aria-label": label });
      r.addEventListener("change", () => save({ [key]: Number(r.value) }));
      return field(label, r);
    };
    const test = h("button.of-btn", { type: "button" }, iconEl("volume-up"), t("Test voice"));
    test.addEventListener("click", () => R.speak(t("This is how Vibe sounds. Pick a voice and speed that suit you."), get(), app.i18n?.locale?.() || "en").catch((e) => app.toast(e.message, "warning", 4000)));
    el.append(h("div.of-vcard", h("strong", t("Spoken replies")),
      h("p.of-hint", t("Vibe reads its answers sentence by sentence with the speech engine of your system. On-device voices keep the text on this device; online voices (offered by some browsers) send it to the browser vendor.")),
      R.ttsAvailable() ? tts : h("p.of-hint", t("Speech output is not available here.")),
      field(t("Voice"), voiceSel, pool.length ? null : t("No voice found. Install voices in your operating system's speech settings.")),
      local, expr, h("small.of-hint", t("Questions rise, exclamations sound brighter, pauses follow sentences and paragraphs; code is skipped.")),
      slider("rate", "0.5", "2", t("Speed")), slider("pitch", "0.5", "1.5", t("Pitch")), h("div.of-vmem__row", test, h("button.of-btn", { type: "button", onclick: () => R.stopSpeaking() }, iconEl("stop-fill"), t("Stop")))));

    // ---- the voice bar (vibe/voice-control.js): fixed commands and the assistant, in every studio
    const langSel = h("select.of-vfield__in", { "aria-label": t("Language you speak") }, ...[["", t("Automatic (language of the interface)")], ["en", "English"], ["de", "Deutsch"]].map(([k, l]) => h("option", { value: k, selected: k === v.lang }, l)));
    langSel.addEventListener("change", () => save({ lang: langSel.value }));
    const answers = h("sl-switch", { size: "small" }, t("Short spoken answers"));
    answers.checked = v.answers;
    answers.addEventListener("sl-change", () => save({ answers: answers.checked }));
    const place = who === "local" ? "local" : who === "system" && !(await R.systemSttOnDevice(v.lang || app.i18n?.locale?.() || "en")) ? "browser" : who === "system" ? "local" : "";
    if (my !== gen) return;
    el.append(h("div.of-vcard", h("strong", t("Voice control")),
      h("p.of-hint", t("“Talk” at the bottom of the window: say “open World Studio”, “make the headline bigger” or “undo that”. Such commands run on this device, without a language model. Everything else goes to the assistant you connected. The microphone is off until you press it.")),
      !place ? null : h("p.of-hint", place === "browser" ? t("Your browser turns speech into text, usually with an online service of its maker.") : t("Speech becomes text on this device.")),
      field(t("Language you speak"), langSel), answers,
      h("div.of-vmem__row", h("button.of-btn", { type: "button", onclick: () => app.run("voice.talk") }, iconEl("mic"), t("Talk to OpenFini")))));

    // ---- speech recognition on this device
    el.append(deviceCard(R, speech, old));

    // ---- speech input
    const sttSel = h("select.of-vfield__in", { "aria-label": t("Speech input") }, ...STT.map(([k, l]) => h("option", { value: k, selected: k === v.stt, disabled: k === "online" && !R.systemSttAvailable() }, t(l))));
    sttSel.addEventListener("change", async () => {
      if (sttSel.value === "online" && !(await confirmDialog({ title: t("System speech recognition"), message: t("In Chrome, Edge and other Chromium-based browsers the system recognizer sends your voice to the browser vendor's online service. Safari and some systems recognize on the device. Use it anyway?"), ok: t("Use it") }))) return render();
      save({ stt: sttSel.value }).then(render);
    });
    el.append(h("div.of-vcard", h("strong", t("Speech input")), h("p.of-hint", t("Used by the microphone button, voice chat and voice control. Choose Off to hide the microphone.")), field(t("Engine"), sttSel)));

    const mode = h("sl-switch", { size: "small" }, t("Voice chat in the composer"));
    mode.checked = v.voiceMode;
    mode.addEventListener("sl-change", () => save({ voiceMode: mode.checked }));
    el.append(h("div.of-vcard", h("strong", t("Voice chat")), h("p.of-hint", t("Shows the voice chat button in the composer: speak, Vibe sends when you stop talking and reads the answer aloud. Typing or pressing the button again stops the reading.")), mode, h("button.of-btn", { type: "button", onclick: () => save({ ...DEFAULT_VOICE() }).then(render) }, t("Reset to defaults"))));
  }

  /** One model, one button: what it is, how large, which license and from where stand next to it. */
  function deviceCard(R, s, old) {
    const status = h("div.of-vstatus", { role: "status" });
    const fail = (e) => ((status.className = `of-vstatus ${e.code === "CANCELLED" ? "" : "bad"}`), (status.textContent = tm(e.message)));
    const button = (text, onclick, cls = "") => h(`button.of-btn${cls}`, { type: "button", onclick }, text);
    const link = (text, url) => h("a.of-vlink", { href: url, onclick: (e) => (e.preventDefault(), openLink(url)) }, text);
    const card = h("div.of-vcard.of-local", h("strong", t("Speech recognition on this device")), h("p.of-hint", t("Turns what you say into text on your own computer, in German and English, also offline. No sound leaves the device or is stored.")));
    if (!platform.isDesktop) card.append(h("p.of-hint", t("This needs the OpenFini desktop app. The browser uses its own recognizer.")));
    else if (!s) card.append(h("p.of-hint", t("There is no engine for this kind of computer yet.")));
    else {
      const { model: m, engine: e } = s;
      if (job) {
        const bar = h("progress", { max: 1, value: 0, "aria-label": t("Download") });
        const text = h("small");
        job.paint = () => {
          bar.value = job.total ? job.done / job.total : 0;
          text.textContent = job.total && job.done >= job.total ? t("Checking the file…") : t("{what}: {done} of {total} GB", { what: job.what === "engine" ? t("Engine") : m.name, done: gb(job.done), total: gb(job.total || m.size) });
        };
        job.paint();
        card.append(h("div.of-local__get", bar, text, button(t("Cancel"), () => invokeNet("net_cancel", { job: job.id }).catch(() => {}))));
      } else if (s.installed) {
        card.append(
          h("div.of-vstatus.ok", iconEl("check-circle-fill"), h("span", t("Ready. The microphone uses it by itself."))),
          h("div.of-vrow", button(t("Delete"), async () => {
            if (!(await confirmDialog({ title: t("Delete {name}?", { name: m.name }), message: t("Frees {size} GB. You can download it again at any time.", { size: gb(m.size) }), ok: t("Delete") }))) return;
            await change("local_ai_delete", { id: m.id }).then(render, fail);
          })),
        );
      } else
        card.append(h("div.of-vrow",
          button(s.partial ? t("Continue download ({size} GB)", { size: gb(s.need) }) : t("Download ({size} GB)", { size: gb(s.need) }), () => download(m).catch(fail), ".of-btn--primary"),
          s.partial ? button(t("Discard"), () => change("local_ai_delete", { id: m.id }).then(render, fail)) : null));
      card.append(h("small", `${m.name} · ${m.maker} · ${m.license} · `, link("Hugging Face", m.page), ` · ${t("needs about {n} GB of memory while you speak", { n: gb(m.memoryBytes) })}`));
      if (!e.installed) card.append(h("small", t("The first download also fetches the engine {name} {version} from GitHub ({license}, {size} MB).", { name: e.name, version: e.version, license: e.license, size: Math.round(e.size / 1e6) }), " ", link(t("Release"), e.page)));
    }
    if (old.length)
      card.append(h("div.of-vnote.info", iconEl("info-circle"), h("span", t("There is a Whisper download from an earlier version ({size}). OpenFini could never run it and does not need it.", { size: formatBytes(old.reduce((n, m) => n + m.size, 0)) })),
        button(t("Delete it"), async () => {
          if (await confirmDialog({ title: t("Delete the Whisper download?"), message: old.map((m) => m.label).join(", "), ok: t("Delete") })) await R.deleteOldModels().then(render, fail);
        })));
    card.append(status);
    return card;
  }

  async function change(cmd, args) {
    const { speechError } = await import("../../vibe/local-speech.js");
    return window.__TAURI__.core.invoke(cmd, args).catch((e) => Promise.reject(speechError(e)));
  }

  async function download(m) {
    if (job) return;
    app.network.assert("models");
    const mine = (job = { id: `speech-${Date.now().toString(36)}`, what: "engine", done: 0, total: 0, paint: null });
    const busy = activity.begin({ label: t("Downloading {name}…", { name: m.name }), cancel: () => invokeNet("net_cancel", { job: mine.id }).catch(() => {}) });
    let off = null;
    let error = null;
    try {
      off = await onNetProgress(mine.id, (p) => {
        Object.assign(mine, { what: p.text, done: p.done, total: p.total });
        busy.update({ progress: p.total ? p.done / p.total : null });
        mine.paint?.();
      });
      render();
      await change("local_ai_download", { id: m.id, job: mine.id });
    } catch (e) {
      error = e;
    } finally {
      job = null;
      busy.end();
      off?.();
    }
    await render();
    if (error?.code === "CANCELLED") return;
    if (error) app.toast(tm(error.message), "danger", 6000);
    else app.toast(t("Speech recognition on this device is ready."), "success", 4000);
  }

  render();
  return { el, show: render };
}

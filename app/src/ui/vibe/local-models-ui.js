// "Private AI on this device" in Settings ▸ Artificial intelligence ▸ Models: three model cards that say in plain words
// what fits this computer, one button that fetches the engine and the model, checks them and leaves a working chat.
// The native part is src-tauri/src/inference.rs; the rules about what fits are in ai/local.js.
import { h } from "../../core/util.js";
import { t, N_, tm } from "../../i18n/index.js";
import { activity } from "../../core/activity.js";
import { platform } from "../../platform/index.js";
import { invokeNet, onNetProgress } from "../../platform/native-net.js";
import { vibeStore } from "../../vibe/store.js";
import { createLocalProvider, gb, keepGraphics, localError, LOCAL_BASE, LOCAL_PRESET, memoryNeed, recommend, slowStart, verdict } from "../../ai/local.js";
import { confirmDialog } from "../dialogs.js";
import { iconEl } from "../toolbox.js";
import { openLink } from "../links.js";

const PURPOSE = {
  mini: [N_("Very small"), N_("For short answers on computers with little memory. Makes mistakes more often.")],
  small: [N_("Small"), N_("Quick answers, texts and simple edits.")],
  medium: [N_("Medium"), N_("Better texts and more reliable edits. Needs more time.")],
  large: [N_("Large"), N_("The best answers of the models here. Slow without a strong graphics card.")],
  code: [N_("For code"), N_("Writes and explains code and websites.")],
};
const FIT = {
  good: ["ok", "check-circle-fill", N_("Fits well")],
  tight: ["", "exclamation-circle", N_("Tight: other programs may slow down")],
  no: ["bad", "x-circle", N_("Too large for this device")],
};

// one download at a time, kept across redraws of the panel
let job = null; // { id, name, model, what, done, total, listeners }

const call = async (cmd, args) => {
  const core = globalThis.window?.__TAURI__?.core;
  try {
    return await core.invoke(cmd, args);
  } catch (e) {
    const err = localError(e);
    throw Object.assign(new Error(err.message), { code: err.code });
  }
};

const link = (label, url) => h("a.of-vlink", { href: url, onclick: (e) => (e.preventDefault(), openLink(url)) }, label);

export function createLocalModels(vs) {
  const { app } = vs;
  const el = h("div.of-vcard.of-local", { "aria-label": t("Private AI on this device") });
  const status = h("div.of-vstatus", { role: "status" });
  let state = null;
  let more = false;
  let testing = null; // AbortController of a running speed test

  const head = () => [h("strong", t("Private AI on this device")), h("p.of-hint", t("Runs on your own computer: free, without an account, also offline. Your chats are not sent to any AI provider."))];
  const say = (text, kind = "") => {
    status.className = `of-vstatus ${kind}`;
    status.replaceChildren(...[text].flat());
  };

  if (!platform.isDesktop) {
    el.append(...head(), h("p", t("This needs the OpenFini desktop app: a browser cannot run a model of this size. In the browser you can connect a provider below, or a program such as Ollama or LM Studio on this computer.")));
    return el;
  }

  const provider = () => vibeStore.providers.find((p) => p.preset === LOCAL_PRESET);

  /** Makes the model the active one of the assistant. */
  async function use(m) {
    const rec = provider() || (await vibeStore.saveProvider({ preset: LOCAL_PRESET, label: N_("This device"), kind: "openai", baseUrl: LOCAL_BASE }));
    if (!app.prefs.aiEnabled) app.setPref("aiEnabled", true);
    await vibeStore.saveSettings({ activeProvider: rec.id, model: m.id });
  }

  const waiting = (text, ctl) => say([h("sl-spinner"), h("span", text), h("button.of-btn", { type: "button", onclick: () => ctl.abort() }, t("Cancel"))]);
  const rate = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);

  /** Starts the model and measures it. With `compare` on the graphics chip and on the processor; the faster one stays. */
  async function trial(m, compare = false) {
    const ctl = (testing = new AbortController());
    draw();
    const test = (text) => {
      waiting(text, ctl);
      return createLocalProvider({ onStart: (slow) => slow && waiting(slowStart(), ctl) }).trial(m.id, { signal: ctl.signal });
    };
    let speed;
    let text;
    try {
      if (compare) {
        const graphics = await test(t("Testing the graphics chip…"));
        const used = (await call("local_ai_state")).running?.processor === false;
        if (used) {
          await call("local_ai_processor", { on: true });
          const processor = await test(t("Testing the processor…"));
          const keep = keepGraphics(graphics, processor);
          if (keep) await call("local_ai_processor", { on: false });
          speed = keep ? graphics : processor;
          const n = { a: rate(graphics), b: rate(processor) };
          text = keep ? t("Graphics chip: {a} tokens per second, processor: {b}. OpenFini uses the graphics chip.", n) : t("Graphics chip: {a} tokens per second, processor: {b}. OpenFini stays with the processor, which also starts faster.", n);
        } else speed = graphics;
      } else speed = await test(t("Starting the model…"));
    } catch (e) {
      // never leave a choice behind that was not tested
      if (compare) await call("local_ai_processor", { on: true }).catch(() => {});
      if (!ctl.signal.aborted) throw e;
      return say(compare ? t("Canceled. OpenFini uses the processor.") : t("Canceled."));
    } finally {
      testing = null;
      await refresh();
    }
    say(
      [
        iconEl("check-circle-fill"),
        h("span", text || (speed ? t("{name} is ready. Measured on this device: {n} tokens per second.", { name: m.name, n: rate(speed) }) : t("{name} is ready.", { name: m.name })), speed && speed < 5 ? ` ${t("That is slow; a smaller model answers faster.")}` : ""),
        h("button.of-btn.of-btn--primary", { type: "button", onclick: () => startChat() }, t("Start chatting")),
      ],
      "ok",
    );
    return true;
  }

  async function startChat() {
    document.querySelector("sl-dialog.of-settings")?.hide();
    const { whenChat } = await import("./settings-ai.js");
    (await whenChat(app))?.focus();
  }

  async function download(m) {
    try {
      app.network.assert("models");
    } catch (e) {
      return say(tm(e.message), "bad");
    }
    if (job) return;
    const mine = (job = { id: `local-${Date.now().toString(36)}`, model: m.id, what: "engine", done: 0, total: 0, paint: null });
    draw();
    const busy = activity.begin({ label: t("Downloading {name}…", { name: m.name }), cancel: () => invokeNet("net_cancel", { job: mine.id }).catch(() => {}) });
    const off = await onNetProgress(mine.id, (p) => {
      Object.assign(mine, { what: p.text, done: p.done, total: p.total });
      busy.update({ label: p.text === "engine" ? t("Downloading the engine…") : t("Downloading {name}…", { name: m.name }), progress: p.total ? p.done / p.total : null });
      mine.paint?.();
    });
    try {
      await call("local_ai_download", { id: m.id, job: mine.id });
      job = null;
      busy.end();
      await use(m);
      await refresh();
      if (await activity.run({ label: t("Trying {name}…", { name: m.name }) }, () => trial(m, state.compare))) app.toast(t("{name} is ready.", { name: m.name }), "success", 4000);
    } catch (e) {
      job = null;
      await refresh();
      say(tm(e.message), e.code === "CANCELLED" ? "" : "bad");
    } finally {
      busy.end();
      off?.();
    }
  }

  function progress(m) {
    const bar = h("progress", { max: 1, value: 0, "aria-label": t("Download") });
    const text = h("small");
    job.paint = () => {
      bar.value = job.total ? job.done / job.total : 0;
      const what = job.what === "engine" ? t("Engine") : m.name;
      text.textContent = job.total && job.done >= job.total ? t("Checking the file…") : t("{what}: {done} of {total} GB", { what, done: gb(job.done), total: gb(job.total || m.size) });
    };
    job.paint();
    return h("div.of-local__get", bar, text, h("button.of-btn", { type: "button", onclick: () => invokeNet("net_cancel", { job: job.id }).catch(() => {}) }, t("Cancel")));
  }

  function card(m, best) {
    const fit = verdict(m, state.device, state);
    const [size, about] = PURPOSE[m.purpose];
    const active = provider() && vibeStore.settings.activeProvider === provider().id && vibeStore.settings.model === m.id;
    const [cls, icon, label] = FIT[fit];
    const need = gb((state.engine.installed ? 0 : state.engine.size) + m.size - m.partial);
    const b = (text, onclick, primary) => h("button.of-btn", { type: "button", class: primary ? "of-btn--primary" : "", disabled: !!job || !!testing, onclick }, text);
    const run = (fn) => async () => {
      try {
        await fn();
      } catch (e) {
        say(tm(e.message), "bad");
      }
    };
    let actions;
    if (job?.model === m.id) actions = progress(m);
    else if (m.installed)
      actions = h(
        "div.of-vrow",
        active ? b(t("Start chatting"), () => startChat(), true) : b(t("Use"), run(async () => (await use(m), await refresh(), await trial(m))), true),
        b(t("Delete"), run(async () => {
          if (!(await confirmDialog({ title: t("Delete {name}?", { name: m.name }), message: t("Frees {size} GB. You can download it again at any time.", { size: gb(m.size) }), ok: t("Delete") }))) return;
          await call("local_ai_delete", { id: m.id });
          if (active) await vibeStore.saveSettings({ activeProvider: null, model: "demo" });
          await refresh();
        })),
      );
    else if (fit === "no") actions = h("small", t("Needs about {n} GB of memory for itself.", { n: gb(memoryNeed(m)) }));
    else actions = h("div.of-vrow", b(m.partial ? t("Continue download ({size} GB)", { size: need }) : t("Download and start ({size} GB)", { size: need }), () => download(m), best), m.partial ? b(t("Discard"), run(async () => (await call("local_ai_delete", { id: m.id }), await refresh()))) : null);
    return h(
      "div.of-local__card",
      { class: best ? "best" : "", "data-model": m.id },
      h("div.of-local__head", h("strong", t(size)), best ? h("span.of-badge", t("Recommended")) : null, active ? h("span.of-badge", t("In use")) : null),
      h("div.of-vstatus", { class: cls }, iconEl(icon), h("span", t(label))),
      h("p", t(about)),
      m.context === null && fit !== "no" ? h("small", t("Not enough free memory right now. Close other programs before you start it.")) : null,
      actions,
      // source, size and license are named right where the button is (docs/local-models.md)
      h("small", `${m.name} · ${m.license} · `, link("Hugging Face", m.page)),
    );
  }

  function details() {
    const { device: d, engine: e } = state;
    const run = (cmd, args) => async () => {
      try {
        await call(cmd, args);
        await refresh();
      } catch (err) {
        say(tm(err.message), "bad");
      }
    };
    const cpu = h("input", { type: "checkbox", checked: state.processor, disabled: !!job || !!testing });
    cpu.addEventListener("change", async () => {
      await run("local_ai_processor", { on: cpu.checked })();
      // switched on by the person: compare at once when there is a model to compare with
      const m = state.compare && (state.models.find((x) => x.installed && x.id === vibeStore.settings.model) || state.models.find((x) => x.installed));
      if (m) await trial(m, true).catch((e) => say(tm(e.message), "bad"));
    });
    const gpus = d.gpus.map((g) => (g.memory ? `${g.name} (${gb(g.memory)} GB)` : g.name)).join(", ");
    return h(
      "details.of-vgroup",
      { open: more, ontoggle: (ev) => (more = ev.target.open) },
      h("summary", t("More models and details")),
      h("div.of-local__cards", state.models.filter((m) => ["mini", "code"].includes(m.purpose)).map((m) => card(m, false))),
      h("p.of-hint", t("This computer: {memory} GB of memory, {free} GB free now. Graphics: {gpus}. Free space for models: {disk} GB. These values stay on the device.", { memory: gb(d.memory), free: gb(d.memoryFree), gpus: gpus || t("unknown"), disk: state.diskFree == null ? "?" : gb(state.diskFree) })),
      h("p.of-hint", t("The engine is {name} {version} ({license}, {size} MB) from its official GitHub release. It answers only to OpenFini on this computer, stops after ten idle minutes and ends with the app. Every download is compared with a checksum built into OpenFini.", { name: e.name, version: e.version, license: e.license, size: Math.round(e.size / 1e6) }), " ", link(t("Release"), e.page)),
      h("p.of-hint", t("Local models are smaller than the ones of online providers: long documents, large websites and tasks with many steps can be too much for them. They cannot see images.")),
      state.failed ? h("p.of-hint", t("The graphics chip did not work with the engine, so OpenFini uses the processor. Clear the option below to try again.")) : null,
      e.variant === "cpu" ? null : h("label.of-vrow", cpu, h("span", t("Use only the processor. When you clear this, OpenFini tests both and keeps the faster one."))),
      h("p.of-hint", t("Models are kept in {folder}", { folder: state.folder })),
      h(
        "div.of-vrow",
        h("button.of-btn", { type: "button", disabled: !!job, onclick: run("local_ai_folder", { reset: false }) }, t("Other folder for new downloads…")),
        state.ownFolder ? null : h("button.of-btn", { type: "button", disabled: !!job, onclick: run("local_ai_folder", { reset: true }) }, t("Use the standard folder")),
        state.running ? h("button.of-btn", { type: "button", onclick: run("local_ai_stop") }, t("Free the memory now")) : null,
        e.installed ? h("button.of-btn", { type: "button", disabled: !!job, onclick: run("local_ai_delete", { id: "engine" }) }, t("Delete the engine")) : null,
      ),
    );
  }

  /** Named before the first click: what else is fetched, from where, how large and under which license. */
  function engineNote() {
    const e = state.engine;
    if (e.installed) return "";
    return h("small", t("The first download also fetches the engine {name} {version} from GitHub ({license}, {size} MB).", { name: e.name, version: e.version, license: e.license, size: Math.round(e.size / 1e6) }), " ", link(t("Release"), e.page));
  }

  function draw() {
    if (!state) return;
    if (!state.engine) return el.replaceChildren(...head(), h("p", t("There is no engine for this kind of computer yet.")));
    const best = recommend(state);
    const main = ["small", "medium", "large"].map((p) => state.models.find((m) => m.purpose === p)).filter(Boolean);
    const extra = best && !main.some((m) => m.id === best) ? h("p.of-hint", t("This computer has little memory. The very small model under “More models and details” is the best fit.")) : null;
    if (extra) more = true;
    el.replaceChildren(...head(), extra || "", h("div.of-local__cards", main.map((m) => card(m, m.id === best))), engineNote(), status, details());
  }

  async function refresh() {
    state = await call("local_ai_state");
    draw();
  }

  el.append(...head(), h("div.of-vstatus", h("sl-spinner"), t(" Checking this computer…")));
  vibeStore.on("change", (g) => (g === "settings" || g === "providers") && state && draw()); // which model is in use
  refresh().catch((e) => el.replaceChildren(...head(), h("p", tm(e.message))));
  return el;
}

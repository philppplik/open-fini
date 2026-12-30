// Bottom status bar: hints/status text, document info, zoom controls.
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { ta } from "../i18n/dom.js";
import { iconButton } from "./controls.js";
import { STUDIOS } from "../studios/index.js";
import { createErrorIndicator } from "./error-indicator.js";
import { activity } from "../core/activity.js";
import { canSaveAsSource, saveTarget } from "../core/source-format.js";

export function createStatusBar(app) {
  const msg = h("span.of-status__msg");
  const busy = h("span.of-busy", { hidden: true }); // what the app is busy with; its content is loaded on demand
  let bar = null;
  const showBusy = () => (bar ||= import("./activity-bar.js").then((m) => m.createActivityBar(app, busy)));
  activity.on("change", showBusy);
  activity.painter = async () => (await showBusy()).painted();
  setTimeout(showBusy, 2500); // ready before the first long piece of work
  const info = h("span.of-status__info");
  const perf = h("span.of-status__perf", ta({ tip: "Low-power mode reduces effects and resolution to keep older devices responsive" }));
  // the file type File ▸ Save writes for the active document (.txt, .docx, .ofini ...)
  const target = h("span.of-status__target", { hidden: true });
  const zoomIn = iconButton({ icon: "plus-lg", label: "Zoom in", onClick: () => app.run("view.zoomIn") });
  const zoomOut = iconButton({ icon: "dash-lg", label: "Zoom out", onClick: () => app.run("view.zoomOut") });
  const zoomLabel = h("button.of-status__zoom", { type: "button", ...ta({ tip: "Fit page" }), onclick: () => app.run("view.fit") }, "100%");
  const range = h("sl-range", { min: 0, max: 100, step: 0.1, tooltip: "none", class: "of-status__range", ...ta({ "aria-label": t("Zoom") }) });
  // items other modules add (VS Code extensions' status bar items): app.statusItems = Map(key -> { parts: [{ text } |
  // { icon: Bootstrap icon name }], tooltip, side: "left" | "right", priority, kind: "" | "warning" | "error", studios?, run? })
  const itemsL = h("span.of-status__items");
  const itemsR = h("span.of-status__items");
  const voiceText = h("span", t("Talk"));
  const voice = h("button.of-status__item.of-status__voice", { type: "button", ...ta({ tip: N_("Talk to OpenFini"), "aria-label": N_("Talk to OpenFini") }), onclick: () => app.run("voice.talk") }, h("sl-icon", { name: "mic" }), voiceText);
  app.on("locale", () => (voiceText.textContent = t("Talk")));
  const el = h("footer.of-status", h("div.of-status__left", busy, msg, itemsL), h("div.of-status__mid", info), h("div.of-status__right", voice, itemsR, createErrorIndicator(app), target, perf, zoomOut, range, zoomIn, zoomLabel));
  function renderItems() {
    const all = [...(app.statusItems?.values() || [])].filter((it) => !it.studios || it.studios.includes(app.studio)).sort((a, b) => (b.priority || 0) - (a.priority || 0));
    for (const [box, side] of [[itemsL, "left"], [itemsR, "right"]]) {
      box.replaceChildren(
        ...all
          .filter((it) => (it.side || "left") === side)
          .slice(0, 20)
          .map((it) => {
            const kids = (it.parts || []).map((p) => (p.icon ? h("sl-icon", { name: p.icon }) : p.text));
            return it.run ? h("button.of-status__item", { type: "button", title: it.tooltip || "", "data-kind": it.kind || "", onclick: () => it.run() }, ...kids) : h("span.of-status__item", { title: it.tooltip || "", "data-kind": it.kind || "" }, ...kids);
          }),
      );
    }
  }
  app.on("statusitems", renderItems);
  app.on("studio", renderItems);

  // logarithmic zoom slider: 2% … 6400%
  const lo = Math.log(0.02);
  const hi = Math.log(64);
  const toSlider = (z) => ((Math.log(z) - lo) / (hi - lo)) * 100;
  const fromSlider = (v) => Math.exp(lo + (v / 100) * (hi - lo));
  range.addEventListener("sl-input", () => app.cv?.setZoom(fromSlider(range.value)));

  let msgTimer = 0;
  function setMsg(t) {
    msg.textContent = t || "";
  }
  app.on("status", (t) => {
    clearTimeout(msgTimer);
    setMsg(t);
  });

  function updateTarget() {
    const doc = app.doc;
    if (!doc) {
      target.hidden = true;
      return;
    }
    const opts = { enabled: app.prefs.saveOriginalFormat !== false };
    const st = saveTarget(doc, opts);
    const d = canSaveAsSource(doc, opts);
    target.hidden = false;
    target.textContent = st.label;
    target.classList.toggle("is-source", st.source);
    target.title = st.source ? t("File ▸ Save writes {name}", { name: st.name }) : d.ask ? t("{name} cannot hold this document any more: Save asks what to do ({reason}).", { name: d.name, reason: t(d.reason) }) : t("File ▸ Save writes an OpenFini document (.ofini)");
  }
  function update() {
    updateTarget();
    if (app.studio === "vibe") {
      info.textContent = app.vibeWhere?.() || "" /* where the words go: ui/vibe/where-it-goes.js */;
      perf.textContent = app.perf.low ? t("Low-power") : "";
      return;
    }
    if (app.studio === "office") {
      info.textContent = app.officeUI?.statusText?.() || t("Office Studio");
      perf.textContent = app.perf.low ? t("Low-power") : "";
      return;
    }
    if (app.studio === "code") {
      info.textContent = app.codeUI?.doc === app.doc ? app.codeUI.statusText() : t("Code studio");
      perf.textContent = app.perf.low ? t("Low-power") : "";
      return;
    }
    const v = app.view;
    if (!v) {
      zoomLabel.textContent = "—";
      info.textContent = "";
      return;
    }
    zoomLabel.textContent = `${Math.round(v.zoom * 1000) / 10}%`;
    range.value = toSlider(v.zoom);
    const p = app.page;
    info.textContent = p && app.studio !== "world" && app.studio !== "sound" ? t("{studio} · {page} · {w} × {h} px · {n, plural, one {# page} other {# pages}}", { studio: t(STUDIOS[app.studio].label), page: p.name, w: Math.round(p.w), h: Math.round(p.h), n: app.doc.pages.length }) : "";
    perf.textContent = app.perf.low ? t("Low-power") : "";
  }
  for (const ev of ["view", "doc", "page", "studio", "prefs", "docchange", "codestatus", "codeui", "officestatus", "vibestatus", "locale", "docs", "saved"]) app.on(ev, update);
  // hint for the current tool
  app.on("tool", () => {
    const C = app.toolClasses.get(app.tool?.id);
    if (C) {
      setMsg(`${t(C.label)}${C.shortcut ? ` (${C.shortcut})` : ""}`);
      clearTimeout(msgTimer);
      msgTimer = setTimeout(() => setMsg(""), 2500);
    }
  });
  update();
  return { el, update };
}

// Banners at the top of the website preview: while protected mode keeps the scripts of a project from outside switched
// off, and while a project that an external agent changed has no internet.
import { t } from "../i18n/index.js";
import { h } from "../core/util.js";
import { blockedByProtection, internetBlocked } from "../core/security.js";

/** The notice in full, and in one line for a low window (styles/diagnostics.css), where the full text is the tooltip. */
const text = (short, full) => [h("span.of-protbanner__full", full), h("span.of-protbanner__short", { title: full }, short)];

/** @param {{app: object, ws: {doc: object}, rebuild: () => void, on: Function}} pane the Code studio PreviewPane */
export function protectedBanner(pane) {
  const app = pane.app;
  const enable = h("button.of-btn.of-btn--primary", { type: "button" }, t("Enable scripts"));
  const el = h("div.of-protbanner.hidden", { role: "status" }, h("sl-icon", { name: "shield-lock", "aria-hidden": "true" }), ...text(t("Scripts are off (protected mode)"), t("Protected mode: this project came from a file or folder, so its scripts are off. The page is shown without running them.")), enable);
  const update = () => el.classList.toggle("hidden", !blockedByProtection(app.prefs, pane.ws.doc));
  enable.addEventListener("click", () => {
    pane.ws.doc.scriptsOk = true;
    update();
    pane.rebuild();
    app.toast(t("Scripts are enabled for this project in this session. They still run in a sandboxed frame."), "primary", 3500);
  });
  pane.on("built", update);
  app.on("prefs", (key) => {
    update();
    if (["previewScripts", "protectedMode", "offlineMode", "*"].includes(key)) pane.rebuild();
  });
  update();
  return el;
}

/**
 * While a website changed by an agent is not allowed the internet, its page also works on a throwaway copy of its data
 * (appdata/host.js): the agent's code must not change what the person entered.
 * @param {{ws: {doc: object}, rebuild: () => void, on: Function}} pane the Code studio PreviewPane or the app in Vibe
 */
export function internetBanner(pane) {
  const allow = h("button.of-btn", { type: "button" }, t("Allow internet and saving"));
  const el = h("div.of-protbanner.hidden", { role: "status" }, h("sl-icon", { name: "shield-lock", "aria-hidden": "true" }), ...text(t("No internet, nothing is saved: changed by an AI agent or someone in the room"), t("An AI agent or someone in the room changed this website. Until you allow it, the preview has no internet, and what you enter in it is not saved.")), allow);
  const update = () => el.classList.toggle("hidden", !internetBlocked(pane.ws.doc));
  allow.addEventListener("click", () => {
    pane.ws.doc.web.internetOk = true; // until an agent changes the project again or it is closed
    update();
    pane.rebuild();
  });
  pane.on("built", update);
  update();
  return el;
}

// Apps of the app builder in the Canvas panel (panel-canvas.js), loaded with the first one.
//   simple app: the live preview with the project's data; problems it reports appear in one line with "Fix it"
//   Node app:   its state, Start or Stop, and "Open in browser"; the output is one level deeper
//
//   createAppStage(vs, wrap, size) -> { strip, card, render(doc), reload(), leave() }
//     render(doc) shows the app of `doc` in `wrap`; the caller hides it when `card` is shown (render returns "site" or
//     "card"). `size()` gives the frames their size. A new version loads behind the old one and takes its place when it
//     is there, so the preview never goes blank while the assistant builds.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { platform } from "../../platform/index.js";
import { appMeta, usesData } from "../../appdata/module.js";
import { dedupe, reportText } from "../../vibe/feedback.js";
import { internetBlocked } from "../../core/security.js";
import { internetBanner } from "../protected-banner.js";
import { appDocument, watchFrame } from "./app-check.js";

const where = (p) => (p.file ? `${p.file}${p.line ? `:${p.line}` : ""}: ` : "");

export function createAppStage(vs, wrap, size) {
  const { app, session } = vs;
  const strip = h("div.of-vapp.hidden", { role: "status" });
  let doc = null;
  const listeners = [];
  const banner = internetBanner({ ws: { get doc() { return doc; } }, on: (_e, f) => listeners.push(f), rebuild: () => ((shown = ""), api.render(doc)) });
  const card = h("div.of-vappcard.hidden");
  let shown = ""; // what the frame shows: data the app writes does not reload it
  let problems = [];
  let server = null;
  let logOpen = false;
  let timer = 0;

  let live = null; // { frame, off } on screen
  const drop = (x) => (x?.off(), x?.frame.remove());

  /** Loads a version of the page and swaps it in. */
  async function show({ html, sandbox }, first) {
    const { web } = doc;
    const frame = h("iframe.of-vcv__site", { sandbox, title: t("App preview"), referrerpolicy: "no-referrer" });
    let found = first;
    let ready;
    const loaded = new Promise((r) => (ready = r));
    const next = { frame, off: watchFrame(frame, (p) => {
      if (found.length > 40) return;
      found = dedupe([...found, p]);
      if (live !== next) return;
      problems = found;
      paintSoon();
    }, (m) => m.kind === "ready" && ready()) };
    if (live) frame.classList.add("waiting");
    wrap.append(frame);
    size();
    if (usesData(web)) (await import("../../appdata/host.js")).serveFrame(frame, web, { scratch: internetBlocked(doc) });
    frame.srcdoc = html;
    if (live) await Promise.race([loaded, new Promise((r) => setTimeout(r, 1500))]);
    if (doc?.web !== web) return drop(next);
    drop(live);
    live = next;
    frame.classList.remove("waiting");
    problems = found;
  }
  const paintSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(paint, 300);
  };
  session.on("status", paintSoon);

  function fix() {
    if (session.running || !problems.length) return;
    const report = reportText(problems);
    session.send(`${t("Fix the problems this app reports.")}\n\n${report}`);
  }

  function paint() {
    if (!doc) return;
    // while the assistant works, half-finished files are no news
    const show = problems.length > 0 && !session.running;
    strip.classList.toggle("hidden", !show);
    if (show) {
      strip.replaceChildren(
        h("details", h("summary", iconEl("exclamation-triangle"), t("{n, plural, one {# problem} other {# problems}}", { n: problems.length })), h("ul", problems.slice(0, 12).map((p) => h("li", where(p), p.text.split("\n")[0])))),
        h("button.of-btn.of-btn--sm.of-btn--primary", { type: "button", onclick: fix }, t("Fix it")),
      );
    }
    if (server) paintServer();
  }

  const act = (label, icon, run, primary) => h("button.of-btn", { type: "button", class: primary ? "of-btn--primary" : "", onclick: run }, iconEl(icon), label);

  async function start() {
    const { personStart } = await import("../../vibe/app-server.js");
    try {
      const r = await personStart(doc.web);
      problems = r.note ? server.takeErrors() : [];
    } catch (err) {
      app.toast(err.message, "warning", 6000);
    }
    paint();
  }

  function paintServer() {
    const s = server;
    const text = { off: t("This app runs with Node.js on your computer."), installing: t("Installing packages…"), starting: t("Starting…"), running: t("Running at {url}", { url: s.url }), failed: s.note || t("The app did not start.") }[s.state];
    const busy = s.state === "installing" || s.state === "starting";
    const log = h("details.of-vappcard__log", { open: logOpen }, h("summary", t("Output")), h("pre", s.log.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").slice(-8000)));
    log.addEventListener("toggle", () => (logOpen = log.open));
    card.replaceChildren(
      ...[
        h("strong", appMeta(doc.web)?.name || doc.name),
        h("p", { role: "status" }, text),
        h("div.of-vappcard__acts",
          s.state === "running" ? act(t("Open in browser"), "box-arrow-up-right", () => platform.openExternal(s.url), true) : null,
          s.state === "running" || busy ? act(t("Stop"), "stop-fill", () => s.stop()) : act(t("Start"), "play-circle", start, true)),
        s.log ? log : null,
      ].filter(Boolean),
    );
    const pre = card.querySelector("pre");
    if (pre) pre.scrollTop = pre.scrollHeight;
  }

  async function renderServer(next) {
    const { serverFor } = await import("../../vibe/app-server.js");
    const s = serverFor(next.web);
    if (server !== s) {
      server = s;
      s.on("change", () => server === s && paint());
      s.on("log", () => server === s && paintSoon());
    }
    paint();
  }

  const api = {
    strip: h("div.of-vapps", banner, strip),
    card,
    reload: () => ((shown = ""), doc && (problems = [])),
    async render(next) {
      if (doc !== next) {
        drop(live);
        live = null;
        problems = [];
        shown = "";
        server = null;
        logOpen = false;
      }
      doc = next;
      const { web } = doc;
      const node = appMeta(web)?.kind === "node";
      card.classList.toggle("hidden", !node);
      if (node) {
        drop(live);
        live = null;
        banner.classList.add("hidden");
        await renderServer(next);
        return "card";
      }
      server = null;
      const page = appDocument(app, doc);
      const key = `${internetBlocked(doc)} ${page.html}`;
      if (key !== shown) {
        shown = key;
        await show(page, page.problems);
      }
      listeners.forEach((f) => f());
      paint();
      return "site";
    },
    leave() {
      drop(live);
      live = null;
      doc = null;
      server = null;
      shown = "";
      banner.classList.add("hidden");
      strip.classList.add("hidden");
      card.classList.add("hidden");
    },
  };
  return api;
}

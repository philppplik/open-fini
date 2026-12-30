// Runs a generated app in a sandboxed frame and collects what goes wrong (docs/vibe-studio.md ▸ "Building apps").
// Loaded on demand with the first app.
//
// Public API
//   appDocument(app, doc) -> { html, sandbox, problems }     the page with the reporter; problems: missing files and syntax
//   watchFrame(frame, onProblem) -> off             errors of a frame that shows such a page, as Problems (vibe/feedback.js)
//   checkApp(app, doc, signal) -> { problems, note? }
//     opens the app in a hidden frame with a COPY of its data and waits until it is quiet; Node apps: the server's output
// Invariants: the frame has an opaque origin and no access to OpenFini. What it reports is text for people and data for the
// model; nothing in it is ever run or followed.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { buildPreview } from "../../engine/web/index.js";
import { scriptsBlocked } from "../../core/security.js";
import { previewFrame } from "../code/preview-frame.js";
import { toDataUrl } from "../code/preview.js";
import { appMeta, usesData } from "../../appdata/module.js";
import { problem, dedupe } from "../../vibe/feedback.js";

const FRAME_SANDBOX = "allow-scripts allow-forms allow-modals";
const QUIET = 700; // no news for this long after loading: the app has settled
const LONGEST = 8000;

/** Runs inside the frame, before the app's own scripts. It is sent as text: nothing of this module exists there, not even t(). */
function reporter() {
  const send = (kind, report, file, line) => parent.postMessage({ ofApp: 1, kind, text: String(report).slice(0, 2000), file: file || "", line: line || 0 }, "*");
  const short = (v) => {
    if (v instanceof Error) return v.stack && v.stack.includes(v.message) ? v.stack : `${v.name}: ${v.message}`;
    try {
      return typeof v === "string" ? v : JSON.stringify(v);
    } catch {
      return String(v);
    }
  };
  const error = console.error;
  console.error = (...a) => {
    send("page", a.map(short).join(" "));
    error.apply(console, a);
  };
  addEventListener("error", (e) => {
    if (e.target && e.target !== window) send("page", `<${e.target.tagName.toLowerCase()}> could not be loaded: ${String(e.target.src || e.target.href || "").slice(0, 200)}`);
    else send("page", e.message || "Error", e.filename, e.lineno);
  }, true);
  addEventListener("unhandledrejection", (e) => send("page", /* i18n-ignore: goes to the model */ `Unhandled promise rejection: ${short(e.reason)}`));
  const real = window.fetch;
  window.fetch = async (input, init) => {
    const name = `${(init && init.method) || "GET"} ${String((input && input.url) || input).split("?")[0].slice(0, 200)}`;
    try {
      const res = await real(input, init);
      if (res.status >= 400) send("network", `${name} answered ${res.status}`);
      return res;
    } catch (err) {
      send("network", `${name} failed: ${err.message}`);
      throw err;
    }
  };
  // a real form submission would replace the app by an empty page
  addEventListener("submit", (e) => e.defaultPrevented || e.preventDefault());
  addEventListener("load", () => send("ready", ""));
  addEventListener("message", (e) => {
    if (e.source !== parent || !e.data || e.data.ofApp !== "look") return;
    const b = document.body;
    send("look", b && (b.innerText.trim() || b.querySelector("canvas, img, svg, video, input, button, select, textarea")) ? "content" : "blank");
  });
}
const REPORTER = `(${reporter})();`;

export function appDocument(app, doc) {
  const { web } = doc;
  const blocked = scriptsBlocked(app.prefs, doc);
  const page = web.settings?.page && web.has(web.settings.page) ? web.settings.page : web.entry;
  const res = buildPreview(web.live || web.source, page, {
    bridge: REPORTER,
    makeScriptUrl: (code, info) => {
      const own = info?.file === "openfini-bridge.js";
      // the name makes error messages point at the project's file
      const named = own || info?.inline || !info?.file ? code : `${code}\n//# sourceURL=app/${encodeURI(info.file)}`;
      return `data:text/javascript;charset=utf-8,${encodeURIComponent(blocked && !own ? "" : named)}`;
    },
    makeAssetUrl: toDataUrl,
  });
  const problems = res.diagnostics.filter((d) => d.severity === "error" || d.code === "preview/missing-file").map((d) => problem({ source: "file", text: d.message, file: d.file, line: d.line }));
  const { sandbox, srcdoc: html } = previewFrame(app, doc, res.html, { sandbox: FRAME_SANDBOX });
  return { html, sandbox, problems: dedupe(problems), blocked };
}

const fromFrame = (m) => problem({ source: m.kind === "network" ? "network" : "page", text: String(m.text ?? ""), file: /app\/([^?#]+)$/.exec(String(m.file || ""))?.[1] || "", line: m.line });

export function watchFrame(frame, onProblem, onMessage = null) {
  const on = (e) => {
    const m = e.data;
    if (e.source !== frame.contentWindow || m?.ofApp !== 1) return;
    if (m.kind === "ready" || m.kind === "look") return onMessage?.(m);
    const p = fromFrame(m);
    if (p) onProblem(p);
  };
  window.addEventListener("message", on);
  return () => window.removeEventListener("message", on);
}

async function checkServer(web, signal) {
  const { serverFor } = await import("../../vibe/app-server.js");
  const s = serverFor(web);
  if (s.state === "failed") {
    const problems = s.takeErrors();
    return problems.length ? { problems } : { problems, note: s.note || t("The app did not start.") };
  }
  if (s.state !== "running") return { problems: [], note: t("Start the app to check it.") };
  await wait(2500, signal); // hot reload, and the errors the page reports to the server
  return { problems: s.takeErrors() };
}

const wait = (ms, signal) => new Promise((r) => {
  const id = setTimeout(r, ms);
  signal?.addEventListener("abort", () => (clearTimeout(id), r()), { once: true });
});

export async function checkApp(app, doc, signal) {
  const { web } = doc;
  if (appMeta(web)?.kind === "node") return checkServer(web, signal);
  await web.prepare?.(); // a folder on disk
  const page = appDocument(app, doc);
  if (page.blocked) return { problems: page.problems, note: page.problems.length ? undefined : t("Scripts are switched off for this project, so the app could not be checked.") };
  const found = [...page.problems];
  const frame = h("iframe", { sandbox: page.sandbox, title: t("App check"), "aria-hidden": "true", tabindex: "-1", referrerpolicy: "no-referrer", style: "position:fixed;left:0;top:0;width:1024px;height:768px;opacity:0;pointer-events:none;z-index:-1;border:0" });
  let news = Date.now();
  let ready = false;
  let look = "";
  const off = watchFrame(frame, (p) => {
    news = Date.now();
    if (found.length < 40) found.push(p);
  }, (m) => {
    news = Date.now();
    if (m.kind === "ready") ready = true;
    else look = m.text;
  });
  let data = null;
  try {
    document.body.append(frame);
    if (usesData(web)) {
      const host = await import("../../appdata/host.js");
      await host.flushData(web); // the copy has what the person entered a moment ago
      host.serveFrame(frame, web, { scratch: true });
      data = host;
    }
    frame.srcdoc = page.html;
    const start = Date.now();
    while (!signal?.aborted && Date.now() - start < LONGEST && !(ready && Date.now() - news > QUIET)) await wait(100, signal);
    if (signal?.aborted) return { problems: [] };
    if (!ready) found.push(problem({ text: t("The page did not finish loading within 8 seconds. Look for an endless loop.") }));
    else if (!found.length) {
      frame.contentWindow?.postMessage({ ofApp: "look" }, "*");
      for (let i = 0; i < 10 && !look; i++) await wait(50, signal);
      if (look === "blank") found.push(problem({ text: t("The page is blank: it shows no text and no controls.") }));
    }
  } finally {
    off();
    frame.remove();
    data?.dropFrame(frame);
  }
  return { problems: dedupe(found) };
}

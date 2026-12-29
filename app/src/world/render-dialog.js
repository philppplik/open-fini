// The dialog and the progress card of final renders (docs/world-studio.md ▸ Render and send). The work itself:
// world/render-out.js.
//
//   renderDialog(app, ws, { what: "video" | "still" })    asks, closes at once and renders beside the work
//   startRender(app, { doc, model, what, options, job })  the progress card alone: percent, Cancel, then Save; after a
//                                                         failure it says what happened and continues where it stopped
//   sendWithToast(app, o)                                 "Send to Scene" with its message and the way back
// One render at a time; the scene is a snapshot, so editing goes on while it runs.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { activity } from "../core/activity.js";
import { platform } from "../platform/index.js";
import { openDialog } from "../ui/dialogs.js";
import { worldFacts } from "../scene/world-link.js";
import { exportSupport } from "../scene/export.js";
import { exportProblem, saveProblem } from "../scene/export-help.js";
import { QUALITY, RENDER_PRESETS, renderPlan, renderName, renderStill, renderVideo, sendToScene, stillToPixel } from "./render-out.js";

const N_ = (s) => s;
const VIDEO_FORMATS = [
  { id: "mp4", label: N_("MP4 video (H.264)"), need: "mp4" },
  { id: "webm", label: N_("WebM video (VP9)"), need: "webm" },
  { id: "gif", label: N_("Animated GIF"), need: "gif" },
  { id: "frames", label: N_("PNG image sequence (ZIP)"), need: "frames" },
];
const last = {}; // what → the choices of the last render in this session
let running = null;

const secs = (v) => String(Math.round(v * 1000) / 1000);

export async function renderDialog(app, ws, { what = "video" } = {}) {
  const doc = ws.doc;
  const model = ws.project.model;
  const scene = ws.scene;
  const facts = worldFacts(model, scene);
  const video = what === "video";
  const support = video ? await exportSupport() : null;
  const start = model.timeline?.start || 0;
  const old = last[what] || {};
  const now = ws.animation?.time ?? start;

  const select = (label, options, value) => {
    const s = h("select.of-world__select", { "aria-label": label }, options.map((o) => h("option", { value: String(o.value), disabled: !!o.disabled }, o.label)));
    s.value = String(value);
    if (s.selectedIndex < 0) s.selectedIndex = 0;
    return s;
  };
  const number = (label, value, min, max, step = 1) => h("input.of-world__step", { type: "number", "aria-label": label, value: String(value), min: String(min), max: String(max), step: String(step) });
  const row = (label, ...controls) => h("div.of-world-render__row", { role: "group", "aria-label": label }, h("span", label), h("div", ...controls));

  const preset = select(t("Size"), [...RENDER_PRESETS.map((p) => ({ value: p.id, label: `${t(p.label)} (${p.width || facts.w} × ${p.height || facts.h})` })), { value: "own", label: t("Own size") }], old.preset || "scene");
  const width = number(t("Width"), old.width || facts.w, 16, 8192);
  const height = number(t("Height"), old.height || facts.h, 16, 8192);
  const own = h("span.of-world-render__pair", width, "×", height);
  const quality = select(t("Quality"), QUALITY.map((q) => ({ value: q.id, label: t("{name} ({n} samples)", { name: t(q.label), n: video ? q.samples : q.samples * 4 }) })), old.quality || "good");
  const camera = select(t("Camera"), [{ value: "", label: facts.cameras.length ? t("As in the scene, with its cuts") : t("No camera: the default view") }, ...facts.cameras.map((c) => ({ value: c.id, label: c.name }))], old.camera || "");
  const clear = h("input", { type: "checkbox" });
  clear.checked = old.transparent ?? facts.transparent;
  const passes = h("input", { type: "checkbox" });
  const format = video ? select(t("Format"), VIDEO_FORMATS.map((f) => ({ value: f.id, label: t(f.label), disabled: !support[f.need] })), old.format || (support.mp4 ? "mp4" : support.webm ? "webm" : "frames")) : null;
  const fps = video ? select(t("Frame rate"), [...new Set([facts.fps, 24, 25, 30, 50, 60])].sort((a, b) => a - b).map((f) => ({ value: f, label: t("{n} frames per second", { n: f }) })), old.fps || facts.fps) : null;
  const from = video ? number(t("From (seconds)"), secs(start), start, start + facts.duration, 0.1) : null;
  const to = video ? number(t("To (seconds)"), secs(start + facts.duration), start, start + facts.duration, 0.1) : null;
  const time = video ? null : number(t("Moment (seconds)"), secs(now), start, start + facts.duration, 0.1);
  const note = h("p.of-world-render__note", { role: "status" });

  const options = () => {
    const p = RENDER_PRESETS.find((x) => x.id === preset.value);
    return {
      scene,
      width: p ? p.width || facts.w : width.value,
      height: p ? p.height || facts.h : height.value,
      samples: QUALITY.find((q) => q.id === quality.value).samples * (video ? 1 : 4),
      camera: camera.value || null,
      transparent: clear.checked,
      preference: app.prefs.worldRenderer || "auto",
      ...(video ? { format: format.value, fps: +fps.value, from: from.value, to: to.value } : { time: time.value, passes: passes.checked }),
    };
  };
  const refresh = () => {
    own.hidden = preset.value !== "own";
    const o = options();
    const plan = renderPlan(model, o);
    note.textContent = [
      video ? t("{n} frames, {s} seconds.", { n: plan.frames, s: secs(plan.frames / plan.fps) }) : "",
      video && facts.still ? t("Nothing moves in this scene.") : "",
      video && clear.checked && o.format !== "frames" ? t("Videos and GIFs have no transparency; the empty parts are black. Choose PNG images, or send the scene to a film.") : "",
    ].filter(Boolean).join(" ");
  };
  const remember = () => (last[what] = { preset: preset.value, width: +width.value, height: +height.value, quality: quality.value, camera: camera.value, transparent: clear.checked, format: format?.value, fps: fps && +fps.value });

  const body = h("div.of-world-render",
    format ? row(t("Format"), format) : null,
    row(t("Size"), preset, own),
    fps ? row(t("Frame rate"), fps) : null,
    video ? row(t("Range"), h("span.of-world-render__pair", from, "–", to, t("seconds"))) : row(t("Moment"), h("span.of-world-render__pair", time, t("seconds"))),
    row(t("Quality"), quality),
    row(t("Camera"), camera),
    h("label.of-world-render__chk", clear, t("Transparent background")),
    video ? null : h("label.of-world-render__chk", { title: t("Hidden layers in the Pixel Studio, for masks, fog and relighting") }, passes, t("Also depth, normals and objects (Pixel)")),
    note);
  body.addEventListener("input", refresh);
  body.addEventListener("keydown", (e) => e.stopPropagation());
  refresh();

  const go = (target) => (close) => {
    if (running) return app.toast(t("Another render is running. Wait for it or cancel it."), "warning", 4000);
    const o = options();
    remember();
    close();
    return startRender(app, { doc, model, what: target, options: o });
  };
  return openDialog({
    title: video ? N_("Render Animation") : N_("Render Picture"),
    body,
    width: 480,
    buttons: [{ label: "Cancel", onClick: (close) => close() }, ...(video ? [] : [{ label: N_("Open in Pixel"), onClick: go("pixel") }]), { label: "Render", variant: "primary", onClick: go(what) }],
  });
}

/** Renders beside the work. Resolves with the result (null when cancelled or failed). */
export async function startRender(app, { doc, model, what = "video", options = {}, job = {} }) {
  if (running) throw new Error(t("Another render is running. Wait for it or cancel it."));
  const abort = new AbortController();
  running = abort;
  const title = h("strong", t("Rendering “{name}”", { name: doc.name }));
  const text = h("span.of-world-job__text", t("Preparing…"));
  const live = h("span.of-sr-only", { role: "status" });
  const bar = h("progress", { max: "100", value: "0", "aria-label": t("Progress") });
  const btns = h("div.of-world-job__btns");
  const btn = (label, run, primary) => h(`button.of-world__btn.is-text${primary ? ".is-primary" : ""}`, { type: "button", onclick: run }, label);
  const card = h("div.of-world-job", { role: "group", "aria-label": t("Render") }, title, bar, text, live, btns);
  const close = () => card.remove();
  for (const el of document.querySelectorAll(".of-world-job")) el.remove(); // a finished one nobody saved gives way
  document.body.append(card);
  btns.append(btn(t("Cancel"), () => abort.abort()));
  live.textContent = title.textContent;
  const began = performance.now();
  const busy = activity.begin({ label: title.textContent, cancel: () => abort.abort() });
  let shown = 0;
  let first = null; // a continued render starts in the middle
  const onProgress = (p) => {
    const now = performance.now();
    if (now - shown < 200) return;
    shown = now;
    busy.update({ progress: p });
    first ??= p;
    bar.value = Math.round(p * 100);
    const left = p - first > 0.03 ? ((now - began) / 1000 / (p - first)) * (1 - p) : null;
    text.textContent = left === null ? `${Math.round(p * 100)} %` : t("{p} %, about {time} left", { p: Math.round(p * 100), time: left < 90 ? t("{n} s", { n: Math.max(1, Math.round(left)) }) : t("{n} min", { n: Math.round(left / 60) }) });
  };
  try {
    if (what === "pixel") {
      await stillToPixel(app, model, { ...options, name: doc.name, signal: abort.signal });
      close();
      return { what };
    }
    const res = what === "still" ? await renderStill(model, { ...options, signal: abort.signal }) : await renderVideo(model, { ...options, signal: abort.signal, onProgress, job });
    bar.remove();
    title.textContent = t("“{name}” is ready", { name: doc.name });
    text.textContent = [`${res.width} × ${res.height}, ${Math.max(0.1, Math.round(res.bytes.length / 1e5) / 10)} MB`, ...res.notes.map((n) => t(n))].join(" · ");
    live.textContent = title.textContent;
    const save = btn(t("Save…"), async () => {
      try {
        const done = await platform.saveFile({ suggestedName: renderName(doc, res.ext), bytes: res.bytes, mime: res.mime, filters: [{ name: res.ext.toUpperCase(), extensions: [res.ext] }] });
        if (done) close();
      } catch (err) {
        if (err.name === "AbortError") return;
        // the finished file stays here until it is saved
        text.textContent = `${saveProblem(err)} ${t("The finished file is still here: save it in another place.")}`;
        text.setAttribute("role", "alert");
      }
    }, true);
    btns.replaceChildren(btn(t("Discard"), close), save);
    return res;
  } catch (err) {
    if (err.name === "AbortError") {
      close();
      app.toast(t("Render cancelled."), "neutral", 2500);
      return null;
    }
    console.warn("Render:", err);
    const help = exportProblem(err, { ...job, support: err.code === "codec" ? await exportSupport() : {}, format: options.format });
    title.textContent = t("“{name}” is not finished", { name: doc.name });
    bar.hidden = help.next !== "continue";
    text.textContent = help.text;
    text.setAttribute("role", "alert");
    const go = (o) => () => (running ? app.toast(t("Another render is running. Wait for it or cancel it."), "warning", 4000) : startRender(app, { doc, model, what, options: { ...options, ...o }, job }));
    const label = { continue: t("Continue"), again: t("Try again"), format: help.format === "webm" ? t("Render as WebM") : t("Render as PNG pictures") }[help.next];
    btns.replaceChildren(btn(t("Discard"), close), btn(label, go(help.format ? { format: help.format } : {}), true));
    return null;
  } finally {
    busy.end();
    running = null;
  }
}

/** "Send to Scene" as the button does it. */
export async function sendWithToast(app, o = {}) {
  const doc = o.doc || app.doc;
  const busy = activity.begin({ label: t("Sending to Scene…") });
  try {
    const res = await sendToScene(app, { ...o, doc });
    const back = { label: t("Back to World"), run: () => (app.activateDoc(doc), app.setStudio("world")) };
    app.toast(res.updated ? t("“{name}” is up to date in the film.", { name: doc.name }) : res.created ? t("“{name}” is in a new film.", { name: doc.name }) : t("“{name}” is on the timeline of “{film}”.", { name: doc.name, film: res.film.name }), "success", 6000, back);
    return res;
  } catch (err) {
    app.toast(t("Could not send the scene: {message}", { message: err.message }), "danger", 7000);
    return null;
  } finally {
    busy.end();
  }
}

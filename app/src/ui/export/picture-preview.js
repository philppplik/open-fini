// The preview of files made from pages: pictures, PDF, SVG and layered files. It writes the real file with the same code
// as the export, opens it again and shows it beside the original. For Pixel now, made so that Vector and Layout can use it.
//
//   createPicturePreview(app, { date, onState }) -> { el, update(request, now?), madeBy(settings), dispose() }
//     request   { st, fileName, tiles: { formatId: settings } }   what to show; `tiles`: formats whose size is wanted too
//     onState(state)   { phase: "busy" | "done" | "error" | "stopped", error, files, bytes, about, name, warnings, small,
//                        width, height, holes, tiles: { formatId: bytes } }    `about`: the size is an estimate;
//                        `holes`: parts of the picture are see-through
//     madeBy(settings) -> (name) => file | null     files that were made already; the export takes them as they are
//
// Large pictures (more than BIG pixels) show a smaller version first and say so; "Make the real file" makes the whole one.
import { h } from "../../core/util.js";
import { t, N_, formatNumber } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { prepareExport, renderJob, renderOriginal } from "../../core/export-run.js";
import { closeIdleWorkers } from "../../core/workers/index.js";
import { formatInfo } from "../../engine/export/options.js";
import { ctx2d } from "../../core/doc.js";
import { opaque } from "../../engine/export/raster-encode.js";
import { decodeFile } from "./decode.js";
import { fileSize } from "./text.js";

const REST = 300; // ms without a change before work starts
const BIG = 40e6; // pixels from which a smaller version comes first
const SMALL = 4e6; // and its size
const VIEW = 16e6; // most pixels of a canvas that is only looked at
const KEEP = 160e6; // bytes of finished files that are kept
const STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 16];

const drop = (c) => c && (c.width = c.height = 0);

export function createPicturePreview(app, { date, onState }) {
  const doc = app.doc;
  const made = new Map(); // key + file name -> file
  let req = null;
  let index = 0;
  let ctl = null;
  let timer = 0;
  let views = [];
  let shown = null; // { result, original, width, height }
  let zoom = "fit";
  let split = 50;
  let compare = true;
  let real = ""; // the key for which the whole file was asked for
  let state = {};

  // ---------------------------------------------------------------- elements
  const tagA = h("span.of-exp__tag", { "aria-hidden": "true" });
  const tagB = h("span.of-exp__tag", { "aria-hidden": "true" });
  const divider = h("div.of-exp__split", { role: "slider", tabindex: "0", "aria-label": t("Original on the left, result on the right"), "aria-valuemin": "0", "aria-valuemax": "100" });
  const pic = h("div.of-exp__pic");
  const scroll = h("div.of-exp__scroll", { tabindex: "-1" }, pic);
  const busy = h("div.of-exp__busy", { hidden: true }, h("sl-spinner"), h("span", t("Making the preview…")), h("button.of-btn", { type: "button", onclick: () => stop() }, t("Stop")));
  const message = h("div.of-exp__message", { hidden: true });
  const cmp = h("button.of-exp__compare", { type: "button", "aria-pressed": "true", onclick: () => ((compare = !compare), layout()) }, iconEl("layout-split"), h("span", t("Compare")));
  const fitBtn = h("button", { type: "button", onclick: () => setZoom("fit") }, t("Fit"));
  const small = (icon, label, fn) => h("button", { type: "button", "aria-label": t(label), title: t(label), onclick: fn }, iconEl(icon));
  const place = h("span.of-exp__page");
  const pager = h("span.of-exp__pager", { hidden: true }, small("chevron-left", N_("Previous"), () => page(-1)), place, small("chevron-right", N_("Next"), () => page(1)), h("i"));
  const bar = h("div.of-exp__bar", { role: "toolbar", "aria-label": t("Preview") }, cmp, h("i"), pager, small("dash-lg", N_("Zoom out"), () => step(-1)), fitBtn, small("plus-lg", N_("Zoom in"), () => step(1)));
  const el = h("div.of-exp__stage", scroll, divider, tagA, tagB, busy, message, bar);

  const report = (patch) => onState((state = { ...state, ...patch }));

  // ---------------------------------------------------------------- what is shown
  const keyOf = (r) => JSON.stringify([r.st, r.fileName]);
  function keep(key, file) {
    made.set(`${key}|${file.name}`, file);
    let sum = 0;
    for (const f of made.values()) sum += f.bytes.length;
    for (const [k, f] of made) {
      if (sum <= KEEP || made.size === 1) break;
      sum -= f.bytes.length;
      made.delete(k);
    }
  }
  /** Holds on to the files of these settings, so that they are still there when the dialog has closed. */
  function madeBy(r) {
    const key = `${keyOf(r)}|`;
    const own = new Map([...made].filter(([k]) => k.startsWith(key)).map(([k, f]) => [k.slice(key.length), f]));
    return (name) => own.get(name) || null;
  }

  function stop() {
    ctl?.abort();
    clearTimeout(timer);
    real = ""; // "Show again" makes the quick version
    busy.hidden = true;
    report({ phase: "stopped" });
  }

  function update(request, now = false) {
    ctl?.abort();
    clearTimeout(timer);
    req = request;
    report({ phase: "busy", tiles: {} });
    timer = setTimeout(run, now ? 0 : REST);
  }

  /** One entry per picture to page through: every file, and every page of a PDF. */
  const viewsOf = (plan) => plan.jobs.flatMap((job, n) => (job.groups ? job.groups.map((g, page) => ({ job, n, page, pages: g })) : [{ job, n, page: 0, pages: job.pages }]));
  const pixels = (job, st) => (job.size ? job.size.width * job.size.height : ["psd", "ora"].includes(st.format) ? doc.pages[job.page].w * doc.pages[job.page].h : 0);

  async function run() {
    const mine = (ctl = new AbortController());
    const { signal } = mine;
    const r = req;
    const { st } = r;
    const key = keyOf(r);
    const wait = setTimeout(() => (busy.hidden = false), 250);
    try {
      const prep = await prepareExport(app, { ...st, fileName: r.fileName }, { date });
      signal.throwIfAborted();
      views = viewsOf(prep.plan);
      index = Math.max(0, Math.min(index, views.length - 1));
      const v = views[index];
      const px = pixels(v.job, st);
      const isBig = px > BIG && real !== key;
      const name = `${v.job.name}.${prep.format.ext}`;
      let file = made.get(`${key}|${name}`);
      let about = false;
      let bytes = 0;
      if (!file && isBig && !v.job.size) { // a layered file of this size is only made when asked for
        await show(prep, v, null, signal);
        if (signal.aborted) return;
        report({ phase: "done", files: prep.plan.files, bytes: 0, about: true, name, warnings: [], small: true, holes: shown.holes, width: 0, height: 0 });
        return;
      }
      if (!file && isBig) {
        const k = Math.sqrt(SMALL / px);
        const size = { ...v.job.size, width: Math.max(1, Math.round(v.job.size.width * k)), height: Math.max(1, Math.round(v.job.size.height * k)) };
        const f = SMALL / px;
        file = await renderJob(app, prep, { ...v.job, size, limit: st.maxKB ? st.maxKB * 1000 * f : 0 }, { signal });
        about = true;
        if (st.format === "ico") bytes = file.bytes.length;
      } else if (!file) {
        file = await renderJob(app, prep, v.job, { signal });
        keep(key, file);
      }
      signal.throwIfAborted();
      await show(prep, v, file, signal);
      if (signal.aborted) return;
      if (about) {
        clearTimeout(wait);
        busy.hidden = true;
        bytes ||= await sample(prep, v.job, signal); // the picture is there already
      }
      bytes ||= file.bytes.length;
      const { files } = prep.plan;
      const base = { phase: "done", error: "", files, name: files > 1 ? file.name : name, warnings: file.warnings, small: about, holes: shown.holes, width: shown.told.w, height: shown.told.h };
      const tiles = files === 1 && !about ? { [st.format]: bytes } : {};
      report({ ...base, bytes: files > 1 ? guess(prep, v, bytes) : bytes, about: about || files > 1, tiles });
      clearTimeout(wait);
      busy.hidden = true;
      if (files > 1) await measureAll(prep, key, r, signal);
      else if (!about) await measureTiles(r, tiles, signal);
    } catch (err) {
      if (signal.aborted) return;
      clearCanvas();
      message.textContent = err.i18n ? t(...err.i18n) : err.message;
      message.hidden = false;
      layout();
      report({ phase: "error", error: message.textContent, files: 0, bytes: 0, warnings: [], small: false });
    } finally {
      clearTimeout(wait);
      if (ctl === mine) busy.hidden = true;
    }
  }

  /** Bytes of a large picture, from nine pieces of it in full size: a smaller version has finer detail in every pixel. */
  async function sample(prep, job, signal) {
    const { width, height } = job.size;
    const area = job.area || { x: 0, y: 0, w: doc.pages[job.page].w, h: doc.pages[job.page].h };
    const w = Math.min(640, width);
    const h2 = Math.min(640, height);
    let sum = 0;
    for (let i = 0; i < 9; i++) {
      const x = Math.round(((width - w) * (i % 3)) / 2);
      const y = Math.round(((height - h2) * Math.floor(i / 3)) / 2);
      const kx = area.w / width;
      const ky = area.h / height;
      const part = { ...job, limit: 0, area: { ...area, x: area.x + x * kx, y: area.y + y * ky, w: w * kx, h: h2 * ky }, size: { ...job.size, width: w, height: h2 } };
      sum += (await renderJob(app, prep, part, { signal })).bytes.length;
      await pause(signal);
    }
    const all = (sum / (9 * w * h2)) * width * height;
    return prep.st.maxKB ? Math.min(all, prep.st.maxKB * 1000) : all;
  }

  /** Bytes of all files, from the one that was made. */
  function guess(prep, v, bytes) {
    const one = pixels(v.job, prep.st);
    return one ? prep.plan.jobs.reduce((a, j) => a + (bytes * pixels(j, prep.st)) / one, 0) : bytes * prep.plan.files;
  }

  /** Makes the other files too, so that the size is measured; many or large ones stay an estimate. */
  async function measureAll(prep, key, r, signal) {
    const { jobs } = prep.plan;
    if (jobs.length > 24 || jobs.reduce((a, j) => a + pixels(j, prep.st), 0) > BIG) return;
    let sum = 0;
    const warnings = new Set();
    for (const job of jobs) {
      let file = made.get(`${key}|${job.name}.${prep.format.ext}`);
      if (!file) keep(key, (file = await renderJob(app, prep, job, { signal })));
      sum += file.bytes.length;
      file.warnings.forEach((w) => warnings.add(w));
      await pause(signal);
    }
    report({ bytes: sum, about: false, warnings: [...warnings] });
  }

  /** The sizes on the format tiles: each one is the finished file. */
  async function measureTiles(r, tiles, signal) {
    for (const [id, st] of Object.entries(r.tiles || {})) {
      if (tiles[id]) continue;
      await pause(signal);
      try {
        const other = { st, fileName: r.fileName };
        const prep = await prepareExport(app, { ...st, fileName: r.fileName }, { date });
        const [job] = prep.plan.jobs;
        let bytes = 0;
        if (prep.plan.files > 1 || pixels(job, st) > 9e6) continue;
        const file = madeBy(other)(`${job.name}.${prep.format.ext}`) || (await renderJob(app, prep, job, { signal }));
        keep(keyOf(other), file);
        bytes = file.bytes.length;
        signal.throwIfAborted();
        tiles[id] = bytes;
        report({ tiles: { ...tiles } });
      } catch (err) {
        if (signal.aborted) throw err; // a format that cannot be made shows no size
      }
    }
  }
  const pause = (signal) => new Promise((done, fail) => setTimeout(() => (signal.aborted ? fail(signal.reason) : done()), 30));

  function clearCanvas() {
    drop(shown?.result);
    drop(shown?.original);
    shown = null;
    pic.replaceChildren();
  }

  /** Opens the file and puts it beside the picture it was made from. Without a file only the original is shown. */
  async function show(prep, v, file, signal) {
    const { st, format } = prep;
    const page = doc.pages[v.pages[0]];
    let view = null;
    if (file) {
      let cmykToHex = null;
      if (st.format === "tiff" && st.colorMode === "cmyk") cmykToHex = (await import("../../core/color-doc.js")).getColorContext(doc).cmykToHex;
      view = await decodeFile(file.bytes, { format: st.format, mime: format.mime, page: v.page, maxPixels: VIEW, cmykToHex });
    }
    // marks, bleed and spreads change the sheet, an icon shows all its sizes: nothing to lay on top of each other
    const same = st.format !== "ico" && !(st.format === "pdf" && (st.spreads || st.bleed !== "none" || st.cropMarks || st.registrationMarks || st.colorBars || st.pageInfo));
    let original = null;
    if (same && !signal.aborted) {
      const w = view?.canvas.width || page.w;
      const h2 = view?.canvas.height || page.h;
      const k = Math.min(1, Math.sqrt(VIEW / 4 / (w * h2)));
      original = await renderOriginal(app, prep, v.job.area ? v.job : { ...v.job, layer: null, page: v.pages[0] }, { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h2 * k)) });
    }
    if (signal.aborted) {
      drop(view?.canvas);
      drop(original);
      return;
    }
    clearCanvas();
    message.hidden = true;
    const width = view?.width || page.w;
    const height = view?.height || page.h;
    const told = view?.side ? { w: view.side, h: view.side } : { w: v.job.size?.width || width, h: v.job.size?.height || height }; // an icon: its largest size
    const holes = !!original && !page.bg && st.background === "page" && !opaque(ctx2d(original).getImageData(0, 0, original.width, original.height).data);
    shown = { result: view?.canvas || null, original, width, height, told, holes, sheet: st.format === "pdf" };
    const name = formatInfo(st.format).name;
    tagB.textContent = file ? `${name} · ${fileSize(file.bytes.length)}` : "";
    tagA.textContent = t("Original · {w} × {h}", { w: formatNumber(Math.round(v.job.area?.w || page.w)), h: formatNumber(Math.round(v.job.area?.h || page.h)) });
    pic.classList.toggle("is-paper", st.format === "pdf");
    if (original) pic.append(wrapCanvas(original, "of-exp__a", t("Original")));
    if (view) pic.append(wrapCanvas(view.canvas, "of-exp__b", t("Preview, {format}, {w} by {h} pixels, {size}", { format: name, ...told, size: fileSize(file.bytes.length) })));
    layout();
  }
  function wrapCanvas(canvas, cls, label) {
    canvas.classList.add(cls);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", label);
    return canvas;
  }

  // ---------------------------------------------------------------- zoom, compare, pages
  const fitScale = () => {
    const w = scroll.clientWidth;
    const h2 = scroll.clientHeight;
    const pad = Math.min(56, w * 0.06);
    return Math.max(0.001, Math.min((w - 2 * pad) / shown.width, (h2 - 2 * Math.min(pad, 36) - 40) / shown.height, shown.sheet ? 8 : Math.max(1, 1 / devicePixelRatio)));
  };
  function layout() {
    const both = !!shown?.original && !!shown.result;
    const on = both && compare;
    cmp.disabled = !both;
    cmp.setAttribute("aria-pressed", String(on));
    cmp.classList.toggle("on", on);
    pager.hidden = views.length < 2;
    place.textContent = t("{n} of {m}", { n: index + 1, m: views.length });
    divider.hidden = tagA.hidden = !on;
    tagB.hidden = !shown?.result;
    if (!shown || !scroll.clientWidth) return;
    const s = zoom === "fit" ? fitScale() : zoom / devicePixelRatio;
    const w = Math.max(1, shown.width * s);
    const h2 = Math.max(1, shown.height * s);
    Object.assign(pic.style, { width: `${w}px`, height: `${h2}px` });
    pic.classList.toggle("is-pixels", s * devicePixelRatio >= 2 && !shown.sheet);
    fitBtn.textContent = zoom === "fit" ? t("Fit") : `${formatNumber(Math.round(zoom * 100))} %`;
    if (shown.original) shown.original.style.clipPath = on ? `inset(0 ${100 - split}% 0 0)` : "";
    if (shown.original) shown.original.hidden = both && !on;
    if (shown.result) shown.result.style.clipPath = on ? `inset(0 0 0 ${split}%)` : "";
    divider.setAttribute("aria-valuenow", String(Math.round(split)));
    // the divider and the labels stay in view when the picture is larger than the stage
    const a = el.getBoundingClientRect();
    const b = pic.getBoundingClientRect();
    const left = Math.max(0, b.left - a.left);
    const right = Math.min(a.width, b.right - a.left);
    const top = Math.max(0, b.top - a.top);
    const tight = right - left < 300;
    Object.assign(divider.style, { left: `${b.left - a.left + (w * split) / 100}px`, top: `${top}px`, height: `${Math.min(a.height, b.bottom - a.top) - top}px` });
    Object.assign(tagA.style, { left: `${tight ? 12 : left + 12}px`, top: `${tight ? 12 : top + 12}px` });
    Object.assign(tagB.style, { right: `${tight ? 12 : a.width - right + 12}px`, top: `${tight ? 12 : top + 12}px` });
  }
  function setZoom(z, at = null) {
    if (!shown) return;
    const was = pic.getBoundingClientRect();
    const box = scroll.getBoundingClientRect();
    const p = at || { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const fx = (p.x - was.left) / was.width;
    const fy = (p.y - was.top) / was.height;
    zoom = z;
    layout();
    const now = pic.getBoundingClientRect();
    scroll.scrollLeft += now.left + fx * now.width - p.x;
    scroll.scrollTop += now.top + fy * now.height - p.y;
    layout();
  }
  function step(dir, at) {
    if (!shown) return;
    const now = zoom === "fit" ? fitScale() * devicePixelRatio : zoom;
    const next = dir > 0 ? STEPS.find((z) => z > now * 1.01) : STEPS.findLast((z) => z < now * 0.99);
    if (next) setZoom(next, at);
  }
  function page(dir) {
    if (!views.length) return;
    index = (index + dir + views.length) % views.length;
    update(req, true);
  }

  const moveSplit = (x) => {
    const b = pic.getBoundingClientRect();
    split = Math.max(0, Math.min(100, ((x - b.left) / b.width) * 100));
    layout();
  };
  divider.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    divider.focus();
    divider.setPointerCapture(e.pointerId);
    divider.onpointermove = (ev) => moveSplit(ev.clientX);
    divider.onpointerup = divider.onpointercancel = () => (divider.onpointermove = null);
  });
  divider.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10, Home: -100, End: 100 }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    split = Math.max(0, Math.min(100, split + d * (e.shiftKey ? 10 : 1)));
    layout();
  });
  scroll.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (!shown) return;
    const now = zoom === "fit" ? fitScale() * devicePixelRatio : zoom;
    setZoom(Math.max(0.02, Math.min(16, now * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.01))), { x: e.clientX, y: e.clientY });
  }, { passive: false });
  scroll.addEventListener("pointerdown", (e) => {
    if (e.button || e.pointerType === "touch" || zoom === "fit") return;
    const from = { x: e.clientX + scroll.scrollLeft, y: e.clientY + scroll.scrollTop };
    scroll.setPointerCapture(e.pointerId);
    scroll.onpointermove = (ev) => scroll.scrollTo(from.x - ev.clientX, from.y - ev.clientY);
    scroll.onpointerup = scroll.onpointercancel = () => (scroll.onpointermove = null);
  });
  scroll.addEventListener("scroll", () => layout(), { passive: true });
  const sizes = new ResizeObserver(() => layout());
  sizes.observe(scroll);

  // the assistant or another person may change the document while the dialog is open
  const off = doc.on("change", () => {
    made.clear();
    if (req) update(req);
  });

  return {
    el,
    update,
    madeBy,
    /** The whole file of a large picture. */
    makeReal() {
      real = keyOf(req);
      update(req, true);
    },
    dispose() {
      ctl?.abort();
      clearTimeout(timer);
      sizes.disconnect();
      off?.();
      clearCanvas();
      made.clear();
      closeIdleWorkers().catch(() => {});
    },
  };
}

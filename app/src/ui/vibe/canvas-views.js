// What the Canvas panel of the Vibe Studio (panel-canvas.js) shows of a document that is not a design page or a website:
// one view per studio. Everything heavy is loaded with the first picture, and nothing runs between two pictures.
//
//   canvasView(doc) → View | null        null: a design page or a website (drawn by the panel itself)
//   PAGE_STUDIOS / VIEWS                 every studio is in one of them; tests/ui/vibe-canvas-views.test.js fails for a new one
//
//   View   picture(app, doc, model, { index, time, maxPx, moving }) → Promise<Picture | null>      null: nothing to see yet
//                { source: canvas | bytes, width, height, index, labels, what?, marks?(ids) → [{ x, y, w, h }], xOf?(time) }
//                `labels` are the entries of the page menu, `what` its name; width and height are the logical size
//          span?(app, doc, model) → { from, to, at } | null      seconds; null when nothing moves
//          find?(model, ids) → { index?, time? }                 where these objects are, for following the assistant
//          changed?(before, now) → ids                           what a run changed, for the rings
//          play?(app, doc, { at, onTime, onEnd }) → Promise<{ stop }>    the studio plays it; without it the panel shows the frames
//          playTip                                               what Play does
// `model` is given, so the state before a run is drawn in the same way (before / after).
import { t, N_ } from "../../i18n/index.js";
import { mounted } from "../../studios/mounted.js";

const fit = (w, h, maxPx, most = 2) => Math.max(0.02, Math.min(most, maxPx / Math.max(w, h, 1)));
const canvasOf = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
const inside = (i, list) => Math.max(0, Math.min(list.length - 1, i));
/** Records of a flat map that are new or not the same any more (models are immutable, so a changed one is another object). */
const differing = (a = {}, b = {}) => Object.keys(b).filter((id) => a[id] !== b[id]);

// ---------------------------------------------------------------------------------------------- Office
const office = {
  async picture(app, doc, model, { index, maxPx }) {
    const { officePreview } = await import("../../office/preview.js");
    const from = model === doc.office.model ? doc : { ...doc, pages: doc.pages, office: { kind: doc.office.kind, model, view: {} } };
    const r = await officePreview(from, { index, maxPx });
    const slide = doc.office.kind === "slides" ? model.slides[r?.index] : null;
    return r && {
      source: r.bytes, width: r.width, height: r.height, index: r.index, labels: r.labels,
      marks: (ids) => (slide ? slide.elements.filter((e) => ids.includes(e.id)) : []),
    };
  },
  changed(a, b) {
    if (!a.slides || !b.slides) return [];
    const of = (m) => Object.fromEntries(m.slides.flatMap((s) => s.elements).map((e) => [e.id, e]));
    return differing(of(a), of(b));
  },
};

// ---------------------------------------------------------------------------------------------- Proto
/** The screens of a design in the order of its pages: [{ node, page }]. */
const screens = async (model) => {
  const { pageList, topLevel } = await import("../../engine/proto/tree.js");
  return pageList(model).flatMap((page) => topLevel(model, page.id).map((id) => ({ node: model.nodes[id], page })).filter((x) => x.node && x.node.visible !== false));
};
const proto = {
  async picture(app, doc, model, { index, maxPx }) {
    const list = await screens(model);
    if (!list.length) return null;
    const i = inside(index, list);
    const { node } = list[i];
    const [{ paintList, paintCanvas }, { fontMeasurer, listImages }, { backdrop }] = await Promise.all([import("../../proto/ai-render.js"), import("../../proto/ai-runtime.js"), import("../../engine/proto/page-bg.js")]);
    const drawn = paintList(model, node.id, { measurer: await fontMeasurer() });
    const scale = fit(drawn.w, drawn.h, maxPx);
    const canvas = canvasOf(drawn.w * scale, drawn.h * scale);
    const g = canvas.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    const images = await listImages(model, drawn);
    paintCanvas(g, drawn, { scale, images, background: (node.fills || []).length ? null : backdrop(model, node.page) });
    for (const x of images.values()) x?.close?.();
    const pages = new Set(list.map((x) => x.page.id)).size > 1;
    return {
      source: canvas, width: drawn.w, height: drawn.h, index: i,
      labels: list.map((x) => (pages ? `${x.page.name || t("Page")} · ${x.node.name || x.node.type}` : x.node.name || x.node.type)),
      what: t("Screen"),
      marks: (ids) => drawn.items.filter((x) => ids.includes(x.key)),
    };
  },
  async find(model, ids) {
    const { ancestors } = await import("../../engine/proto/tree.js");
    const list = await screens(model);
    for (const id of ids) {
      if (!model.nodes[id]) continue;
      const up = [id, ...ancestors(model, id).map((x) => x?.id ?? x)];
      const index = list.findIndex((x) => up.includes(x.node.id));
      if (index >= 0) return { index };
    }
    return {};
  },
  changed: (a, b) => differing(a.nodes, b.nodes),
  playTip: N_("Play the prototype"),
  async play(app, doc, { index }) {
    const { openPlayer } = await import("../../proto/player/player.js");
    const start = (await screens(doc.office.model))[index]?.node;
    const ws = mounted.get(doc) || { app, model: () => doc.office.model, page: start?.page, selection: [] };
    openPlayer(ws, { start: start?.id });
    return null; // the player has its own controls
  },
};

// ---------------------------------------------------------------------------------------------- Scene
const scene = {
  async picture(app, doc, model, { time, maxPx, moving }) {
    if (!model.tracks?.length) return null;
    const [{ createExactRenderer }, { sceneTarget }] = await Promise.all([import("../../scene/frames.js"), import("../../scene/ai-runtime.js")]);
    const { store } = await sceneTarget(app);
    if (app.doc !== doc) return null;
    const scale = fit(model.width, model.height, moving ? Math.min(960, maxPx) : maxPx, 1);
    const renderer = scene.renderers.get(store) || createExactRenderer(store);
    scene.renderers.set(store, renderer);
    const source = await renderer.render(model, time, { scale, samples: moving ? 1 : 8 });
    return { source, width: model.width, height: model.height, index: 0, labels: [] };
  },
  renderers: new WeakMap(),
  span(app, doc, model) {
    const end = Math.max(0, ...Object.values(model.clips || {}).map((c) => c.start + c.dur));
    return end > 0 ? { from: 0, to: end, at: doc.office.view?.scene?.t || 0 } : null;
  },
  find(model, ids) {
    const c = ids.map((id) => model.clips?.[id]).find(Boolean);
    return c ? { time: c.start + Math.min(c.dur / 2, 1) } : {};
  },
  playTip: N_("Play the pictures. Open it in Scene to hear the sound."),
};

// ---------------------------------------------------------------------------------------------- World
const world = {
  async picture(app, doc, model, { index, time, maxPx, moving }) {
    const [{ sceneList }, { evaluateAt }] = await Promise.all([import("../../engine/world/tree.js"), import("../../engine/world/evaluate.js")]);
    const { worldFacts } = await import("../../scene/world-link.js");
    const scenes = sceneList(model);
    const cameras = scenes.flatMap((s) => {
      const f = worldFacts(model, s.id);
      return f.cameras.map((c) => ({ ...c, scene: s, main: c.id === f.camera, facts: f }));
    });
    if (!cameras.length) return null;
    const i = index < 0 ? Math.max(0, cameras.findIndex((c) => c.main)) : inside(index, cameras);
    const cam = cameras[i];
    const k = fit(cam.facts.w, cam.facts.h, moving ? 640 : Math.min(1280, maxPx), 1);
    const [width, height] = [Math.round(cam.facts.w * k), Math.round(cam.facts.h * k)];
    const size = { scene: cam.scene.id, camera: cam.id, width, height, samples: moving ? 1 : 8 };
    const ws = mounted.get(doc);
    let shot = null;
    try {
      // the renderer of the studio when it is there, otherwise the app's one offline renderer (released when idle)
      if (ws) shot = await ws.picture({ ...size, model: evaluateAt(model, time) });
      else {
        const { withRenderer } = await import("../../scene/world-frames.js");
        shot = await withRenderer(app.prefs?.worldRenderer || "auto", (r) => r.frame({ ...size, model, t: time }));
      }
    } catch {
      /* no graphics card for it: the simple picture below */
    }
    const rough = !shot;
    if (rough) {
      const { renderPreview } = await import("../../engine/world/preview.js");
      [shot] = (await renderPreview(evaluateAt(model, time), { ...size, width: Math.min(width, 640), height: Math.round((Math.min(width, 640) * height) / width) })).images;
    }
    const canvas = canvasOf(shot.width, shot.height);
    canvas.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(shot.data), shot.width, shot.height), 0, 0);
    return {
      source: canvas, width: cam.facts.w, height: cam.facts.h, index: i, what: t("Camera"),
      labels: cameras.map((c) => (scenes.length > 1 ? `${c.scene.name || c.scene.id} · ${c.name}` : c.name)),
      note: rough ? t("Simple picture: without shadows and reflections") : "",
    };
  },
  first: -1, // the camera of the scene, not simply the first one
  async span(app, doc, model) {
    const { isAnimated } = await import("../../engine/world/evaluate.js");
    if (!isAnimated(model)) return null;
    const { start = 0, end = 4 } = model.timeline || {};
    return { from: start, to: end, at: doc.office.view?.world?.time ?? start };
  },
  playTip: N_("Play the animation"),
};

// ---------------------------------------------------------------------------------------------- Sound
const HEAD = 26; // the bar numbers
const NAME = 110;
const WIDE = 540;
const TINTS = ["#7c6df2", "#0ea5a4", "#e0792b", "#d6457f", "#3b82f6", "#65a30d", "#c026d3", "#ca8a04"];
/** A color of the app as the canvas understands it: tokens can be mixtures or depend on the theme. */
function token(name, fallback) {
  const probe = Object.assign(document.createElement("i"), { hidden: true });
  probe.style.color = `var(${name}, ${fallback})`;
  document.body.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
}

/** A name that ends with "…" when it is too long for `w`. */
function label(g, s, x, y, w) {
  let text = String(s || "");
  while (text.length > 1 && g.measureText(text).width > w) text = `${text.replace(/…$/, "").slice(0, -1)}…`;
  g.fillText(text, x, y);
}

/** The empty sheet of a song view, in the colors of the app. */
function sheet(rows, maxPx) {
  const row = Math.max(26, Math.min(64, 300 / Math.max(1, rows))); // a few tracks fill the panel, too
  const height = HEAD + Math.max(1, rows) * row + 8;
  const k = fit(WIDE, height, maxPx, 3);
  const canvas = canvasOf(WIDE * k, height * k);
  const g = canvas.getContext("2d");
  g.scale(k, k);
  const look = { text: token("--of-text", "#222"), dim: token("--of-text-dim", "#666"), line: token("--of-border-soft", "#ddd") };
  for (const name of ["--of-bg", "--of-bg-raised"]) {
    g.fillStyle = token(name, "#fff");
    g.fillRect(0, 0, WIDE, height);
  }
  g.textBaseline = "middle";
  g.font = "600 14px system-ui, sans-serif";
  return { canvas, g, look, height, row };
}

const sound = {
  async picture(app, doc, model, { index, maxPx }) {
    const [M, P, V, T, { songLength }] = await Promise.all([import("../../engine/sound/model.js"), import("../../engine/sound/patterns.js"), import("../../engine/sound/validate.js"), import("../../engine/sound/time.js"), import("../../engine/sound/plan.js")]);
    // the tracks first, then every pattern with its pads; a beat begins with its pads
    const tracks = M.trackList(model).filter((x) => x.type !== "bus");
    const grids = Object.entries(model.patterns).flatMap(([id, p]) => {
      const clip = Object.values(model.clips).find((c) => c.pattern === id);
      return clip ? [{ id, p, inst: model.instruments[model.tracks[clip.track]?.inst], name: p.name || model.tracks[clip.track]?.name || id }] : [];
    });
    const labels = [t("All tracks"), ...grids.map((x) => x.name)];
    const i = index < 0 ? (model.start === "beat" && grids.length ? 1 : 0) : inside(index, labels);
    const common = { index: i, labels, what: t("View"), width: WIDE };
    const tint = (n, own) => (typeof own === "string" && /^#[0-9a-f]{6}$/i.test(own) ? own : TINTS[n % TINTS.length]);

    if (i) {
      const { p, inst } = grids[i - 1];
      const rows = P.rowsOf(inst, p).reverse();
      const n = P.stepsOf(p);
      const { canvas, g, look, height, row } = sheet(rows.length, maxPx);
      const w = (WIDE - NAME - 10) / n;
      const beat = Math.max(1, Math.round(T.PPQ / P.stepOf(p)));
      g.fillStyle = look.dim;
      for (let s = 0; s < n; s += beat) g.fillText(String(s / beat + 1), NAME + s * w + 4, HEAD / 2);
      rows.forEach((r, y) => {
        const top = HEAD + y * row;
        const hits = P.cells(p, r.note);
        g.fillStyle = look.text;
        g.globalAlpha = 1;
        label(g, r.name || String(r.note), 10, top + row / 2, NAME - 18);
        for (let s = 0; s < n; s++) {
          const hit = hits.get(s);
          g.fillStyle = hit ? tint(y) : look.dim;
          g.globalAlpha = hit ? 0.45 + (0.55 * (hit[1] || 96)) / 127 : Math.floor(s / beat) % 2 ? 0.1 : 0.18;
          g.beginPath();
          g.roundRect(NAME + s * w + 2, top + 3, Math.max(1, w - 4), row - 6, 4);
          g.fill();
        }
      });
      return { ...common, source: canvas, height };
    }

    const { canvas, g, look, height, row } = sheet(tracks.length, maxPx);
    const length = Math.max(1, songLength(model));
    const x = (frames) => NAME + (frames / length) * (WIDE - NAME - 10);
    const bars = Math.ceil(T.ticksToBars(model, T.framesToTicks(model, length)));
    const every = Math.max(1, Math.ceil(bars / 16));
    g.font = "12px system-ui, sans-serif";
    for (let b = 0; b < bars; b += every) {
      const at = x(T.ticksToFrames(model, T.barsToTicks(model, b)));
      g.fillStyle = look.line;
      g.fillRect(at, 0, 1, height);
      g.fillStyle = look.dim;
      g.fillText(String(b + 1), at + 4, HEAD / 2);
    }
    const boxes = new Map();
    tracks.forEach((track, n) => {
      const top = HEAD + n * row;
      g.globalAlpha = track.mute ? 0.45 : 1;
      g.font = "600 14px system-ui, sans-serif";
      g.fillStyle = look.text;
      label(g, track.name, 10, top + row / 2, NAME - 18);
      boxes.set(track.id, { x: 0, y: top, w: WIDE, h: row });
      for (const c of M.trackClips(model, track.id)) {
        const { start, end } = V.clipSpan(model, c);
        const box = { x: x(start), y: top + 5, w: Math.max(3, x(end) - x(start) - 2), h: row - 10 };
        boxes.set(c.id, box);
        g.globalAlpha = track.mute || c.mute ? 0.35 : 0.9;
        g.fillStyle = tint(n, c.color || track.color);
        g.beginPath();
        g.roundRect(box.x, box.y, box.w, box.h, 6);
        g.fill();
        g.fillStyle = "#fff";
        g.font = "600 12px system-ui, sans-serif";
        if (box.w > 40) label(g, c.name || model.patterns[c.pattern]?.name || model.sources[c.src]?.name || "", box.x + 7, top + row / 2, box.w - 12);
      }
    });
    return { ...common, source: canvas, height, marks: (ids) => ids.map((id) => boxes.get(id)).filter(Boolean), xOf: (s) => x(Math.min(length, s * model.rate)) };
  },
  first: -1,
  async span(app, doc, model) {
    const { songLength } = await import("../../engine/sound/plan.js");
    const to = songLength(model) / model.rate;
    return to > 0 ? { from: 0, to, at: 0 } : null;
  },
  changed: (a, b) => [...differing(a.clips, b.clips), ...differing(a.tracks, b.tracks)],
  playTip: N_("Play the song"),
  async play(app, doc, { at, onTime, onEnd }) {
    const model = doc.office.model;
    const [{ compilePlan }, { createSoundRuntime }] = await Promise.all([import("../../engine/sound/plan.js"), import("../../platform/sound/index.js")]);
    const plan = compilePlan(model);
    const ws = mounted.get(doc);
    const runtime = ws?.runtime || createSoundRuntime();
    if (ws) await ws.transport.start(Math.round(at * model.rate));
    else {
      await runtime.load(plan, async (id) => model.media[model.sources[id]?.media] || null);
      await runtime.start(Math.round(at * model.rate), { loop: null });
    }
    let raf = 0;
    const stop = () => {
      cancelAnimationFrame(raf);
      if (ws) ws.transport.stop();
      else runtime.stop(), runtime.dispose();
    };
    const tick = () => {
      const now = runtime.position();
      if (!runtime.playing || now >= plan.length) return stop(), onEnd();
      onTime(now / model.rate);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return { stop };
  },
};

/** Studios whose documents are design pages or websites: the panel draws them itself. */
export const PAGE_STUDIOS = ["vector", "pixel", "layout", "code"];
export const VIEWS = { office, proto, scene, world, sound };
const OFFICE = ["document", "sheet", "slides", "board"];

export function canvasView(doc) {
  const kind = doc?.office && !doc.pages?.[0]?.root?.children?.length ? doc.office.kind || "document" : null;
  return kind ? (OFFICE.includes(kind) ? office : Object.hasOwn(VIEWS, kind) ? VIEWS[kind] : null) : null;
}

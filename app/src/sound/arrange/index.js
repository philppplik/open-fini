// The timeline: tracks from top to bottom, time from left to right.
//
//   mountArrange(ws) → { el, destroy }       mountDetails(ws) → { el, show } (details.js)       COMMANDS (commands.js)
//
// How it is built: the scrolling is the browser's own, so touch, trackpads and scroll bars behave as everywhere. One
// canvas stays in place and shows the visible part (draw.js); it is drawn again when something changes or moves, not
// while a song plays, because the playhead is an element of its own. The heads of the tracks are elements (heads.js).
// What a canvas cannot tell a screen reader stands in a list of the clips of the current track (list.js), which also
// has the keyboard. Gestures (gestures.js) show their result as a draft model and become one undo step at the end.
//
// The parts share the object `tl` made here. Its positions `u` are units of the axis (ui/timeline/scale.js).
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { own, trackList } from "../../engine/sound/model.js";
import { barsToTicks } from "../../engine/sound/time.js";
import { songLength } from "../../engine/sound/plan.js";
import { finestStep, gridAt, makeAxis, snap, zoomAt } from "../../ui/timeline/scale.js";
import { typeOfName } from "../../platform/file-types.js";
import { isTooLarge } from "../../platform/common.js";
import { spanOf } from "./edits.js";
import { drawTimeline } from "./draw.js";
import { laneControl } from "./automation.js";
import { trackColors } from "./tracks.js";
import { waves } from "./wave.js";
import { mountHeads } from "./heads.js";
import { mountClipList } from "./list.js";
import { mountGestures } from "./gestures.js";

export { mountDetails } from "./details.js";
export { COMMANDS } from "./commands.js";

export const LANE_H = 64;
const SHOWN = ["tempo", "meter", "rate", "start", "chords", "sections", "markers", "clips", "patterns", "sources", "media", "designs", "curves"];
const DRAWN = ["name", "color", "mute", "ord", "type"];
const WIDEST = 16e6; // pixels; browsers cannot lay out much more

export function mountArrange(ws) {
  const view = ws.session.view;
  view.rowH ||= 60;
  view.lanes ||= {};
  const canvas = h("canvas.of-tl__canvas", { "aria-hidden": "true" });
  const head = h("div.of-tl__playhead", { "aria-hidden": "true" }, h("i"));
  const size = h("div.of-tl__size", canvas, head);
  const scroller = h("div.of-tl", { tabIndex: -1 }, size);
  const el = h("div.of-sound-arrange", scroller);
  const ctx = canvas.getContext("2d");
  let theme = null;
  let asked = 0;
  let items = null;

  const tl = {
    ws, el, scroller, canvas, size, view,
    axis: makeAxis(ws.model()),
    rows: [],
    strips: { loop: 14, ruler: 20, sections: 0, chords: 0 },
    top: 34,
    headW: 172,
    draft: null, // a model while something is dragged
    box: null, snapAt: null, dropRow: null, hover: null,
    current: null, // the clip that has the keyboard
    point: null, // { id: curve, tick }: the chosen point of a curve
    focused: false,
    scrub: null, // position of the playhead while it is dragged
    model: () => tl.draft || ws.model(),
    clips(track) {
      const m = tl.model();
      if (items?.clips !== m.clips || !samePlaces(items, m)) items = sortClips(m, tl.axis, items);
      return items.byTrack.get(track) || [];
    },
    xOf: (u) => tl.headW + u * view.zoom - scroller.scrollLeft,
    /** Where the pointer is: { x, y } in the window of the timeline, { u, down } in the song. */
    at(e) {
      const r = scroller.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      return { x, y, u: Math.max(0, (x - tl.headW + scroller.scrollLeft) / view.zoom), down: y - tl.top + scroller.scrollTop };
    },
    rowAt: (down) => tl.rows.find((r) => down >= r.y && down < r.y + r.h + (r.lane?.h || 0)) || null,
    step: (u) => (!ws.session.snap ? 0 : tl.axis.musical && view.grid ? view.grid : finestStep(ws.model(), tl.axis, u, view.zoom)),
    /** The nearest line of the grid, or an edge in `points` when that is closer. */
    snap(u, points = [], free = false) {
      if (free) return { u: Math.max(0, u), hit: null };
      const step = tl.step(u);
      const grid = gridAt(ws.model(), tl.axis, u, step);
      const near = snap(u, points, 8 / view.zoom);
      return near.hit !== null && (!step || Math.abs(near.hit - u) <= Math.abs(grid - u)) ? near : { u: Math.max(0, grid), hit: null };
    },
    draw() {
      asked ||= requestAnimationFrame(() => ((asked = 0), paint()));
    },
    layout,
    zoom(next, x = tl.headW + (scroller.clientWidth - tl.headW) / 2) {
      const [least, most] = zoomRange();
      const to = zoomAt({ zoom: view.zoom, scroll: scroller.scrollLeft }, Math.max(least, Math.min(most, next)), x - tl.headW);
      view.zoom = to.zoom;
      view.fitted = false;
      layout();
      scroller.scrollLeft = to.scroll;
      place();
    },
    fit() {
      view.zoom = fitZoom();
      view.fitted = true;
      layout();
      scroller.scrollLeft = 0;
      place();
    },
    fitSpan(a, b) {
      const room = scroller.clientWidth - tl.headW;
      const [least, most] = zoomRange();
      view.zoom = Math.max(least, Math.min(most, (room * 0.9) / Math.max(1, b - a)));
      view.fitted = false;
      layout();
      scroller.scrollLeft = a * view.zoom - room * 0.05;
    },
    /** Scrolls until a part of the song and a track can be seen. */
    reveal(from, to, track) {
      const room = scroller.clientWidth - tl.headW;
      const [a, b] = [from * view.zoom, to * view.zoom];
      if (a < scroller.scrollLeft || (b > scroller.scrollLeft + room && b - a < room)) scroller.scrollLeft = Math.max(0, a - 40);
      else if (a > scroller.scrollLeft + room - 20) scroller.scrollLeft = a - room / 2;
      const r = tl.rows.find((x) => x.id === track);
      if (!r) return;
      const free = scroller.clientHeight - tl.top;
      if (r.y < scroller.scrollTop) scroller.scrollTop = r.y;
      else if (r.y + r.h > scroller.scrollTop + free) scroller.scrollTop = r.y + r.h - free;
    },
    place,
    /** A small text field over the timeline, for names. */
    ask({ x, y, w = 140, value, label, done }) {
      const field = h("input.of-tl__ask", { type: "text", value, maxLength: 120, "aria-label": label, style: { left: `${Math.max(0, Math.min(x, el.clientWidth - w))}px`, top: `${y}px`, width: `${w}px` } });
      let over = false;
      const end = (keep) => {
        if (over) return;
        over = true;
        const name = field.value.trim();
        field.remove();
        if (keep && name && name !== value) done(name);
        tl.list?.focus();
      };
      field.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") end(true);
        else if (e.key === "Escape") end(false);
      });
      field.addEventListener("blur", () => end(true));
      el.append(field);
      field.focus();
      field.select();
    },
    /** Shows or hides the automation of a track; `control` picks what it shows. */
    lane(track, control) {
      const lanes = { ...view.lanes };
      if (lanes[track] && !control) delete lanes[track];
      else lanes[track] = control || `${track}/gain`;
      view.lanes = lanes;
      tl.point = null;
      update();
    },
  };
  ws.timeline = tl; // for the commands of this folder

  let ready = 0; // waveforms that came
  const picture = waves(ws, () => (ready++, tl.draw()));
  const pictures = new Map();
  const lengthU = () => {
    const m = ws.model();
    const end = tl.axis.fromFrames(songLength(m));
    const sections = Object.values(m.sections).reduce((n, s) => Math.max(n, tl.axis.fromTicks(s.at + s.len)), 0);
    return Math.max(end, sections, tl.axis.musical ? barsToTicks(m, 8) : m.rate * 60);
  };
  const fitZoom = () => Math.max(1e-7, (scroller.clientWidth - tl.headW - 24) / lengthU());
  const zoomRange = () => {
    const most = tl.axis.musical ? 8 : 2; // pixels for a tick, for a frame
    return [Math.min(most, fitZoom() * 0.5), Math.min(most, Math.max(fitZoom(), WIDEST / (lengthU() * 1.5)))];
  };

  function layout() {
    const w = scroller.clientWidth;
    if (!w) return; // hidden
    tl.headW = w < 560 ? 112 : 172;
    el.classList.toggle("is-narrow", w < 560);
    if (view.zoom === undefined || view.fitted) (view.zoom = fitZoom()), (view.fitted = true);
    const last = tl.rows.at(-1);
    const height = tl.top + (last ? last.y + last.h + (last.lane?.h || 0) : 0) + 64;
    const width = Math.min(WIDEST, Math.max(w, tl.headW + (view.fitted ? 0 : lengthU() * 1.25 * view.zoom)));
    size.style.width = `${width}px`;
    size.style.height = `${Math.max(scroller.clientHeight, height)}px`;
    el.style.setProperty("--head", `${tl.headW}px`);
    el.style.setProperty("--top", `${tl.top}px`);
    place();
    tl.draw();
  }

  function update() {
    const m = ws.model();
    tl.axis = makeAxis(m);
    let y = 0;
    tl.rows = trackList(m).map((track) => {
      const control = view.lanes[track.id] ? laneControl(m, track.id, view.lanes[track.id]) : null;
      const r = { id: track.id, track, y, h: view.rowH, lane: control ? { h: LANE_H, control } : null };
      y += r.h + (r.lane?.h || 0);
      return r;
    });
    tl.strips.sections = Object.keys(m.sections).length ? 20 : 0;
    tl.strips.chords = m.chords.length ? 16 : 0;
    tl.top = tl.strips.loop + tl.strips.ruler + tl.strips.sections + tl.strips.chords;
    if (tl.current && !own(m.clips, tl.current)) tl.current = ws.session.clips[0] || null;
    if (tl.point && !m.curves[tl.point.id]?.some(([tick]) => tick === tl.point.tick)) tl.point = null;
    for (const id of pictures.keys()) if (!own(m.tracks, id)) pictures.delete(id);
    heads.update();
    tl.list.update();
    layout();
  }

  function readTheme() {
    const s = getComputedStyle(el);
    const c = (name) => s.getPropertyValue(`--of-${name}`).trim();
    const mix = (color, share) => `color-mix(in srgb, ${color} ${share}%, transparent)`;
    const font = s.fontFamily;
    return {
      back: c("bg-app"), bar: c("bg-bar"), panel: c("bg-panel"), text: c("text"), dim: c("text-dim"), line: c("border"), beat: c("border-soft"), fine: mix(c("border-soft"), 55),
      accent: c("accent"), onAccent: c("on-accent"), off: mix(c("text-dim"), 45), loopFill: mix(c("accent"), 9), boxFill: mix(c("accent"), 16), selectedRow: mix(c("accent"), 7), lane: mix(c("bg-input"), 60), marker: "#d2a126",
      onClip: "#101114", sections: ["#5b8def", "#e0803a", "#3fa66b", "#c95fc0", "#d2a126", "#28a3b3"],
      small: `11px ${font}`, smallBold: `600 11px ${font}`, missing: t("Sound not found"),
    };
  }

  function paint() {
    const [w, height] = [scroller.clientWidth, scroller.clientHeight];
    if (!w || !height) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(height * dpr)) {
      [canvas.width, canvas.height] = [Math.round(w * dpr), Math.round(height * dpr)];
      [canvas.style.width, canvas.style.height] = [`${w}px`, `${height}px`];
    }
    theme ||= readTheme();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const m = tl.model();
    drawTimeline(ctx, {
      w, h: height, headW: tl.headW, top: tl.top, strips: tl.strips, scrollX: scroller.scrollLeft, scrollY: scroller.scrollTop, zoom: view.zoom, axis: tl.axis, model: m, rows: tl.rows, clipsOf: tl.clips, colors: trackColors(m), theme,
      session: ws.session, current: tl.current, focused: tl.focused, hover: tl.hover, point: tl.point, peaks: picture.of, waves: ready, pictures, dpr, names: (c) => clipName(m, c), snapAt: tl.snapAt, box: tl.box, dropRow: tl.dropRow,
    });
  }

  function place() {
    const u = tl.scrub ?? tl.axis.fromFrames(ws.transport.position());
    head.style.transform = `translateX(${tl.headW + u * view.zoom}px)`;
    return u;
  }
  let last = {};
  /** Whether an edit changes anything that is seen here: a fader that moves does not. */
  function seen(m) {
    const before = last;
    last = m;
    if (SHOWN.some((k) => m[k] !== before[k])) return true;
    if (Object.keys(view.lanes).length && (m.tracks !== before.tracks || m.effects !== before.effects)) return true;
    const ids = Object.keys(m.tracks);
    return ids.length !== Object.keys(before.tracks).length || ids.some((id) => m.tracks[id] !== before.tracks[id] && DRAWN.some((k) => m.tracks[id][k] !== before.tracks[id]?.[k]));
  }
  let away = false; // the person looks somewhere else while the song plays
  function frame() {
    const u = place();
    heads.levels();
    if (away || tl.draft || tl.scrub !== null || view.follow === false) return;
    const x = u * view.zoom - scroller.scrollLeft;
    const room = scroller.clientWidth - tl.headW;
    if (x < 0 || x > room - 24) scroller.scrollLeft = Math.max(0, u * view.zoom - 40);
  }

  const heads = mountHeads(tl);
  tl.list = mountClipList(tl);
  const gestures = mountGestures(tl);
  size.append(heads.corner, heads.el, tl.list.el);

  scroller.addEventListener("scroll", () => tl.draw(), { passive: true });
  scroller.addEventListener("wheel", (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      tl.zoom(view.zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006), tl.at(e).x);
    } else if (e.altKey) {
      e.preventDefault();
      tl.rowHeight(view.rowH - Math.sign(e.deltaY) * 8);
    } else if (ws.transport.playing && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) away = true;
  }, { passive: false });
  // files from the desktop: the line shows where they start, a marked row that they go onto that track
  const holdsFiles = (e) => !ws.readOnly && [...(e.dataTransfer?.types || [])].includes("Files");
  const target = (e) => {
    const p = tl.at(e);
    const row = tl.rowAt(p.down);
    return { u: tl.snap(p.u, [], e.altKey).u, track: row?.track.type === "audio" ? row.id : null };
  };
  const dropEnd = () => ((tl.snapAt = tl.dropRow = null), tl.draw());
  // the page says "Drop to open" over everything else; here it would hide the place
  for (const type of ["dragenter", "dragleave"]) el.addEventListener(type, (e) => holdsFiles(e) && (e.stopPropagation(), type === "dragleave" && !el.contains(e.relatedTarget) && dropEnd()));
  el.addEventListener("dragover", (e) => {
    if (!holdsFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    ({ u: tl.snapAt, track: tl.dropRow } = target(e));
    tl.draw();
  });
  el.addEventListener("drop", (e) => {
    if (!holdsFiles(e)) return;
    const { u, track } = target(e);
    dropEnd();
    const list = [...e.dataTransfer.files];
    if (!list.length || !list.every((f) => typeOfName(f.name)?.kind === "audio")) return; // opens like anywhere else
    e.preventDefault();
    Promise.all(list.map(async (f) => ({ name: f.name, size: f.size, mime: f.type, bytes: isTooLarge(f.name, f.size) ? null : new Uint8Array(await f.arrayBuffer()) })))
      .then(async (files) => (await import("../import.js")).importInto(ws, files, { at: tl.axis.toTicks(u), track }))
      .catch((err) => ws.app.toast(err.message, "danger", 6000));
  });
  tl.rowHeight = (px) => {
    view.rowH = Math.max(28, Math.min(160, px));
    update();
  };

  const resized = new ResizeObserver(layout);
  resized.observe(scroller);
  const themed = new MutationObserver(() => ((theme = null), tl.draw()));
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  const offs = [
    ws.on("model", () => seen(ws.model()) && update()),
    ws.on("session", (changes) => {
      if (changes?.clips?.length && !changes.clips.includes(tl.current)) tl.current = changes.clips.at(-1);
      heads.update();
      tl.list.update();
      tl.draw();
    }),
    ws.on("frame", frame),
    ws.on("transport", () => ((away = false), place(), heads.levels())),
  ];
  seen(ws.model());
  update();
  return {
    el,
    destroy() {
      resized.disconnect();
      themed.disconnect();
      gestures.destroy();
      cancelAnimationFrame(asked);
      offs.forEach((off) => off());
    },
  };
}

export const clipName = (m, c) => c.name || m.patterns[c.pattern]?.name || m.sources[c.src]?.name || m.designs[c.design]?.name || "";

const samePlaces = (a, m) => ["tempo", "sources", "start", "rate"].every((k) => a[k] === m[k]);

/** The clips of each track in order, with their place on the axis. Places of clips that did not change are kept. */
function sortClips(m, axis, old) {
  const known = old && samePlaces(old, m) ? old.known : new WeakMap();
  const byTrack = new Map();
  for (const [id, c] of Object.entries(m.clips)) {
    let it = known.get(c);
    if (!it) {
      const [from, to] = spanOf(m, axis, c);
      known.set(c, (it = { id, c, from, to }));
    } else if (it.id !== id) it = { ...it, id };
    const list = byTrack.get(c.track);
    if (list) list.push(it);
    else byTrack.set(c.track, [it]);
  }
  for (const [id, list] of byTrack) {
    list.sort((a, b) => a.from - b.from);
    const was = old?.byTrack.get(id);
    if (was?.length === list.length && was.every((x, i) => x === list[i])) byTrack.set(id, was); // the same list: its picture stays
  }
  return { clips: m.clips, tempo: m.tempo, sources: m.sources, start: m.start, rate: m.rate, known, byTrack };
}

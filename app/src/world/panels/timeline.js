// The timeline strip of the World Studio (docs/world-studio.md ▸ Animation): one row of controls (play, time, auto-key,
// ready-made motion, graph editor) over the Scene Studio's keyframe rows (scene/timeline.js) with one row per animated
// object. The graph editor (scene/graph.js) takes the place of the rows on demand. Loaded by world/animation.js when
// it is first needed.
//
//   createWorldTimeline(ws, animation) → { el, render(), draw(), destroy() }
//     render() after a change of the scene or the options; draw() when only the playhead or the selection moved
// Every edit goes through `commitSeq`: the difference between two sequences becomes one operation (world/anim-adapter.js).
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { markContext, openContextMenu, registerContextProvider } from "../../ui/context-menu/index.js";
import { promptDialog } from "../../ui/dialogs.js";
import { createTimeline } from "../../scene/timeline.js";
import * as KO from "../../scene/keyops.js";
import { timecode, parseTime } from "../../scene/model.js";
import { EASING_PRESETS, valueAt } from "../../scene/keyframes.js";
import { EASE_LABEL } from "../../scene/ease-labels.js";
import { animatedTargets, isAnimated } from "../../engine/world/evaluate.js";
import { unkeyAt } from "../../engine/world/anim-presets.js";
import { sequenceOf, sequenceOps, PROPS } from "../anim-adapter.js";
import { NODE_TYPES } from "./outliner.js";

const LABELS = { "Move Keyframes": N_("Move keys"), "Scale Keyframes": N_("Scale keys"), "Move Marker": N_("Move marker"), "Delete Keyframes": N_("Delete keys"), Easing: N_("Easing"), "Add Keyframe": N_("Set key"), "Paste Keyframes": N_("Paste keys") };
const MANY = 60; // with more animated objects only the selected ones are listed
const MAIN_EASES = ["linear", "easyEase", "easyEaseIn", "easyEaseOut", "hold"];
let clipboard = null; // copied keys, shared by all scenes

export function createWorldTimeline(ws, anim) {
  const app = ws.app;
  const other = new Set(); // selected rows that are no objects: materials and environments
  let showAll = false;
  let graph = null; // the graph editor while it shows
  let cache = null; // [model, scene, filter key, sequence]
  let raf = 0;

  // ------------------------------------------------------------------------------------------- data
  const model = () => ws.project.model;
  const targets = () => animatedTargets(model()).filter((x) => x.kind !== "node" || x.entry.scene === ws.scene);
  function seq() {
    const m = model();
    const few = showAll || targets().length <= MANY;
    const key = few ? "" : ws.selection.join();
    if (!cache || cache[0] !== m || cache[1] !== ws.scene || cache[2] !== key || cache[3] !== few) cache = [m, ws.scene, key, few, sequenceOf(m, ws.scene, { only: few ? null : new Set([...ws.selection, ...other]) })];
    return cache[4];
  }
  const S = {
    get t() {
      return anim.time;
    },
    get sel() {
      return new Set([...ws.selection, ...other]);
    },
    keys: [],
    twirl: new Set(),
    heights: {},
    tool: "select",
    snap: true,
    zoom: 150,
    scrollX: 0,
    scrollY: 0,
  };

  const ui = {
    state: S,
    seqModel: seq,
    commitSeq(label, next) {
      const ops = sequenceOps(seq(), next);
      return ops.length ? ws.apply({ op: "batch", ops }, t(LABELS[label] || "Easing"), { raw: true }) : null;
    },
    select(ids, { add = false, keepKeys = false } = {}) {
      const nodes = ids.filter((id) => model().nodes[id]);
      if (!add) other.clear();
      for (const id of ids) if (!nodes.includes(id)) other.add(id);
      if (!keepKeys) S.keys = [];
      if (nodes.length || !add) ws.select(nodes, { add });
      draw();
    },
    /** The rows whose curves the graph editor shows. */
    selection() {
      const clips = seq().clips;
      const ids = [ws.active, ...ws.selection, ...other].filter((id) => clips[id]);
      return ids.length ? ids : Object.keys(clips).slice(0, 1);
    },
    selectKeys(keys) {
      const had = S.keys.length > 0;
      S.keys = keys;
      if (had !== keys.length > 0) renderBar();
      draw();
    },
    seek: (at, o) => anim.seek(at, o),
    requestDraw: draw,
    focus: () => (graph ? graph.el : body).focus({ preventScroll: true }),
    toast: (text) => app.toast(text, "primary", 4000),
    prompt: (label, value) => promptDialog({ title: label, value }),
    goKeyframe(dir, { id, path }) {
      const times = KO.keyTimesOf(seq().clips[id], path).filter((x) => (x - S.t) * dir > 0.5 / seq().fps);
      if (times.length) anim.seek(dir > 0 ? times[0] : times.at(-1));
    },
    toggleKeyAt(id, path, at = S.t) {
      const m = seq();
      const track = m.clips[id]?.entry.anim?.[path];
      if (!track) return;
      const near = track.kf.find((k) => Math.abs(k.t - at) < 0.5 / m.fps);
      ui.commitSeq("Add Keyframe", near ? PROPS.editKeyframes(m, id, path, (k) => unkeyAt(k, near.t) ?? valueAt(k, near.t)) : PROPS.setKeyframe(m, id, path, at, valueAt(track, at)));
    },
    openGraph(id) {
      ui.select([id], { keepKeys: true });
      if (!graph) toggleGraph();
    },
    graphText: {
      none: N_("Select an animated object."),
      noKeys: N_("This object has no keys. Use the diamond beside a property in Properties to set one."),
      noNumbers: N_("This object has no animated numbers."),
      noClip: N_("Select an animated object to see its curves."),
    },
    objects: {
      markers: true,
      contexts: { key: "world-tl-key", prop: "world-tl-prop", object: "world-tl-object", ruler: "world-tl-ruler", marker: "world-tl-marker", space: "world-tl-space" },
      key: (r) => `${r.tk.id}${r.tk.name}${+S.twirl.has(r.tk.id)}${+S.sel.has(r.tk.id)}`,
      head(m, r, hbtn) {
        const open = S.twirl.has(r.tk.id);
        const name = h("button.of-world-tl__name", { type: "button", "aria-pressed": String(S.sel.has(r.tk.id)), title: t(NODE_TYPES[r.tk.type] || (r.tk.type === "material" ? "Material" : "Environment")), onclick: (e) => ui.select([r.tk.id], { add: e.shiftKey || e.ctrlKey || e.metaKey, keepKeys: true }) }, r.tk.name);
        const twirl = hbtn(open ? "chevron-down" : "chevron-right", t("Show the properties"), open, () => rows.toggleTwirl([r.tk.id]));
        twirl.setAttribute("aria-expanded", String(open));
        twirl.removeAttribute("aria-pressed");
        const el = h("div.of-scene-tl__head", { style: `height:${r.h}px`, "data-selected": String(S.sel.has(r.tk.id)) }, twirl, name);
        return markContext(el, "world-tl-object", { ui: menuUi, clip: r.tk.id, t: S.t });
      },
    },
  };

  // ------------------------------------------------------------------------------------------- keys
  function editKeys(label, fn) {
    if (!S.keys.length) return ws.announce(t("Select keys first."));
    const next = fn(seq(), S.keys);
    return next === seq() ? null : ui.commitSeq(label, next);
  }
  const ease = (preset) => editKeys("Easing", (m, keys) => KO.easeKeys(m, keys, preset));
  const removeKeys = () => editKeys("Delete Keyframes", KO.deleteKeys) && ui.selectKeys([]);
  const copy = () => S.keys.length && (clipboard = KO.copyKeySel(seq(), S.keys));
  function paste(at = S.t) {
    const m = seq();
    const id = ui.selection()[0];
    if (!clipboard?.items.length || !id) return;
    const r = KO.pasteKeySel(m, id, clipboard, at);
    if (r.model !== m && ui.commitSeq("Paste Keyframes", r.model)) ui.selectKeys(r.sel);
  }
  const allKeys = () => ui.selectKeys(Object.values(seq().clips).flatMap((c) => KO.keysOfClip(c)));
  function nudge(dt) {
    const r = KO.retimeKeys(seq(), S.keys, { dt });
    if (r.model !== seq() && ui.commitSeq("Move Keyframes", r.model)) ui.selectKeys(r.sel);
  }
  const easeItems = () => [
    ...MAIN_EASES.map((n) => ({ label: t(EASE_LABEL[n]), shortcut: { easyEase: "F9", easyEaseIn: "Shift+F9" }[n], run: () => ease(n) })),
    "-",
    { label: t("More easings"), items: EASING_PRESETS.filter((n) => !MAIN_EASES.includes(n)).map((n) => ({ label: t(EASE_LABEL[n]), run: () => ease(n) })) },
  ];

  // ------------------------------------------------------------------------------------------- context menus
  const markers = (fn, label) => ws.apply({ op: "timeline.update", set: { markers: fn(model().timeline.markers || []) } }, label, { raw: true });
  const menuUi = {
    items(kind, d) {
      const ro = ws.readOnly;
      if (kind === "world-tl-key")
        return [...easeItems(), "-", { label: t("Copy"), icon: "copy", shortcut: "Mod+C", run: copy }, { label: t("Delete"), icon: "trash", shortcut: "Delete", disabled: ro, run: removeKeys }, "-", { label: t("Go to key"), run: () => anim.seek(Math.min(...S.keys.map((k) => k.t))) }, { label: t("Edit in the graph editor"), icon: "bezier2", run: () => ui.openGraph(d.clip) }];
      if (kind === "world-tl-marker") {
        const k = seq().markers.find((x) => x.id === d.marker);
        const i = seq().markers.indexOf(k);
        if (!k) return [];
        return [
          { label: t("Go to marker"), run: () => anim.seek(k.t) },
          { label: t("Rename…"), disabled: ro, run: async () => {
            const name = await promptDialog({ title: t("Name of the marker"), value: k.name || "" });
            if (name?.trim()) markers((l) => l.map((x, j) => (j === i ? { ...x, name: name.trim().slice(0, 200) } : x)), t("Rename marker"));
          } },
          { label: t("Delete"), icon: "trash", disabled: ro, run: () => markers((l) => l.filter((_, j) => j !== i), t("Delete marker")) },
        ];
      }
      const here = [
        { label: t("Add marker here"), disabled: ro, run: () => anim.addMarker(d.t) },
        { label: t("Cut to camera"), icon: "camera-reels", disabled: ro || !anim.cameras().length, items: anim.cameras().slice(0, 30).map((c) => ({ label: model().nodes[c].name || c, run: () => anim.cut(c, d.t) })) },
        "-",
        { label: t("Start the range here"), disabled: ro, run: () => anim.setRange({ start: d.t }) },
        { label: t("End the range here"), disabled: ro, run: () => anim.setRange({ end: d.t }) },
      ];
      if (kind === "world-tl-ruler") return here;
      const c = seq().clips[d.clip];
      if (kind === "world-tl-prop" && c && d.path)
        return [
          { label: t("Set or remove a key here"), disabled: ro, run: () => ui.toggleKeyAt(d.clip, d.path) },
          { label: t("Select all keys"), run: () => ui.selectKeys(KO.keysOfClip(c, d.path)) },
          { label: t("Remove animation"), disabled: ro, run: () => ui.commitSeq("Delete Keyframes", KO.toggleAnimation(seq(), d.clip, d.path, S.t)) },
          "-",
          { label: t("Edit in the graph editor"), icon: "bezier2", run: () => ui.openGraph(d.clip) },
        ];
      return [...(c ? [{ label: t("Select all keys"), run: () => ui.selectKeys(KO.keysOfClip(c)) }] : []), { label: t("Paste"), icon: "clipboard", shortcut: "Mod+V", disabled: ro || !clipboard, run: () => paste(d.t) }, "-", ...here];
    },
  };
  // scene/timeline.js marks its canvas with { ui }: the shared editor's `ui` answers for the menus as well
  ui.items = menuUi.items;
  registerMenus();

  // ------------------------------------------------------------------------------------------- controls
  const btn = (icon, label, run, extra = {}) => h("button.of-world__btn", { type: "button", title: label, "aria-label": label, onclick: run, ...extra }, h("sl-icon", icon.startsWith("of:") ? { library: "of", name: icon.slice(3) } : { name: icon }));
  const menuAt = (b, items) => {
    const r = b.getBoundingClientRect();
    openContextMenu(app, { kind: "world-menu", x: r.left, y: r.bottom, base: items });
  };
  const field = (label, commit) => {
    const f = h("input.of-world__step.of-world-tl__time", { type: "text", "aria-label": label, title: label, spellcheck: false });
    f.addEventListener("change", () => {
      const v = parseTime(seq(), f.value);
      if (Number.isFinite(v)) commit(v);
      draw();
    });
    f.addEventListener("focus", () => f.select());
    f.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") f.blur();
    });
    return f;
  };
  const time = field(t("Time (hours:minutes:seconds:frames, or seconds)"), (v) => anim.seek(v));
  const end = field(t("End of the animation"), (v) => anim.setRange({ end: v }));
  const playIcon = h("sl-icon", { name: "anim-play", library: "of" });
  const play = h("button.of-world__btn.is-primary", { type: "button", onclick: () => anim.toggle() }, playIcon);
  const bar = h("div.of-world-tl__bar", { role: "toolbar", "aria-label": t("Animation") });
  function renderBar() {
    const ro = ws.readOnly;
    const at = bar.contains(document.activeElement) ? [...bar.children].indexOf(document.activeElement) : -1;
    const many = targets().length > MANY;
    const auto = h("button.of-world__btn.is-text.of-world-tl__auto", { type: "button", "aria-pressed": String(anim.auto), disabled: ro, title: t("While this is on, every change sets a key at the playhead"), onclick: () => anim.setAuto(!anim.auto) }, h("sl-icon", { name: "anim-auto", library: "of" }), t("Auto-key"));
    if (anim.auto) auto.classList.add("is-on");
    bar.replaceChildren(
      ...[
        btn("of:anim-start", t("To the start (Home)"), () => anim.goEnd(-1)),
        btn("chevron-left", t("Previous key (Shift+J)"), () => anim.goKey(-1)),
        play,
        btn("chevron-right", t("Next key (Shift+K)"), () => anim.goKey(1)),
        time,
        h("span", { "aria-hidden": "true" }, "/"),
        end,
        h("button.of-world__btn.is-text", { type: "button", disabled: ro, title: t("Set keys for location, rotation and scale (I)"), "aria-label": t("Set key"), onclick: () => anim.keySelection() }, h("sl-icon", { name: "diamond" }), h("span.of-world-tl__short", t("Set key"))),
        auto,
        h("button.of-world__btn.is-text", { type: "button", "aria-haspopup": "menu", disabled: ro, title: t("Ready-made motion, markers and cameras"), onclick: (e) => menuAt(e.currentTarget, ["world.anim.turntable", "world.anim.orbit", "world.anim.dolly", "world.anim.followPath", "world.anim.lookAt", "-", "world.anim.cut", "world.anim.marker", "-", "world.anim.clear"]) }, t("Animate"), h("sl-icon.of-world__caret", { name: "chevron-down" })),
        S.keys.length && !graph ? h("button.of-world__btn.is-text", { type: "button", "aria-haspopup": "menu", disabled: ro, onclick: (e) => menuAt(e.currentTarget, easeItems()) }, t("Easing"), h("sl-icon.of-world__caret", { name: "chevron-down" })) : null,
        h("div.of-world__spacer"),
        many ? h("button.of-world__btn.is-text", { type: "button", "aria-pressed": String(showAll), onclick: () => ((showAll = !showAll), renderBar(), draw()) }, showAll ? t("All objects") : t("Selected objects")) : null,
        (() => {
          const g = btn("bezier2", t("Graph editor: shape the curves"), toggleGraph, { "aria-pressed": String(!!graph) });
          if (graph) g.classList.add("is-on");
          return g;
        })(),
        btn("x-lg", t("Close the timeline"), () => anim.setOpen(false)),
      ].filter(Boolean),
    );
    if (at >= 0) bar.children[Math.min(at, bar.children.length - 1)]?.focus();
  }

  // ------------------------------------------------------------------------------------------- body
  const rows = createTimeline(ui);
  const hint = h("p.of-world-tl__hint");
  const body = h("div.of-world-tl__body", { tabIndex: 0, role: "slider", "aria-label": t("Playhead"), "aria-describedby": "of-world-tl-help" }, rows.el);
  const help = h("span.of-sr-only", { id: "of-world-tl-help" }, t("Left and right arrows move by a frame, with Shift by ten. Shift+J and Shift+K go to the previous and next key. Space plays."));
  const grip = h("div.of-world-tl__grip", { "aria-hidden": "true" });
  const area = h("div.of-world-tl__area", body, hint);
  const el = h("div.of-world-tl", { role: "region", "aria-label": t("Timeline") }, grip, bar, area, help);
  let height = 0; // chosen by dragging; 0 = as much as the rows need
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const from = area.getBoundingClientRect().height + e.clientY;
    grip.onpointermove = (ev) => ((height = Math.max(64, Math.min(520, from - ev.clientY))), draw());
    grip.onpointerup = grip.onpointercancel = () => (grip.onpointermove = null);
  });

  async function toggleGraph() {
    if (graph) {
      graph.destroy();
      graph.el.remove();
      graph = null;
      body.hidden = false;
      renderBar();
      draw();
      return body.focus({ preventScroll: true });
    }
    const { createGraphEditor } = await import("../../scene/graph.js");
    if (graph) return null;
    graph = createGraphEditor(ui);
    body.hidden = true;
    area.append(graph.el);
    renderBar();
    paint();
    graph.fit();
    return graph.el.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------------------------------- keyboard
  el.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const onControl = e.target.closest("button, input, select");
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const frame = 1 / seq().fps;
    let done = true;
    if (k === " " && !onControl) anim.toggle();
    else if (e.shiftKey && !mod && (k === "j" || k === "k")) anim.goKey(k === "j" ? -1 : 1);
    else if (onControl || graph?.el.contains(e.target)) done = false;
    else if (k === "ArrowLeft" || k === "ArrowRight") {
      const n = (k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1);
      if (e.altKey && S.keys.length) nudge(n * frame);
      else anim.step(n);
    } else if (k === "Home" || k === "End") anim.goEnd(k === "Home" ? -1 : 1);
    else if (k === "Delete" || k === "Backspace") removeKeys();
    else if (mod && k === "c") copy();
    else if (mod && k === "v") paste();
    else if (mod && k === "a") allKeys();
    else if (k === "F9") ease(e.shiftKey ? (mod ? "easyEaseOut" : "easyEaseIn") : "easyEase");
    else if (mod || e.altKey) done = false;
    else if (k === "u") rows.toggleTwirl(ui.selection());
    else if (k === "f") rows.fit();
    else if (k === "m") anim.addMarker();
    else if (k === "i") anim.keySelection();
    else done = false;
    if (!done) return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ------------------------------------------------------------------------------------------- drawing
  let fitted = false;
  function draw() {
    if (!raf) raf = requestAnimationFrame(paint);
  }
  function paint() {
    cancelAnimationFrame(raf);
    raf = 0;
    const m = seq();
    const [a, b] = m.span;
    const at = timecode(m, S.t);
    if (document.activeElement !== time) time.value = at;
    if (document.activeElement !== end) end.value = timecode(m, b);
    const name = anim.playing ? t("Pause (Space)") : t("Play (Space)");
    if (play.title !== name) {
      play.title = name;
      play.setAttribute("aria-label", name);
      playIcon.name = anim.playing ? "anim-pause" : "anim-play";
    }
    if (!anim.playing) {
      const fps = m.fps;
      for (const [key, v] of Object.entries({ valuemin: Math.round(a * fps), valuemax: Math.round(b * fps), valuenow: Math.round(S.t * fps), valuetext: t("Frame {n} of {end}", { n: Math.round(S.t * fps), end: Math.round(b * fps) }) })) body.setAttribute(`aria-${key}`, String(v));
    }
    hint.hidden = m.tracks.length > 0 || !!graph;
    if (!hint.hidden) hint.textContent = isAnimated(ws.project.model) ? t("A material moves here; Play shows it. The length of the animation is the length of its loop.") : t("No keys yet. Move the playhead, then use the diamond beside a property, press I, or turn on Auto-key.");
    let need = 38 + 8 + (hint.hidden ? 0 : hint.offsetHeight); // ruler and scroll bar
    for (const k of m.tracks) need += 24 + (S.twirl.has(k.id) ? PROPS.animatedPaths(m.clips[k.id]).length * 22 : 0);
    area.style.height = `${height || (graph ? 240 : Math.min(190, need))}px`;
    if (graph) return graph.draw();
    if (!fitted && body.clientWidth) {
      rows.draw();
      rows.fit();
      fitted = true;
    }
    if (anim.playing) rows.reveal(S.t);
    return rows.draw();
  }

  return {
    el,
    draw,
    render() {
      const clips = seq().clips;
      S.keys = S.keys.filter((k) => clips[k.id]?.entry.anim?.[k.path]?.kf.some((q) => Math.abs(q.t - k.t) < 1e-4));
      renderBar();
      draw();
    },
    destroy() {
      cancelAnimationFrame(raf);
      rows.destroy();
      graph?.destroy();
    },
  };
}

let registered = false;
function registerMenus() {
  if (registered) return;
  registered = true;
  registerContextProvider({
    id: "world.timeline",
    priority: 60,
    matches: (c) => typeof c.kind === "string" && c.kind.startsWith("world-tl-") && !!c.data?.ui,
    items: (c) => c.data.ui.items(c.kind, c.data),
  });
}

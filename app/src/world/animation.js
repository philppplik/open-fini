// Time and keys of one World workspace (docs/world-studio.md ▸ Animation): the playhead, playback, the key buttons,
// auto-key, markers, camera cuts and ready-made motion. The timeline strip itself (world/panels/timeline.js) loads
// when it is first needed: the scene moves, auto-key is on, the Animation workspace is open or the user asks for it.
//
//   createAnimation(ws, { state, strip, showing(), moved(how) }) → animation
//     strip      the empty element under the viewport the timeline goes into
//     showing()  true while the Animation workspace is active
//     moved(how) the playhead moved: "play" | "scrub" | "rest"
//
//   time / seek(t, { scrub }) / step(frames) / goKey(±1) / goEnd(±1)
//   playing / play() / pause() / toggle() / moving        `moving`: playing or scrubbing
//   range { start, end, fps, loop } / setRange(o)
//   auto / setAuto(on)                                    auto-key
//   keyState(kind, entry, paths) → "none" | "anim" | "key" / toggleKey(kind, id, paths) / keySelection(what?)
//   clear() / addMarker() / cut(cameraId?) / cameras()
//   turntable() / orbit() / dolly() / followPath() / lookAt()
//   open / setOpen(on) / changed() / selectionChanged() / destroy()
// Invariants: time, auto-key and the strip are view state, never saved and never an undo step; every key is one.
// Playback follows the clock and skips frames when a frame takes too long; nothing plays by itself.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { animatedTargets, findTarget, isAnimated, isAnimatable, readPath, setOps } from "../engine/world/evaluate.js";
import * as P from "../engine/world/anim-presets.js";
import { boundsOf, sceneBounds } from "./geometry.js";
import { groupLabel } from "./anim-adapter.js";

const TRANSFORM = ["xf.p", "xf.r", "xf.s"];
const axes = (p) => [0, 1, 2].map((c) => `${p}.${c}`);

export function createAnimation(ws, { state, strip, showing, moved }) {
  const source = () => ws.project.model;
  const find = (id) => findTarget(source(), id);
  let playing = false;
  let scrubbing = false;
  let raf = 0;
  let panel = null; // world/panels/timeline.js, once loaded
  let loading = false;

  const range = () => {
    const tl = source().timeline || {};
    const start = tl.start ?? 0;
    return { start, end: Math.max(start, tl.end ?? 4), fps: tl.fps || 30, loop: tl.loop !== false };
  };
  const snap = (v) => Math.max(0, Math.round(v * range().fps) / range().fps);
  const half = () => 0.5 / range().fps;
  const keyAtTime = (track, at = state.time) => track?.kf?.find((k) => Math.abs(k.t - at) < half());
  const tellTime = () => ws.announce(t("Frame {n}", { n: Math.round(state.time * range().fps) }));

  // ------------------------------------------------------------------------------------------- playback
  function tick(from, t0) {
    raf = requestAnimationFrame((now) => {
      if (!playing) return;
      const { start, end, fps, loop } = range();
      const frames = Math.max(1, Math.round((end - start) * fps));
      // the last frame repeats the first one of a loop, so a loop leaves it out
      let f = Math.round((from - start) * fps) + Math.max(0, Math.floor(((now - t0) / 1000) * fps));
      if (f >= frames) {
        if (!loop) {
          state.time = end;
          return api.pause();
        }
        f %= frames;
      }
      const at = start + f / fps;
      if (at !== state.time) {
        state.time = at;
        moved("play");
        panel?.draw();
      }
      tick(from, t0);
    });
  }

  // ------------------------------------------------------------------------------------------- the strip
  const wanted = () => !!state.autoKey || (state.timeline ?? (isAnimated(source()) || (source().timeline?.markers || []).length > 0 || showing()));
  function sync() {
    const on = wanted();
    if (strip.hidden === on) {
      strip.hidden = !on;
      ws.app.emit("commands");
    }
    ws.stage.classList.toggle("is-autokey", !!state.autoKey);
    if (!on) return;
    if (panel) return panel.render();
    if (loading) return;
    loading = true;
    import("./panels/timeline.js").then(
      ({ createWorldTimeline }) => {
        if (!loading) return; // destroyed in the meantime
        panel = createWorldTimeline(ws, api);
        strip.replaceChildren(panel.el);
        panel.render();
      },
      (err) => {
        loading = false;
        strip.replaceChildren(h("p.of-world-form__note", t("The timeline could not be loaded: {message}", { message: err.message })));
      },
    );
  }

  // ------------------------------------------------------------------------------------------- operations
  const run = (ops, label) => (ops.length && !ws.readOnly ? ws.apply({ op: "batch", ops }, label, { raw: true }) : null);
  const show = () => {
    if (state.timeline === false) state.timeline = null;
    sync();
  };
  const isCamera = (id) => source().nodes[id]?.type === "camera";
  const things = () => ws.selection.filter((id) => !isCamera(id));
  const cameraOf = () => [...ws.selection].reverse().find(isCamera) || ws.model().scenes[ws.scene]?.camera || null;
  const middle = (ids) => {
    const b = ids.length ? boundsOf(ws.model(), ids) : sceneBounds(ws.model(), ws.scene);
    return b ? b[0].map((v, i) => (v + b[1][i]) / 2) : [0, 0, 0];
  };
  const camera = () => {
    const id = cameraOf();
    if (!id) ws.app.toast(t("Add a camera first."), "primary", 4000);
    return id;
  };
  function motion(ops, label) {
    if (!run(ops, label)) return false;
    show();
    ws.announce(t("{name}. Press Space to play.", { name: label }));
    return true;
  }

  const api = {
    get time() {
      return state.time;
    },
    get playing() {
      return playing;
    },
    get moving() {
      return playing || scrubbing;
    },
    get range() {
      return range();
    },
    /** Moves the playhead; `scrub` while it is being dragged. */
    seek(at, { scrub = false } = {}) {
      if (!Number.isFinite(at)) return;
      if (playing) api.pause();
      scrubbing = scrub;
      const next = snap(at);
      if (next === state.time && scrub) return;
      state.time = next;
      moved(scrub ? "scrub" : "rest");
      panel?.draw();
    },
    step(n) {
      api.seek(state.time + n / range().fps);
      tellTime();
    },
    goEnd(dir) {
      api.seek(dir < 0 ? range().start : range().end);
      tellTime();
    },
    /** The next or previous key of the selection, of everything when nothing animated is selected, and markers. */
    goKey(dir) {
      const all = animatedTargets(source()).filter((x) => x.kind !== "node" || x.entry.scene === ws.scene);
      const mine = all.filter((x) => ws.selection.includes(x.id));
      const times = (mine.length ? mine : all).flatMap((x) => Object.values(x.entry.anim).flatMap((k) => k.kf.map((q) => q.t)));
      if (!mine.length) times.push(...(source().timeline?.markers || []).map((k) => k.t));
      const next = times.filter((x) => (x - state.time) * dir > half()).sort((a, b) => (a - b) * dir)[0];
      if (next === undefined) return ws.announce(dir > 0 ? t("No later key") : t("No earlier key"));
      api.seek(next);
      tellTime();
    },
    play() {
      const { start, end, fps } = range();
      if (playing || end - start < 1 / fps) return;
      if (state.time < start || state.time >= end - half()) state.time = start;
      playing = true;
      scrubbing = false;
      if (!strip.hidden || isAnimated(source())) sync();
      tick(state.time, performance.now());
      panel?.draw();
    },
    pause() {
      if (!playing) return;
      playing = false;
      cancelAnimationFrame(raf);
      moved("rest");
      panel?.draw();
    },
    toggle() {
      if (playing) api.pause();
      else {
        if (!wanted()) {
          state.timeline = true;
          sync();
        }
        api.play();
      }
      ws.announce(playing ? t("Playing") : t("Paused"));
    },
    setRange(o) {
      const tl = range();
      const set = { ...o };
      if ("start" in set) set.start = Math.max(0, set.start);
      if ("end" in set || "start" in set) set.end = Math.max((set.start ?? tl.start) + 1 / tl.fps, set.end ?? tl.end);
      return ws.apply({ op: "timeline.update", set }, t("Animation range"), { raw: true });
    },
    get auto() {
      return !!state.autoKey;
    },
    setAuto(on) {
      if (ws.readOnly) return;
      state.autoKey = !!on;
      ws.announce(on ? t("Auto-key on: changes set keys at the playhead") : t("Auto-key off"));
      sync();
      ws.app.emit("commands");
    },

    // ----------------------------------------------------------------------------------------- keys
    /** What a key button shows: no animation, animation without a key here, or a key at the playhead. */
    keyState(kind, entry, paths) {
      const list = paths.map((p) => entry?.anim?.[p]).filter(Boolean);
      return !list.length ? "none" : list.some((k) => !keyAtTime(k)) ? "anim" : "key";
    },
    /** Sets a key with the values shown, or takes the keys at the playhead away. */
    toggleKey(kind, id, paths) {
      const e = find(id)?.entry;
      const now = findTarget(ws.model(), id)?.entry;
      if (!e || !now || ws.readOnly) return;
      const list = paths.filter((p) => isAnimatable(kind, e, p));
      const name = groupLabel(kind, e, list);
      if (api.keyState(kind, e, list) === "key") {
        const ops = [];
        const values = {};
        for (const p of list.filter((x) => e.anim[x])) {
          const track = P.unkeyAt(e.anim[p], keyAtTime(e.anim[p]).t);
          ops.push({ op: "anim.set", id, path: p, track });
          if (!track) values[p] = readPath(kind, now, p); // the value seen stays
        }
        if (Object.keys(values).length) ops.push(...setOps(kind, e, values));
        if (run(ops, t("Remove key"))) ws.announce(t("Key removed: {name}", { name }));
      } else if (run(list.map((p) => ({ op: "anim.set", id, path: p, track: P.keyAt(e.anim?.[p], state.time, readPath(kind, now, p)) })), t("Set key"))) {
        show();
        ws.announce(t("Key set: {name}", { name }));
      }
    },
    /** I: keys for location, rotation and scale of the selection (or one of "xf.p", "xf.r", "xf.s"). */
    keySelection(what = null) {
      const m = ws.model();
      const ids = ws.selection;
      if (!ids.length) return ws.app.toast(t("Select an object to set keys for it."), "primary", 3000);
      const ops = ids.flatMap((id) => {
        const e = source().nodes[id];
        // what a path or a target decides has no keys of its own; the way along the path has
        const held = { "xf.p": !!e.track?.path, "xf.r": !!e.track?.target || !!(e.track?.path && e.track.align) };
        const list = (what ? [what] : TRANSFORM).filter((p) => !held[p]).flatMap(axes);
        if (!what && e.track?.path) list.push("track.along");
        return list.map((p) => ({ op: "anim.set", id, path: p, track: P.keyAt(e.anim?.[p], state.time, readPath("node", m.nodes[id], p)) }));
      });
      if (!run(ops, t("Set key"))) return null;
      show();
      ws.announce(t("Key set: {name}", { name: what ? groupLabel("node", null, axes(what)) : t("Location, rotation and scale") }));
      return true;
    },
    /** Removes the animation of the selection; the objects stay as they are seen now. */
    clear() {
      const m = ws.model();
      const ops = ws.selection.flatMap((id) => {
        const e = source().nodes[id];
        const paths = Object.keys(e?.anim || {});
        const values = Object.fromEntries(paths.map((p) => [p, readPath("node", m.nodes[id], p)]).filter(([, v]) => v !== undefined));
        return [...paths.map((p) => ({ op: "anim.set", id, path: p, track: null })), ...(paths.length ? setOps("node", e, values) : [])];
      });
      if (run(ops, t("Remove animation"))) ws.announce(t("Animation removed"));
    },

    // ----------------------------------------------------------------------------------------- markers and cameras
    addMarker(at = state.time) {
      const list = source().timeline?.markers || [];
      const n = list.filter((k) => !k.camera).length + 1;
      if (run(P.setMarkers(source(), [...list, { id: P.newMarkerId(source()), t: snap(at), name: t("Marker {n}", { n }) }]), t("Add marker"))) show();
    },
    cameras: () => ws.controller.order().filter(isCamera),
    /** From the playhead on the scene shows this camera. */
    cut(id = null, at = state.time) {
      const cam = id || [...ws.selection].reverse().find(isCamera) || null;
      if (!cam) {
        const list = api.cameras();
        if (!list.length) return camera();
        return ws.menu(list.map((c) => ({ label: source().nodes[c].name || c, icon: "camera-reels", run: () => api.cut(c, at) })));
      }
      if (!run(P.setCut(source(), snap(at), cam), t("Cut to camera"))) return null;
      show();
      return ws.announce(t("From here on: {name}", { name: source().nodes[cam].name || t("Camera") }));
    },

    // ----------------------------------------------------------------------------------------- ready-made motion
    turntable: () => motion(P.turntable(ws.model(), ws.selection), t("Turntable")),
    orbit() {
      const id = camera();
      if (!id) return false;
      const target = things().at(-1) || null;
      return motion(P.orbit(ws.model(), id, { target, center: middle([]), names: { target: t("Camera target"), path: t("Camera path") } }).ops, t("Orbit camera"));
    },
    dolly() {
      const id = camera();
      return !!id && motion(P.dolly(ws.model(), id, { center: middle(things()) }), t("Dolly camera"));
    },
    /** The selection moves along the selected path, or along a new circle around the scene. */
    followPath(path = null, ids = ws.selection) {
      const m = ws.model();
      const rail = path || [...ids].reverse().find((id) => P.isPath(m.nodes[id])) || null;
      const movers = ids.filter((id) => id !== rail);
      if (!movers.length) return ws.app.toast(t("Select the object that should move, and the path to use if there is one."), "primary", 4000);
      return motion(P.followPath(m, movers, { path: rail, center: middle([]), names: { path: t("Path") } }).ops, t("Follow path"));
    },
    /** The other selected objects keep looking at the active one. */
    lookAt(target = ws.active, ids = ws.selection) {
      return !!run(P.lookAt(source(), ids, target), t("Look at"));
    },

    // ----------------------------------------------------------------------------------------- the strip
    get open() {
      return !strip.hidden;
    },
    setOpen(on) {
      state.timeline = on;
      if (!on) state.autoKey = false; // it would keep setting keys out of sight
      sync();
      ws.app.emit("commands");
    },
    changed: sync,
    selectionChanged: () => panel?.draw(),
    destroy() {
      playing = false;
      loading = false;
      cancelAnimationFrame(raf);
      panel?.destroy();
    },
  };
  return api;
}

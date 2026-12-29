// The heads of the tracks at the left of the timeline, and the corner above them.
//
//   mountHeads(tl) → { el, corner, update(), levels() }
//
// A head shows the color, the name, mute, solo and record arm, and how loud the track is. Keyboard: up and down change
// the track, F2 renames, the buttons are reached with Tab. Dragging a head changes the order.
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconButton } from "../../ui/controls.js";
import { showContextMenu } from "../../ui/menus.js";
import { own } from "../../engine/sound/model.js";
import { place } from "../mixer/controls.js";
import { ICONS, RECORDS, armTracks, armed, change, muteTracks, soloTracks, trackColors } from "./tracks.js";
import { gridItems, laneItems, trackItems } from "./commands.js";

export function mountHeads(tl) {
  const { ws, view } = tl;
  const el = h("div.of-sound-tracks", { role: "grid", "aria-label": t("Tracks"), "aria-multiselectable": "true" });
  const more = h("div.of-tl__more");
  const add = iconButton({ icon: "plus-lg", label: N_("Add Track"), onClick: (e, b) => addMenu(b) });
  const grid = iconButton({ icon: "magnet", label: N_("Grid"), shortcut: "G", cls: "of-tl__grid", onClick: (e, b) => under(b, gridItems(ws), t("Grid")) });
  const out = iconButton({ icon: "zoom-out", label: N_("Zoom Out"), onClick: () => tl.zoom(view.zoom / 1.5) });
  const zoomIn = iconButton({ icon: "zoom-in", label: N_("Zoom In"), onClick: () => tl.zoom(view.zoom * 1.5) });
  const corner = h("div.of-tl__corner", h("div.of-tl__tools", { role: "toolbar", "aria-label": t("Timeline") }, add, grid, out, zoomIn));
  const body = h("div.of-tl__heads", el, more);
  const empty = h("div.of-sound-arrange__empty", { hidden: true });
  tl.el.append(empty);
  let heads = new Map(); // track → its elements
  let shape = "";

  const under = (b, items, label) => {
    const r = b.getBoundingClientRect();
    showContextMenu(ws.app, r.left, r.bottom + 2, items, { label });
  };
  const addMenu = (b) => under(b, ["sound.track.drums", "sound.track.pattern", "sound.track.audio", "sound.track.speech", "sound.track.bus", "sound.import"].filter((id) => ws.app.commands.has(id)), t("Add Track"));

  function build(r) {
    const { id } = r;
    const toggle = (letter, label, cls, run) => {
      const b = h("button.of-tl-head__toggle", { type: "button", class: cls, tabIndex: -1, "aria-label": t(label), "data-tip": t(label) }, letter);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        // a button in a chosen track acts on all chosen tracks
        run(ws.session.tracks.includes(id) ? ws.session.tracks.filter((x) => own(ws.model().tracks, x) && x !== "master") : [id], e);
      });
      return b;
    };
    const name = h("span.of-sound-row__name");
    const mute = toggle("M", N_("Mute"), "is-mute", (ids) => muteTracks(ws, ids));
    const solo = toggle("S", N_("Solo"), "is-solo", (ids, e) => soloTracks(ws, ids, { only: e.ctrlKey || e.metaKey }));
    const arm = !RECORDS.includes(r.track.type) ? null : toggle("●", N_("Ready to record"), "is-arm", (ids) => armTracks(ws, ids));
    const lane = toggle("", N_("Automation"), "is-lane", () => tl.lane(id));
    lane.append(h("sl-icon", { name: "graph-up", "aria-hidden": "true" }));
    const level = h("i.of-tl-head__level", { "aria-hidden": "true" });
    const control = h("button.of-tl-head__control", { type: "button", tabIndex: -1, hidden: true, onclick: (e) => (e.stopPropagation(), under(control, laneItems(tl, id), t("What the lane changes"))) });
    const cell = h("div.of-tl-head__main", { role: "gridcell" }, h("sl-icon", { name: ICONS[r.track.type], "aria-hidden": "true" }), name);
    const row = h("div.of-sound-row", { role: "row", dataset: { track: id } }, h("span.of-tl-head__color"), cell, h("div.of-tl-head__buttons", { role: "gridcell" }, mute, solo, arm, lane), level, control);
    return { row, name, mute, solo, arm, lane, level, control, shown: -1 };
  }

  function update() {
    const s = ws.session;
    const next = tl.rows.map((r) => `${r.id}:${r.track.type}`).join();
    if (next !== shape) {
      const at = el.contains(document.activeElement) ? document.activeElement.closest("[data-track]")?.dataset.track : null;
      shape = next;
      heads = new Map(tl.rows.map((r) => [r.id, heads.get(r.id) || build(r)]));
      el.replaceChildren(...[...heads.values()].map((x) => x.row));
      if (at) heads.get(at)?.row.focus({ preventScroll: true });
    }
    const colors = trackColors(ws.model());
    const first = tl.rows.find((r) => s.tracks.includes(r.id)) || tl.rows[0];
    for (const r of tl.rows) {
      const x = heads.get(r.id);
      const on = s.tracks.includes(r.id);
      const n = tl.clips(r.id).length;
      const pressed = (b, v) => b && (b.setAttribute("aria-pressed", String(!!v)), (b.tabIndex = on ? 0 : -1));
      x.row.style.cssText = `--color:${colors[r.id]};height:${r.h + (r.lane?.h || 0)}px;--row:${r.h}px`;
      x.row.setAttribute("aria-selected", String(on));
      x.row.tabIndex = r === first ? 0 : -1;
      x.row.classList.toggle("is-low", r.h < 46);
      x.row.classList.toggle("is-muted", r.track.mute);
      x.row.setAttribute("aria-label", t("{name}, {n, plural, =0 {no clips} one {# clip} other {# clips}}", { name: r.track.name, n }));
      if (x.name.textContent !== r.track.name) x.name.textContent = r.track.name;
      pressed(x.mute, r.track.mute);
      pressed(x.solo, s.solo.includes(r.id));
      pressed(x.arm, armed(ws).includes(r.id));
      pressed(x.lane, r.lane);
      x.control.hidden = !r.lane;
      x.control.tabIndex = on ? 0 : -1;
      if (r.lane) x.control.textContent = `${r.lane.control.label} ▾`;
    }
    grid.classList.toggle("active", !!s.snap);
    grid.setAttribute("aria-pressed", String(!!s.snap));
    const none = !tl.rows.length;
    if (none && empty.hidden) {
      const offer = (id, label, variant) => ws.app.commands.has(id) && h("button.of-btn", { type: "button", class: `of-btn--${variant}`, onclick: () => ws.app.run(id) }, t(label));
      empty.replaceChildren(h("b", ws.app.commands.has("sound.import") ? t("Drop a sound here, record, or start with a beat.") : t("Start with a track. You can add more at any time.")), h("div", offer("sound.import", N_("Import"), "default"), offer("sound.track.drums", N_("Beat"), "primary"), offer("sound.track.pattern", N_("Instrument"), ws.app.commands.has("sound.track.drums") ? "default" : "primary"), offer("sound.track.audio", N_("Audio Track"), "default")));
    }
    empty.hidden = !none;
    if (!more.firstChild) more.append(h("button.of-tl__add", { type: "button", onclick: (e) => addMenu(e.currentTarget) }, h("sl-icon", { name: "plus-lg", "aria-hidden": "true" }), t("Add Track")));
    more.hidden = none;
  }

  function levels() {
    const m = ws.transport.playing ? ws.runtime.meters().tracks : {};
    for (const [id, x] of heads) {
      const p = m[id]?.peak;
      const to = p ? Math.round(place(Math.max(p[0], p[1])) * 100) : 0;
      const shown = to >= x.shown ? to : Math.max(to, x.shown - 4);
      if (shown === x.shown && p) continue;
      x.shown = p ? shown : 0;
      x.level.style.transform = `scaleX(${x.shown / 100})`;
    }
  }

  function rename(id) {
    const r = tl.rows.find((x) => x.id === id);
    const box = heads.get(id)?.name.getBoundingClientRect();
    if (!r || !box) return;
    const o = tl.el.getBoundingClientRect();
    tl.ask({ x: box.left - o.left - 4, y: box.top - o.top - 4, value: r.track.name, label: t("Name of the track"), done: (name) => change(ws, id, "name", N_("Rename Track"))(name) });
  }
  tl.renameTrack = rename;

  const idOf = (e) => e.target.closest?.("[data-track]")?.dataset.track;
  function select(id, e) {
    const list = tl.rows.map((r) => r.id);
    const now = ws.session.tracks.filter((x) => list.includes(x));
    if (e?.shiftKey && now.length) {
      const [a, b] = [list.indexOf(now[0]), list.indexOf(id)].sort((x, y) => x - y);
      ws.set({ tracks: list.slice(a, b + 1), clips: [] });
    } else if (e && (e.ctrlKey || e.metaKey)) ws.set({ tracks: now.includes(id) ? now.filter((x) => x !== id) : [...now, id], clips: [] });
    else if (now.length !== 1 || now[0] !== id || ws.session.clips.length) ws.set({ tracks: [id], clips: [] });
  }

  el.addEventListener("pointerdown", (e) => {
    const id = idOf(e);
    if (!id || e.button || e.target.closest("button")) return;
    heads.get(id).row.focus({ preventScroll: true });
    if (!(ws.session.tracks.includes(id) && ws.session.tracks.length > 1) || e.shiftKey || e.ctrlKey || e.metaKey) select(id, e);
    if (e.pointerType === "touch") return; // a finger scrolls; the order changes in the menu of the track
    // dragging changes the order
    const y0 = e.clientY;
    const line = h("div.of-tl__drop");
    let to = null;
    const move = (ev) => {
      if (Math.abs(ev.clientY - y0) < 6 && !line.isConnected) return;
      const down = ev.clientY - el.getBoundingClientRect().top;
      const r = tl.rows.find((x) => down < x.y + (x.h + (x.lane?.h || 0)) / 2);
      to = r ? { before: r.id } : { after: tl.rows.at(-1).id };
      if (!line.isConnected) el.append(line);
      const end = tl.rows.at(-1);
      line.style.top = `${r ? r.y : end.y + end.h + (end.lane?.h || 0)}px`;
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      const moving = line.isConnected;
      line.remove();
      if (!moving && !e.shiftKey && !e.ctrlKey && !e.metaKey) select(id);
      const ids = ws.session.tracks;
      if (!moving || !to || ev.type === "pointercancel" || ids.includes(to.before || to.after)) return;
      ws.run({ op: "track.move", ids, ...to }, N_("Move Track"));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  });
  el.addEventListener("dblclick", (e) => !e.target.closest("button") && idOf(e) && rename(idOf(e)));
  el.addEventListener("contextmenu", (e) => {
    const id = idOf(e);
    if (!id) return;
    e.preventDefault();
    if (!ws.session.tracks.includes(id)) select(id);
    showContextMenu(ws.app, e.clientX, e.clientY, trackItems(tl, id), { label: t("Track") });
  });
  el.addEventListener("keydown", (e) => {
    const id = idOf(e);
    if (!id || e.target.closest("button") || e.ctrlKey || e.metaKey || e.altKey) return;
    const i = tl.rows.findIndex((r) => r.id === id);
    const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: tl.rows.length - 1 }[e.key];
    if (next !== undefined) {
      const r = tl.rows[next];
      if (r) select(r.id, e.shiftKey ? e : null), heads.get(r.id).row.focus({ preventScroll: true }), tl.reveal(0, 0, r.id);
    } else if (e.key === "F2") rename(id);
    else if (e.key === "ArrowRight") tl.list.focus();
    else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      const r = heads.get(id).row.getBoundingClientRect();
      showContextMenu(ws.app, r.left + 40, r.top + 20, trackItems(tl, id), { label: t("Track") });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return { el: body, corner, update, levels };
}

// The step grid: one row per sound, one box per step, with a strip below for loudness, chance and rolls.
//
//   mountSteps(ws) → { el, destroy }
//
// Mouse and pen: a click sets or clears a step, dragging sideways paints, dragging up and down on a step changes how loud
// it is. Touch: a tap sets or clears, so the grid can still be scrolled; the strip is for loudness.
// Keyboard: arrows move, Enter sets or clears, Shift with up and down changes the value shown in the strip, Delete clears.
// It is a real grid for screen readers: every box says its sound, step and values.
import { h, optVal } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { button, iconButton, segmented, selectField, sliderField } from "../../ui/controls.js";
import { showContextMenu } from "../../ui/menus.js";
import { DEFAULT_VELOCITY, GRIDS, MAX_STEPS, cells, euclid, fillRow, paintCells, repeatRow, rowsOf, setGrid, shiftRow, stepOf, stepsOf } from "../../engine/sound/patterns.js";
import { framesToTicks } from "../../engine/sound/time.js";
import { trackClips } from "../../engine/sound/model.js";
import { beatOf } from "./state.js";
import { rowName } from "./names.js";
import { addBeatTrack, canMakeSong, deletePattern, fillPattern, makeSong, newPattern, openPattern, patternsOf, setSteps, varyPattern } from "./actions.js";

const GRID_NAMES = { 480: "1/8", 320: N_("1/8 triplet"), 240: "1/16", 160: N_("1/16 triplet"), 120: "1/32" };
/** What the strip shows and Shift with the arrows changes: { min, max, step, of(hit), set(value) }. */
const MODES = {
  velocity: { label: N_("Loudness"), min: 1, max: 127, step: 8, of: (hit) => hit[1], set: (v) => ({ velocity: v }) },
  chance: { label: N_("Chance"), min: 5, max: 100, step: 5, of: (hit) => Math.round((hit[2]?.chance ?? 1) * 100), set: (v) => ({ extras: { chance: Math.round(v) / 100 } }) },
  repeats: { label: N_("Rolls"), min: 1, max: 8, step: 1, of: (hit) => hit[2]?.repeats || 1, set: (v) => ({ extras: { repeats: Math.round(v) } }) },
};
const HUMAN = [[N_("Exact"), null], [N_("A Little Loose"), { time: 10, velocity: 8 }], [N_("Loose"), { time: 22, velocity: 16 }]];

let copied = null; // a row or a whole pattern: { hits } | { pattern }

export function mountSteps(ws) {
  const beat = beatOf(ws);
  let rows = []; // [{ note, el, name, mute, solo, cells: [el] }]
  let shape = ""; // what the rows were built for
  let focus = [0, 0]; // row and step that Tab leads to
  let gesture = 0;

  // ------------------------------------------------------------------------------------------- the bar
  const pattern = h("button.of-btn.of-steps__pattern", { type: "button", "aria-haspopup": "menu", "data-tip": t("Patterns of this track"), onclick: () => openPatterns() }, h("span"), h("sl-icon", { name: "chevron-down", "aria-hidden": "true" }));
  const length = selectField({ label: N_("Steps"), value: 16, options: [], onChange: (v) => setSteps(ws, Number(v)), cls: "of-steps__length" });
  const swing = sliderField({ label: N_("Swing"), min: 50, max: 75, step: 1, unit: "%", value: 50, onInput: (v) => setSwing(v), onChange: (v) => setSwing(v), cls: "of-steps__swing" });
  const setSwing = (v) => beat.pattern() && beat.edit([{ op: "pattern.update", id: beat.pattern().id, set: { swing: v / 100 } }], N_("Change Swing"), `swing:${beat.pattern().id}`);
  const vary = iconButton({ icon: "shuffle", label: N_("Vary: another version of this beat"), onClick: () => varyPattern(ws) });
  const more = iconButton({ icon: "three-dots", label: N_("More for the Pattern"), onClick: () => openMore() });
  const song = button(N_("Make a Song from This"), () => makeSong(ws), { icon: "music-note-beamed", variant: "primary", cls: "of-steps__song" });
  const bar = h("div.of-beat-bar", { role: "toolbar", "aria-label": t("Pattern") }, pattern, length.el, swing.el, vary, more, h("span.of-beat-bar__space"), song);

  // ------------------------------------------------------------------------------------------- the grid
  const grid = h("div.of-steps__grid", { role: "grid", "aria-label": t("Step Grid") });
  const now = h("div.of-steps__now", { "aria-hidden": "true", hidden: true });
  const mode = segmented(Object.entries(MODES).map(([value, m]) => ({ value, label: m.label })), beat.view.mode, (v) => beat.set({ mode: v }), { cls: "of-steps__modes" });
  mode.el.setAttribute("aria-label", t("What the strip shows"));
  const bars = h("div.of-steps__bars", { "aria-hidden": "true" });
  const strip = h("div.of-steps__strip", h("div.of-steps__striphead", mode.el), bars);
  const scroll = h("div.of-steps__scroll", now, grid, strip);
  const empty = h("div.of-beat-empty", { hidden: true }, h("b", t("No beat yet")), h("p", t("Start with drums, then click the boxes to place hits.")), button(N_("Add Drum Track"), () => addBeatTrack(ws), { icon: "plus-lg", variant: "primary" }));
  const el = h("div.of-steps", bar, scroll, empty);

  const cycleOf = (p, note) => beat.view.cycles[`${p.id}/${note}`] || 0;
  const setCycle = (p, note, n) => beat.set({ cycles: { ...beat.view.cycles, [`${p.id}/${note}`]: n } });
  const label = (name, s, hit, repeated) => {
    if (!hit) return t("{name}, step {n}, off", { name, n: s + 1 });
    const extra = [hit[2]?.chance !== undefined && t("chance {n} %", { n: Math.round(hit[2].chance * 100) }), hit[2]?.repeats && t("roll of {n}", { n: hit[2].repeats }), repeated && t("repeated")].filter(Boolean);
    return [t("{name}, step {n}, on, loudness {v}", { name, n: s + 1, v: hit[1] }), ...extra].join(", ");
  };

  function build(p, list) {
    const steps = stepsOf(p);
    const beatSteps = Math.max(1, Math.round(960 / stepOf(p)));
    const kept = grid.contains(document.activeElement);
    scroll.style.setProperty("--steps", String(steps));
    grid.setAttribute("aria-colcount", String(steps + 1));
    rows = list.map((r, i) => {
      const name = h("button.of-steps__name", { type: "button", tabIndex: -1, onclick: () => (beat.set({ note: r.note }), beat.hit(r.note, 100)()) });
      const flag = (cls, letter, tip, run) => h(`button.of-steps__flag.${cls}`, { type: "button", tabIndex: -1, "data-tip": t(tip), onclick: run }, letter);
      const drums = beat.kit() ? true : null;
      const mute = drums && flag("is-mute", "M", N_("Mute"), () => muteRow(r.note));
      const solo = drums && flag("is-solo", "S", N_("Solo"), () => soloRow(r.note));
      const menu = flag("is-more", "⋯", N_("More for this row"), (e) => {
        const at = e.currentTarget.getBoundingClientRect();
        openRow(at.left, at.bottom);
      });
      menu.setAttribute("aria-label", t("More for this row"));
      const boxes = Array.from({ length: steps }, (_, s) => h("div.of-step", { role: "gridcell", tabIndex: -1, "aria-colindex": s + 2, class: s % beatSteps ? "" : "is-beat", dataset: { row: i, step: s } }, h("i")));
      const head = h("div.of-steps__head", { role: "rowheader", "aria-colindex": 1 }, name, mute, solo, menu);
      return { note: r.note, name, mute, solo, head, cells: boxes, el: h("div.of-steps__row", { role: "row", dataset: { role: r.role, row: i } }, head, ...boxes) };
    });
    grid.replaceChildren(...rows.map((r) => r.el));
    bars.replaceChildren(...Array.from({ length: steps }, (_, s) => h("span", { class: s % beatSteps ? "" : "is-beat" }, h("i"))));
    focus = [Math.min(focus[0], rows.length - 1), Math.min(focus[1], steps - 1)];
    if (kept) requestAnimationFrame(() => rows[focus[0]]?.cells[focus[1]]?.focus({ preventScroll: true }));
  }

  function render() {
    const p = beat.pattern();
    empty.hidden = !!p;
    bar.hidden = scroll.hidden = !p;
    if (!p) return;
    const inst = beat.instrument();
    const list = rowsOf(inst, p);
    const next = JSON.stringify([p.id, stepsOf(p), stepOf(p), inst.type, list.map((r) => [r.note, r.role])]);
    if (next !== shape) (shape = next), build(p, list);
    const alone = ws.session.rows?.[beat.track()] || [];
    if (!list.some((r) => r.note === beat.view.note) && list.length) beat.view.note = list[0].note;

    rows.forEach((r, i) => {
      const pad = list[i].pad;
      const name = rowName(inst, r.note);
      const cycle = cycleOf(p, r.note);
      const on = cells(p, r.note);
      r.name.textContent = cycle ? `${name} ↻${cycle}` : name;
      r.name.setAttribute("aria-pressed", String(r.note === beat.view.note));
      r.el.classList.toggle("is-chosen", r.note === beat.view.note);
      r.el.classList.toggle("is-muted", !!pad?.mute || (alone.length > 0 && !alone.includes(r.note)));
      r.mute?.setAttribute("aria-pressed", String(!!pad?.mute));
      r.mute?.setAttribute("aria-label", t("Mute {name}", { name }));
      r.solo?.setAttribute("aria-pressed", String(alone.includes(r.note)));
      r.solo?.setAttribute("aria-label", t("Solo {name}", { name }));
      r.cells.forEach((box, s) => {
        const hit = on.get(s);
        const echo = cycle > 0 && s >= cycle;
        const key = hit ? `${hit[1]}/${hit[2]?.chance ?? 1}/${hit[2]?.repeats || 1}/${echo}/${name}` : `${echo}/${name}`;
        if (box._key === key) return;
        box._key = key;
        box.classList.toggle("is-on", !!hit);
        box.classList.toggle("is-echo", echo);
        box.classList.toggle("is-maybe", !!hit && hit[2]?.chance !== undefined);
        box.style.setProperty("--v", hit ? (hit[1] / 127).toFixed(2) : "0");
        box.dataset.rolls = hit?.[2]?.repeats > 1 ? `×${hit[2].repeats}` : "";
        box.setAttribute("aria-label", label(name, s, hit, echo));
      });
    });
    setFocus(...focus);

    pattern.firstChild.textContent = t("Pattern {name}", { name: p.name || "A" });
    const steps = stepsOf(p);
    const sel = length.select;
    const wanted = [...new Set([...(stepOf(p) % 160 === 0 && stepOf(p) !== 480 ? [12, 24, 48] : [16, 32, 48, 64]), steps])].sort((a, b) => a - b);
    if (sel.dataset.list !== wanted.join()) {
      sel.dataset.list = wanted.join();
      sel.replaceChildren(...wanted.map((n) => h("sl-option", { value: optVal(n) }, t("{n} steps", { n }))));
    }
    sel.value = optVal(steps);
    swing.set(Math.round((p.swing ?? ws.model().swing) * 100));
    song.disabled = !canMakeSong(ws);
    mode.set(beat.view.mode);
    renderBars(p);
    place();
  }

  function renderBars(p) {
    const m = MODES[beat.view.mode];
    const on = cells(p, beat.view.note);
    [...bars.children].forEach((b, s) => {
      const hit = on.get(s);
      b.classList.toggle("is-on", !!hit);
      b.style.setProperty("--v", hit ? String((m.of(hit) - m.min) / (m.max - m.min)) : "0");
      b.title = hit ? `${t(m.label)}: ${m.of(hit)}` : "";
    });
  }

  function setFocus(row, step) {
    rows[focus[0]]?.cells[focus[1]]?.setAttribute("tabindex", "-1");
    focus = [Math.max(0, Math.min(rows.length - 1, row)), Math.max(0, Math.min((rows[0]?.cells.length || 1) - 1, step))];
    rows[focus[0]]?.cells[focus[1]]?.setAttribute("tabindex", "0");
  }

  // ------------------------------------------------------------------------------------------- the playhead
  /** The step that is heard now, when the clip under the playhead plays the pattern that is shown; else −1. */
  function stepNow() {
    const p = beat.pattern();
    if (!p || !ws.transport.playing) return -1;
    const tick = framesToTicks(ws.model(), ws.transport.position());
    const clip = trackClips(ws.model(), beat.track()).find((c) => c.pattern === p.id && tick >= c.at && tick < c.at + c.len);
    return clip ? Math.floor(((tick - clip.at + (clip.offset || 0)) % p.len) / stepOf(p)) : -1;
  }
  let shown = -1;
  function place() {
    const s = stepNow();
    now.hidden = s < 0;
    if (s === shown || s < 0) return void (shown = s);
    shown = s;
    now.style.setProperty("--now", String(s));
    // a grid wider than the panel follows by whole pages
    const box = rows[0]?.cells[s];
    if (!box || scroll.scrollWidth <= scroll.clientWidth + 4 || painting || grid.contains(document.activeElement)) return;
    const left = box.offsetLeft - rows[0].head.offsetWidth;
    if (left < scroll.scrollLeft || box.offsetLeft + box.offsetWidth > scroll.scrollLeft + scroll.clientWidth) scroll.scrollLeft = left;
  }

  // ------------------------------------------------------------------------------------------- changing steps
  const change = (row, changes, label, key) => {
    const p = beat.pattern();
    if (p) beat.edit(paintCells(p, p.id, rows[row].note, changes, { cycle: cycleOf(p, rows[row].note) }), label, key);
  };
  const hitAt = (row, step) => cells(beat.pattern(), rows[row].note).get(step);
  function toggle(row, step, key = null) {
    const hit = hitAt(row, step);
    change(row, { [step]: hit ? null : { velocity: DEFAULT_VELOCITY } }, hit ? N_("Remove Hit") : N_("Add Hit"), key);
    if (!hit && !ws.transport.playing) beat.hit(rows[row].note, DEFAULT_VELOCITY)();
    return !hit;
  }
  /** Changes the value the strip shows, by steps of its size. */
  function nudge(row, step, by) {
    const hit = hitAt(row, step);
    if (!hit) return;
    const m = MODES[beat.view.mode];
    const v = Math.max(m.min, Math.min(m.max, m.of(hit) + by * m.step));
    change(row, { [step]: m.set(v) }, N_("Change Hit"), `nudge:${beat.pattern().id}:${rows[row].note}:${step}`);
  }

  let painting = null; // { row, step, on, x, y, base, moved, key }
  grid.addEventListener("pointerdown", (e) => {
    const box = e.target.closest(".of-step");
    if (!box || e.button || e.pointerType === "touch") return;
    e.preventDefault();
    const [row, step] = [Number(box.dataset.row), Number(box.dataset.step)];
    setFocus(row, step);
    box.focus({ preventScroll: true });
    beat.set({ note: rows[row].note });
    const key = `paint:${++gesture}`;
    const was = hitAt(row, step);
    painting = { row, step, was: !!was, on: !was, x: e.clientX, y: e.clientY, base: was?.[1] ?? DEFAULT_VELOCITY, moved: "", key, id: e.pointerId };
    if (!was) toggle(row, step, key);
    grid.setPointerCapture(e.pointerId);
  });
  grid.addEventListener("pointermove", (e) => {
    if (!painting || e.pointerId !== painting.id) return;
    const { row, step, key } = painting;
    const [dx, dy] = [e.clientX - painting.x, e.clientY - painting.y];
    if (!painting.moved && Math.max(Math.abs(dx), Math.abs(dy)) > 5) {
      painting.moved = Math.abs(dy) > Math.abs(dx) ? "loud" : "paint";
      if (painting.moved === "paint" && painting.was) change(row, { [step]: null }, N_("Remove Hits"), key);
    }
    if (painting.moved === "loud") change(row, { [step]: { velocity: Math.max(1, Math.min(127, painting.base - dy)) } }, N_("Change Loudness"), key);
    if (painting.moved !== "paint") return;
    const first = rows[row].cells[0].getBoundingClientRect();
    const at = Math.max(0, Math.min(rows[row].cells.length - 1, Math.floor((e.clientX - first.left) / first.width)));
    const passed = {};
    for (let s = Math.min(at, painting.last ?? step); s <= Math.max(at, painting.last ?? step); s++) if (!!hitAt(row, s) !== painting.on) passed[s] = painting.on ? { velocity: DEFAULT_VELOCITY } : null;
    painting.last = at;
    if (Object.keys(passed).length) change(row, passed, painting.on ? N_("Add Hits") : N_("Remove Hits"), key);
  });
  const lift = (e) => {
    if (!painting || e.pointerId !== painting.id) return;
    const { was, moved, row, step } = painting;
    painting = null;
    if (was && !moved && e.type === "pointerup") toggle(row, step);
  };
  grid.addEventListener("pointerup", lift);
  grid.addEventListener("pointercancel", lift);
  // a tap, or a click made by a screen reader; mouse and pen were handled above
  grid.addEventListener("click", (e) => {
    const box = e.target.closest(".of-step");
    if (!box || (e.detail && e.pointerType !== "touch")) return;
    const [row, step] = [Number(box.dataset.row), Number(box.dataset.step)];
    setFocus(row, step);
    beat.set({ note: rows[row].note });
    toggle(row, step);
  });
  grid.addEventListener("contextmenu", (e) => {
    const row = e.target.closest(".of-steps__row");
    if (!row) return;
    e.preventDefault();
    beat.set({ note: rows[row.dataset.row].note });
    openRow(e.clientX, e.clientY);
  });
  grid.addEventListener("focusin", (e) => {
    const box = e.target.closest(".of-step");
    if (box) setFocus(Number(box.dataset.row), Number(box.dataset.step));
  });
  grid.addEventListener("keydown", (e) => {
    if (!e.target.closest(".of-step") || e.ctrlKey || e.metaKey || e.altKey) return;
    const [row, step] = focus;
    const end = rows[row].cells.length - 1;
    const beatSteps = Math.max(1, Math.round(960 / stepOf(beat.pattern())));
    if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) nudge(row, step, e.key === "ArrowUp" ? 1 : -1);
    else if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
      const r = e.target.getBoundingClientRect();
      openRow(r.left, r.bottom);
    } else if (e.key === "Enter") toggle(row, step);
    else if (e.key === "Delete" || e.key === "Backspace") hitAt(row, step) && toggle(row, step);
    else {
      const to = { ArrowRight: [row, step + 1], ArrowLeft: [row, step - 1], ArrowDown: [row + 1, step], ArrowUp: [row - 1, step], Home: [row, 0], End: [row, end], PageDown: [row, step + beatSteps], PageUp: [row, step - beatSteps] }[e.key];
      if (!to || e.shiftKey) return;
      setFocus(...to);
      rows[focus[0]].cells[focus[1]].focus();
      beat.set({ note: rows[focus[0]].note });
    }
    e.preventDefault();
    e.stopPropagation();
  });

  let drawing = null;
  const drawBar = (e) => {
    const row = rows.findIndex((r) => r.note === beat.view.note);
    const first = bars.firstChild.getBoundingClientRect();
    const s = Math.floor((e.clientX - first.left) / first.width);
    if (row < 0 || !hitAt(row, s)) return;
    const m = MODES[beat.view.mode];
    const share = Math.max(0, Math.min(1, 1 - (e.clientY - first.top) / first.height));
    change(row, { [s]: m.set(Math.round(m.min + share * (m.max - m.min))) }, N_("Change Hit"), drawing);
  };
  bars.addEventListener("pointerdown", (e) => {
    if (e.button) return;
    e.preventDefault();
    drawing = `bars:${++gesture}`;
    bars.setPointerCapture(e.pointerId);
    drawBar(e);
  });
  bars.addEventListener("pointermove", (e) => drawing && drawBar(e));
  for (const type of ["pointerup", "pointercancel"]) bars.addEventListener(type, () => (drawing = null));

  function muteRow(note) {
    const id = ws.model().tracks[beat.track()].inst;
    beat.edit([{ op: "instrument.pad", id, note, set: { mute: !beat.kit().pads?.[note]?.mute } }], N_("Mute Sound"));
  }
  function soloRow(note) {
    const list = ws.session.rows?.[beat.track()] || [];
    ws.set({ rows: { ...ws.session.rows, [beat.track()]: list.includes(note) ? list.filter((n) => n !== note) : [...list, note] } });
  }

  // ------------------------------------------------------------------------------------------- menus
  const below = (control) => {
    const r = control.getBoundingClientRect();
    return [r.left, r.bottom + 2];
  };
  function openPatterns() {
    const p = beat.pattern();
    const list = patternsOf(ws);
    showContextMenu(ws.app, ...below(pattern), [
      ...list.map((x) => ({ label: t("Pattern {name}", { name: x.name }), checked: x.id === p.id, run: () => openPattern(ws, x.id) })),
      "-",
      { label: N_("New Pattern"), icon: "plus-lg", run: () => newPattern(ws) },
      { label: N_("Duplicate Pattern"), icon: "copy", run: () => newPattern(ws, { copy: true }) },
      { label: N_("Delete Pattern"), icon: "trash", disabled: list.length < 2, run: () => deletePattern(ws) },
    ], { label: N_("Patterns of this track") });
  }
  function openMore() {
    const p = beat.pattern();
    const { id, name: _name, ...fields } = p;
    const human = (label, value) => ({ label, checked: JSON.stringify(p.humanize || null) === JSON.stringify(value), run: () => beat.edit([{ op: "pattern.update", id, ...(value ? { set: { humanize: value } } : { unset: ["humanize"] }) }], N_("Change Feel")) });
    const notes = Object.keys(p.lanes);
    showContextMenu(ws.app, ...below(more), [
      { label: N_("Fill in the Last Beat"), icon: "stars", run: () => fillPattern(ws) },
      { label: N_("Feel"), items: HUMAN.map((x) => human(...x)) },
      { label: N_("Step Width"), items: GRIDS.map((g) => ({ label: GRID_NAMES[g], checked: stepOf(p) === g, disabled: Math.ceil(p.len / g) > MAX_STEPS, run: () => beat.edit(setGrid(p, id, g), N_("Change Step Width")) })) },
      "-",
      { label: N_("Copy Pattern"), icon: "copy", run: () => (copied = { pattern: fields }) },
      { label: N_("Paste Pattern"), icon: "clipboard", disabled: !copied?.pattern, run: () => beat.edit([{ op: "pattern.update", id, set: copied.pattern }], N_("Paste Pattern")) },
      { label: N_("Clear Pattern"), icon: "eraser", disabled: !notes.length, run: () => beat.edit([{ op: "pattern.update", id, set: { lanes: {} } }], N_("Clear Pattern")) },
    ], { label: N_("More for the Pattern") });
  }
  function openRow(x, y) {
    const p = beat.pattern();
    const note = beat.view.note;
    const steps = stepsOf(p);
    const beatSteps = Math.max(1, Math.round(960 / stepOf(p)));
    const edit = (ops, text) => () => beat.edit(ops, text);
    const lane = (hits) => [{ op: "pattern.lane", id: p.id, note, hits }];
    const cycle = cycleOf(p, note);
    const spread = (n) => lane(euclid(n, steps).map((s) => [s * stepOf(p), DEFAULT_VELOCITY]));
    const kit = beat.kit();
    showContextMenu(ws.app, x, y, [
      ...(kit ? [{ label: N_("Mute"), checked: !!kit.pads?.[note]?.mute, run: () => muteRow(note) }, { label: N_("Solo"), checked: (ws.session.rows?.[beat.track()] || []).includes(note), run: () => soloRow(note) }, "-"] : []),
      { label: N_("Fill the Row"), items: [[beatSteps, N_("Every Beat")], [2, N_("Every Second Step")], [1, N_("Every Step")]].map(([n, text]) => ({ label: text, run: edit(fillRow(p, p.id, note, n), N_("Fill Row")) })) },
      { label: N_("Spread Evenly"), items: [3, 5, 7, 9, 11].filter((n) => n < steps).map((n) => ({ label: t("{n} hits", { n }), run: edit(spread(n), N_("Fill Row")) })) },
      { label: N_("Row Repeats Every"), items: [{ label: N_("Whole Pattern"), checked: !cycle, run: () => setCycle(p, note, 0) }, ...[3, 4, 5, 6, 7, 8, 12].filter((n) => n < steps).map((n) => ({ label: t("{n} steps", { n }), checked: cycle === n, run: () => (beat.edit(repeatRow(p, p.id, note, n), N_("Repeat Row")), setCycle(p, note, n)) }))] },
      { label: N_("Move Earlier"), icon: "arrow-left", run: edit(shiftRow(p, p.id, note, -1), N_("Move Row")) },
      { label: N_("Move Later"), icon: "arrow-right", run: edit(shiftRow(p, p.id, note, 1), N_("Move Row")) },
      "-",
      { label: N_("Copy Row"), icon: "copy", run: () => (copied = { hits: p.lanes[note] || [] }) },
      { label: N_("Paste Row"), icon: "clipboard", disabled: !copied?.hits, run: () => beat.edit(lane(copied.hits), N_("Paste Row")) },
      { label: N_("Clear Row"), icon: "eraser", disabled: !p.lanes[note], run: edit(lane(null), N_("Clear Row")) },
    ], { label: rowName(beat.instrument(), note) });
  }

  const offs = [
    ws.on("model", render), ws.on("session", render), beat.on("view", render), ws.on("frame", place), ws.on("transport", place),
    beat.on("hit", ({ note }) => {
      const r = rows.find((x) => x.note === note);
      if (!r) return;
      r.head.classList.add("is-hit");
      clearTimeout(r.timer);
      r.timer = setTimeout(() => r.head.classList.remove("is-hit"), 110);
    }),
  ];
  render();
  return { el, destroy: () => offs.forEach((off) => off()) };
}

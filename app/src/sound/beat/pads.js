// The pads: sixteen per bank, played with the mouse, touch, pen, the computer keyboard or a MIDI controller.
//
//   mountPads(ws) → { el, destroy }
//
// How loud a pad sounds comes from where it is struck: near the top edge is loud, near the bottom edge is soft. A pen or
// a screen that measures pressure decides by pressure. The rows follow the notes of drum controllers: pad 1 is note 36
// at the bottom left. A kit with fewer sounds shows only those, close together, and a low panel gets more columns, so every
// pad is always whole. A track without a drum kit gets the notes of the song's key on its pads.
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { button, iconButton, selectField, sliderField } from "../../ui/controls.js";
import { showContextMenu } from "../../ui/menus.js";
import { roleOf } from "../../engine/sound/patterns.js";
import { beatOf } from "./state.js";
import { PAD_KEYS, connectMidi, keyNames } from "./input.js";
import { noteName, padNotes, rowName } from "./names.js";
import { addBeatTrack } from "./actions.js";

const BANKS = ["A", "B", "C", "D"];
const REPEATS = [[0, N_("No repeat")], [480, N_("Repeat 1/8")], [320, N_("Repeat 1/8 triplet")], [240, N_("Repeat 1/16")], [160, N_("Repeat 1/16 triplet")], [120, N_("Repeat 1/32")]];
const VOICES = [["kick", N_("Kick")], ["snare", N_("Snare")], ["clap", N_("Clap")], ["snap", N_("Finger snap")], ["rim", N_("Rim")], ["hat-closed", N_("Hat")], ["hat-open", N_("Open hat")], ["shaker", N_("Shaker")], ["ride", N_("Ride")], ["crash", N_("Crash")], ["tom", N_("Tom")], ["perc", N_("Perc")], ["cowbell", N_("Cowbell")], ["zap", N_("Zap")]];

export function mountPads(ws) {
  const beat = beatOf(ws);
  const held = new Map(); // key code or pointer → release
  let names = {};
  let midi = null;
  let tuning = false;
  let written = 0; // hits of the recording that just ended
  let said = 0;
  const touch = globalThis.matchMedia?.("(pointer: coarse)").matches;

  const grid = h("div.of-pads__grid", { role: "group", "aria-label": t("Pads") });
  const pads = Array.from({ length: 16 }, (_, i) => {
    const el = h("button.of-pad", { type: "button", dataset: { pad: i } }, h("span.of-pad__name"), h("kbd.of-pad__key", { "aria-hidden": "true" }));
    return { el, name: el.firstChild, key: el.lastChild, note: 36 + i, timer: 0 };
  });
  let columns = 0;
  let order = []; // the pads as they are seen, row by row; the tab order follows
  function arrange() {
    if (!main.clientHeight) return; // hidden
    const used = pads.filter((p) => !p.el.disabled);
    const [w, height] = [tuning ? Math.max(224, main.clientWidth / 2) : main.clientWidth - 16, main.clientHeight - 4];
    const most = Math.max(4, Math.min(used.length, Math.floor((w + 6) / 70)));
    const rows = (cols) => Math.ceil(used.length / cols);
    let cols = Math.min(4, Math.max(1, used.length));
    while (cols < most && rows(cols) * 54 - 6 > height) cols++;
    // all sixteen in four rows: as on a drum controller, the first one at the bottom left
    const next = used.length === 16 && cols === 4 ? [3, 2, 1, 0].flatMap((row) => pads.slice(row * 4, row * 4 + 4)) : used;
    grid.style.setProperty("--cols", cols);
    grid.style.setProperty("--rows", Math.max(1, rows(cols)));
    columns = cols;
    if (next.length === order.length && next.every((p, i) => p === order[i])) return;
    order = next;
    const focus = document.activeElement;
    grid.append(...order.map((p) => p.el), ...pads.filter((p) => !order.includes(p)).map((p) => p.el));
    if (grid.contains(focus)) focus.focus({ preventScroll: true });
  }

  const record = h("button.of-beat-record", { type: "button", "data-tip": t("Record what you play (Shift+R)"), onclick: () => beat.record() }, h("span.of-beat-record__dot", { "aria-hidden": "true" }), t("Record"));
  const repeat = selectField({ label: N_("Repeat while held"), value: 0, options: REPEATS.map(([value, label]) => ({ value, label })), onChange: (v) => beat.set({ repeat: Number(v) }), cls: "of-pads__repeat" });
  repeat.select.setAttribute("data-tip", t("Repeat while held"));
  const bank = selectField({ label: N_("Bank"), value: 0, options: BANKS.map((b, value) => ({ value, label: t("Bank {name}", { name: b }) })), onChange: (v) => beat.set({ bank: Number(v) }), cls: "of-pads__bank" });
  const tune = iconButton({ icon: "sliders", label: N_("Change the Sound of a Pad"), onClick: () => ((tuning = !tuning), render()) });
  const more = iconButton({ icon: "three-dots", label: N_("More for Pads"), onClick: () => openMore() });
  const bar = h("div.of-beat-bar", { role: "toolbar", "aria-label": t("Pads") }, record, repeat.el, bank.el, h("span.of-beat-bar__space"), tune, more);
  const hint = h("p.of-pads__hint", { role: "status" });
  const sound = h("div.of-pads__sound", { hidden: true });
  const empty = h("div.of-beat-empty", { hidden: true }, h("b", t("No instrument to play yet")), h("p", t("Add drums and tap along.")), button(N_("Add Drum Track"), () => addBeatTrack(ws), { icon: "plus-lg", variant: "primary" }));
  const main = h("div.of-pads__main", grid, sound);
  const el = h("div.of-pads", bar, main, hint, empty);

  // ------------------------------------------------------------------------------------------- playing
  const flash = (p, velocity) => {
    p.el.style.setProperty("--hit", String(0.35 + (velocity / 127) * 0.65));
    p.el.classList.add("is-hit");
    clearTimeout(p.timer);
    p.timer = setTimeout(() => p.el.classList.remove("is-hit"), 110);
  };
  const press = (key, p, velocity, when) => {
    held.get(key)?.();
    held.set(key, beat.hit(p.note, velocity, { when }));
    if (beat.view.note !== p.note) beat.set({ note: p.note });
  };
  const release = (key) => {
    held.get(key)?.();
    held.delete(key);
  };
  const strength = (e, target) => {
    if ((e.pointerType === "pen" || e.pointerType === "touch") && e.pressure > 0 && e.pressure < 1 && e.pressure !== 0.5) return 30 + e.pressure * 97;
    const r = target.getBoundingClientRect();
    return 45 + 82 * Math.max(0, Math.min(1, 1.1 - (e.clientY - r.top) / r.height));
  };
  grid.addEventListener("pointerdown", (e) => {
    const target = e.target.closest(".of-pad");
    if (!target || e.button) return;
    e.preventDefault(); // the focus stays where it was, so Space goes on starting and stopping
    if (target.hasPointerCapture?.(e.pointerId)) target.releasePointerCapture(e.pointerId);
    press(`p${e.pointerId}`, pads[target.dataset.pad], strength(e, target), e.timeStamp);
  });
  const up = (e) => release(`p${e.pointerId}`);
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, up);
  // Enter, Space and screen readers click; the pointer has played already
  grid.addEventListener("click", (e) => {
    const target = e.target.closest(".of-pad");
    if (target && e.detail === 0) press("click", pads[target.dataset.pad], 100, e.timeStamp), release("click");
  });
  grid.addEventListener("contextmenu", (e) => {
    const target = e.target.closest(".of-pad");
    if (!target) return;
    e.preventDefault();
    beat.set({ note: pads[target.dataset.pad].note });
    padMenu(e.clientX, e.clientY);
  });
  grid.addEventListener("keydown", (e) => {
    const i = order.findIndex((p) => p.el === e.target);
    const next = { ArrowLeft: i % columns ? i - 1 : -1, ArrowRight: (i + 1) % columns ? i + 1 : -1, ArrowUp: i - columns, ArrowDown: i + columns }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    order[next]?.el.focus();
  });

  const inside = () => el.contains(document.activeElement);
  const offKey = ws.onKey((e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.code === "KeyR" && e.shiftKey) return beat.record(), true;
    if (e.shiftKey) return false;
    const mine = beat.view.keys || inside();
    const i = PAD_KEYS.indexOf(e.code);
    if (mine && i >= 0) {
      if (!e.repeat) press(e.code, pads[i], 104, e.timeStamp);
      return true;
    }
    if (mine && beat.view.keys && e.key === "Escape") return beat.set({ keys: false }), true;
    if (e.repeat) return false;
    if (e.code === "KeyK") return beat.set({ keys: !beat.view.keys }), true;
    if (e.code === "KeyR") return beat.record(), true;
    return false;
  });
  const keyup = (e) => release(e.code);
  const quiet = () => [...held.keys()].forEach(release);
  window.addEventListener("keyup", keyup);
  window.addEventListener("blur", quiet);

  // ------------------------------------------------------------------------------------------- menus
  const at = (control) => {
    const r = control.getBoundingClientRect();
    return [r.left, r.bottom + 2];
  };
  function openMore() {
    const v = beat.view;
    const timing = (strength, label) => ({ label, checked: v.strength === strength, run: () => beat.set({ strength }) });
    showContextMenu(ws.app, ...at(more), [
      { label: N_("Typing Keys Play the Pads"), checked: v.keys, shortcut: "K", run: () => beat.set({ keys: !v.keys }) },
      { label: N_("Always Full Loudness"), checked: v.full, run: () => beat.set({ full: !v.full }) },
      { label: N_("Timing of Recorded Hits"), items: [timing(1, N_("On the Grid")), timing(0.5, N_("Halfway to the Grid")), timing(0, N_("As Played"))] },
      { label: N_("Bank"), items: BANKS.map((name, i) => ({ label: t("Bank {name}", { name }), checked: v.bank === i, run: () => beat.set({ bank: i }) })) },
      "-",
      midi ? { label: N_("Disconnect MIDI"), run: () => (midi.close(), (midi = null), render()) } : { label: N_("Connect MIDI Keyboard or Pads…"), icon: "keyboard", run: () => connect() },
    ], { label: N_("More for Pads") });
  }
  async function connect() {
    try {
      midi = await connectMidi(beat, { onChange: () => midi && render() });
      const list = midi.names();
      ws.app.toast(list.length ? t("Connected: {names}", { names: list.join(", ") }) : t("Ready for MIDI. Plug in a keyboard or pads and play."), "success", 4000);
    } catch (err) {
      ws.app.toast(err.message, "warning", 6000);
    }
    render();
  }
  function padMenu(x, y) {
    const inst = beat.kit();
    if (!inst) return;
    const { note } = beat.view;
    const pad = inst.pads?.[note];
    const alone = ws.session.rows?.[beat.track()] || [];
    showContextMenu(ws.app, x, y, [
      { label: N_("Mute"), checked: !!pad?.mute, run: () => setPad({ mute: !pad?.mute }, N_("Mute Sound")) },
      { label: N_("Solo"), checked: alone.includes(note), run: () => ws.set({ rows: { ...ws.session.rows, [beat.track()]: alone.includes(note) ? alone.filter((n) => n !== note) : [...alone, note] } }) },
      "-",
      { label: N_("Change the Sound of a Pad"), icon: "sliders", run: () => ((tuning = true), render()) },
    ], { label: N_("Pad") });
  }

  // ------------------------------------------------------------------------------------------- the sound of a pad
  const instId = () => ws.model().tracks[beat.track()].inst;
  const setPad = (set, label, coalesce) => beat.edit([{ op: "instrument.pad", id: instId(), note: beat.view.note, set }], label, coalesce && `pad:${instId()}:${beat.view.note}:${coalesce}`);
  const setParam = (key, value) => setPad({ params: { ...beat.kit().pads?.[beat.view.note]?.params, [key]: value } }, N_("Change Sound"), key);
  /** A control that runs over factors is shown as 0 to 100. */
  const curve = (min, max) => ({ to: (v) => (Math.log(v / min) / Math.log(max / min)) * 100, from: (x) => Number((min * (max / min) ** (x / 100)).toPrecision(4)) });
  const share = { to: (v) => v * 100, from: (x) => x / 100 };
  const CONTROLS = [
    ["decay", N_("Length"), 1, curve(0.1, 8)], ["tone", N_("Brightness"), 0.5, share], ["snap", N_("Attack"), 0.5, share],
    ["drive", N_("Grit"), 0, share], ["cutoff", N_("Muffle"), 20000, { to: (v) => 100 - curve(60, 20000).to(v), from: (x) => curve(60, 20000).from(100 - x) }],
  ];
  let fields = null; // { key, set(pad) }
  function renderSound() {
    const inst = beat.kit();
    sound.hidden = !tuning || !inst;
    main.classList.toggle("is-tuning", !sound.hidden);
    if (sound.hidden) return void (fields = null);
    const { note } = beat.view;
    const pad = inst.pads?.[note] || {};
    const key = `${instId()}/${note}/${pad.src || ""}`;
    if (fields?.key !== key) {
      const slide = (o) => sliderField({ ...o, onInput: o.set, onChange: o.set });
      const voice = selectField({ label: N_("Sound"), value: pad.voice || "", options: VOICES.map(([value, label]) => ({ value, label })), onChange: (v) => setPad({ voice: v, name: pad.name || t(VOICES.find((x) => x[0] === v)[1]) }, N_("Change Sound")) });
      const gain = slide({ label: N_("Volume"), min: -36, max: 12, step: 0.5, unit: "dB", precision: 1, value: pad.gain || 0, set: (v) => setPad({ gain: v }, N_("Change Volume"), "gain") });
      const pitch = slide({ label: N_("Pitch"), min: -24, max: 24, step: 1, value: pad.tune || 0, set: (v) => setPad({ tune: v }, N_("Change Sound"), "tune") });
      const list = CONTROLS.map(([id, label, usual, scale]) => ({ id, usual, scale, field: slide({ label, min: 0, max: 100, value: scale.to(pad.params?.[id] ?? usual), set: (x) => setParam(id, scale.from(x)) }) }));
      const pan = slide({ label: N_("Left and right"), min: -100, max: 100, value: Math.round((pad.pan || 0) * 100), set: (v) => setPad({ pan: v / 100 }, N_("Change Position"), "pan") });
      const choke = selectField({ label: N_("Stops the others in"), value: pad.choke || 0, options: [{ value: 0, label: N_("No group") }, ...[1, 2, 3, 4].map((n) => ({ value: n, label: t("Group {n}", { n }) }))], onChange: (v) => setPad({ choke: Number(v) }, N_("Change Choke Group")) });
      const title = h("b");
      sound.replaceChildren(title, ...(pad.src ? [] : [voice.el]), gain.el, pitch.el, ...list.map((c) => c.field.el), pan.el, h("label.of-pads__choke", h("span", t("Stops the others in")), choke.el));
      fields = {
        key,
        set(p) {
          title.textContent = rowName(inst, note);
          gain.set(p.gain || 0);
          pitch.set(p.tune || 0);
          pan.set(Math.round((p.pan || 0) * 100));
          for (const c of list) c.field.set(Math.round(c.scale.to(p.params?.[c.id] ?? c.usual)));
        },
      };
    }
    fields.set(pad);
  }

  // ------------------------------------------------------------------------------------------- drawing
  function render() {
    const inst = beat.instrument();
    empty.hidden = !!inst;
    main.hidden = bar.hidden = hint.hidden = !inst;
    if (!inst) return;
    const kit = beat.kit();
    const notes = kit ? pads.map((_, i) => 36 + beat.view.bank * 16 + i) : padNotes(ws.model().key, beat.view.bank);
    const alone = ws.session.rows?.[beat.track()] || [];
    const keys = beat.view.keys;
    pads.forEach((p, i) => {
      p.note = notes[i];
      const pad = kit?.pads?.[p.note];
      const name = kit ? (pad ? rowName(kit, p.note) : "") : noteName(p.note);
      const muted = !!kit && (!!pad?.mute || (alone.length > 0 && !alone.includes(p.note)));
      p.name.textContent = name;
      p.key.textContent = names[PAD_KEYS[i]] || "";
      p.el.dataset.role = kit ? (pad ? roleOf(pad, p.note) : "none") : "bass";
      p.el.disabled = p.el.hidden = !!kit && !pad;
      p.el.classList.toggle("is-muted", muted);
      p.el.classList.toggle("is-chosen", p.note === beat.view.note);
      p.el.setAttribute("aria-label", name ? (muted ? t("{name}, muted", { name }) : name) : t("Empty pad"));
    });
    grid.classList.toggle("has-keys", keys);
    record.setAttribute("aria-pressed", String(beat.recording));
    tune.hidden = !kit;
    // most kits fill one bank; the choice shows when there is more, and is in the menu always
    bank.el.hidden = !beat.view.bank && (!kit || !Object.keys(kit.pads || {}).some((n) => n < 36 || n > 51));
    bank.set(beat.view.bank);
    tune.setAttribute("aria-pressed", String(tuning));
    tune.classList.toggle("active", tuning);
    hint.textContent = written ? t("{n, plural, one {# hit} other {# hits}} recorded. One undo takes them back.", { n: written }) : beat.recording ? t("Recording. Everything you play is written into the pattern.") : midi?.names().length ? t("Playing from {names}", { names: midi.names().join(", ") }) : keys && !touch ? t("Tap a pad or use the keys shown on it. Press Record and it is written down. Esc frees the keys.") : touch ? t("Tap a pad. Near the top it is louder. Press Record and it is written down.") : t("Tap a pad. Near the top it is louder. K lets the typing keys play.");
    renderSound();
    arrange();
  }
  const sized = new ResizeObserver(arrange);
  sized.observe(main);
  const offs = [
    ws.on("model", render), ws.on("session", render), beat.on("view", render), beat.on("record", (e) => {
      written = e?.count || 0;
      render();
      clearTimeout(said);
      if (written) said = setTimeout(() => ((written = 0), render()), 5000);
    }),
    beat.on("hit", ({ note, velocity }) => {
      const p = pads.find((x) => x.note === note);
      if (p) flash(p, velocity);
    }),
    offKey,
  ];
  keyNames().then((n) => ((names = n), render()));
  render();
  return {
    el,
    destroy() {
      offs.forEach((off) => off());
      sized.disconnect();
      clearTimeout(said);
      quiet();
      midi?.close();
      for (const type of ["pointerup", "pointercancel"]) window.removeEventListener(type, up);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", quiet);
    },
  };
}

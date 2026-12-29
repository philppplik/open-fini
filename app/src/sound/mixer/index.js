// The mixing desk: a strip for every track, buses beside them, the master at the right end.
//
//   mountMixer(ws) → { el, destroy, show }         COMMANDS (commands/sound.js)
//
// The chosen strips are wide and show inserts and sends; the others are narrow, so a big song fits and a small one
// stays calm. "Wide strips" opens all of them. Left and right change the strip, the fader and the knobs have keys of
// their own (controls.js), and the number under a fader takes a value in dB.
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { showContextMenu } from "../../ui/menus.js";
import { MASTER, own, trackList } from "../../engine/sound/model.js";
import { ICONS, RECORDS, armTracks, armed, busesFor, change, muteTracks, openEffect, sendToNewRoom, setSend, soloTracks, trackColors, trackName } from "../arrange/tracks.js";
import { formatPan } from "../arrange/automation.js";
import { trackItems } from "../arrange/commands.js";
import { formatDb, levelAt, makeFader, makeKnob, makeMeter, parseDb, place } from "./controls.js";
import { effectItems, effectMenu, setEffectOn } from "./devices.js";
import { effectName } from "./names.js";

const isOpen = (ws) => !!ws.app.dock?.isOpen("sound-mixer");
export const COMMANDS = [
  { id: "sound.mixer", label: N_("Mixer"), icon: "sliders2", shortcut: "X", menu: "Playback", group: 6, run: (ws) => ws.app.dock?.showPanel("sound-mixer"), checked: isOpen },
  { id: "sound.mixer.wide", label: N_("Wide Mixer Strips"), icon: "layout-three-columns", menu: "Playback", group: 6, run: (ws) => ((ws.session.view.wide = !ws.session.view.wide), ws.set({ view: ws.session.view })), checked: (ws) => !!ws.session.view.wide },
];
const TICKS = [12, 6, 0, -6, -12, -24, -40, -60];

export function mountMixer(ws) {
  const row = h("div.of-mixer__strips", { role: "group", "aria-label": t("Mixer") });
  const el = h("div.of-mixer", row);
  let strips = new Map(); // track → strip
  let shape = "";
  let raf = 0;

  function strip(id, wide) {
    const track = ws.model().tracks[id];
    const master = id === MASTER;
    const named = (text) => t("{name}: {control}", { name: trackName(ws.model(), id), control: text });
    const toggle = (letter, label, cls, run) => h("button.of-strip__toggle", { type: "button", class: cls, "aria-label": named(t(label)), "data-tip": t(label), onclick: (e) => (e.stopPropagation(), run(e)) }, letter);
    const mute = toggle("M", N_("Mute"), "is-mute", () => muteTracks(ws, [id]));
    const solo = master ? null : toggle("S", N_("Solo"), "is-solo", (e) => soloTracks(ws, [id], { only: e.ctrlKey || e.metaKey }));
    const arm = !RECORDS.includes(track.type) ? null : toggle("●", N_("Ready to record"), "is-arm", () => armTracks(ws, [id]));
    const fader = makeFader({ label: named(t("Volume")), onInput: change(ws, id, "gain", N_("Change Volume")) });
    const pan = makeKnob({ label: named(t("Left and right")), min: -1, max: 1, reset: 0, step: 0.01, format: formatPan, onInput: change(ws, id, "pan", N_("Change Position")), cls: "is-pan" });
    const meter = makeMeter();
    const level = h("input.of-strip__db", { type: "text", inputMode: "decimal", "aria-label": named(t("Volume in decibels")) });
    level.addEventListener("focus", () => level.select());
    level.addEventListener("keydown", (e) => {
      e.stopPropagation();
      const now = ws.model().tracks[id].gain;
      if (e.key === "Enter" || e.key === "Escape") {
        if (e.key === "Escape") level.value = formatDb(now);
        fader.el.focus();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        change(ws, id, "gain", N_("Change Volume"))(Math.max(-144, Math.min(12, Number((now + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 0.1 : 0.5)).toFixed(1)))));
        level.value = formatDb(ws.model().tracks[id].gain);
      }
    });
    level.addEventListener("change", () => {
      const v = parseDb(level.value);
      if (v !== null) change(ws, id, "gain", N_("Change Volume"))(Math.round(v * 10) / 10);
      level.value = formatDb(ws.model().tracks[id].gain);
    });
    const name = h("button.of-strip__name", { type: "button", onclick: () => ws.set({ tracks: [id], clips: [] }) }, h("sl-icon", { name: ICONS[track.type], "aria-hidden": "true" }), h("span"));
    const inserts = h("div.of-strip__slots", { role: "group", "aria-label": named(t("Effects")) });
    const sends = master ? null : h("div.of-strip__slots.is-sends", { role: "group", "aria-label": named(t("Sends")) });
    const scale = h("div.of-strip__scale", { "aria-hidden": "true" }, ...TICKS.map((dB) => h("span", { style: { bottom: `${place(dB) * 100}%` } }, String(Math.abs(dB)))));
    const box = h(
      "div.of-strip",
      { role: "group", class: `${wide ? "is-wide" : ""}${master ? " is-master" : ""}`, dataset: { strip: id } },
      wide ? h("div.of-strip__racks", h("span.of-strip__title", t("Effects")), inserts, sends && h("span.of-strip__title", t("Sends")), sends) : null,
      h("div.of-strip__desk", pan.el, h("div.of-strip__lane", fader.el, meter.el, scale), level, h("div.of-strip__buttons", mute, solo, arm)),
      name,
    );
    let racks = "";
    const knobs = new Map();

    function fillRacks(m) {
      const x = m.tracks[id];
      const buses = master ? [] : busesFor(m, id);
      const next = `${x.fx.map((k) => m.effects[k].type)}|${x.fx}|${buses.map((b) => b.id + b.name)}|${(x.sends || []).map((s) => s.to)}`;
      if (next !== racks) {
        racks = next;
        knobs.clear();
        inserts.replaceChildren(
          ...x.fx.map((k) => {
            const open = h("button.of-strip__slot", { type: "button", dataset: { effect: k }, onclick: () => openEffect(ws, id, k) }, effectName(m.effects[k].type));
            const power = h("button.of-strip__power", { type: "button", "aria-label": t("{name} on", { name: effectName(m.effects[k].type) }), onclick: () => setEffectOn(ws, k, !ws.model().effects[k].on) });
            const line = h("div.of-strip__insert", power, open);
            line.addEventListener("contextmenu", (e) => (e.preventDefault(), e.stopPropagation(), showContextMenu(ws.app, e.clientX, e.clientY, effectItems(ws, id, k), { label: effectName(m.effects[k].type) })));
            return line;
          }),
          h("button.of-strip__slot.is-empty", { type: "button", "aria-label": named(t("Add Effect")), onclick: (e) => menuAt(e.currentTarget, effectMenu(ws, id), t("Add Effect")) }, "+"),
        );
        sends?.replaceChildren(
          ...x.sends.map((s) => {
            const label = trackName(m, s.to);
            const knob = makeKnob({ label: named(t("Send to {name}", { name: label })), min: 0, max: 1, reset: place(-12), step: 0.005, format: (v) => `${formatDb(levelOf(v))} dB`, onInput: (v) => setSend(ws, id, s.to, levelOf(v)), cls: "is-small" });
            knobs.set(s.to, knob);
            return h("div.of-strip__send", knob.el, h("span", label), h("button.of-strip__remove", { type: "button", "aria-label": t("Remove the send to {name}", { name: label }), onclick: () => setSend(ws, id, s.to, null) }, "×"));
          }),
          h("button.of-strip__slot.is-empty", { type: "button", "aria-label": named(t("Add Send")), onclick: (e) => menuAt(e.currentTarget, sendMenu(id), t("Add Send")) }, "+"),
        );
      }
      for (const line of inserts.querySelectorAll("[data-effect]")) {
        const { on } = m.effects[line.dataset.effect];
        line.parentElement.classList.toggle("is-off", !on);
        line.previousSibling.setAttribute("aria-pressed", String(on));
      }
      for (const s of x.sends || []) knobs.get(s.to)?.set(place(s.gain));
    }

    return {
      box, wide, meter,
      update(m, colors) {
        const x = m.tracks[id];
        const text = trackName(m, id);
        const chosen = ws.session.tracks.includes(id);
        box.style.setProperty("--color", colors[id]);
        box.classList.toggle("is-chosen", chosen);
        box.classList.toggle("is-muted", x.mute || (!master && ws.session.solo.length > 0 && !ws.session.solo.includes(id) && x.type !== "bus"));
        box.setAttribute("aria-label", text);
        name.lastChild.textContent = text;
        name.setAttribute("aria-pressed", String(chosen));
        name.dataset.tip = text;
        fader.set(x.gain);
        pan.set(x.pan);
        if (document.activeElement !== level) level.value = formatDb(x.gain);
        const pressed = (b, on) => b?.setAttribute("aria-pressed", String(!!on));
        pressed(mute, x.mute);
        pressed(solo, ws.session.solo.includes(id));
        pressed(arm, armed(ws).includes(id));
        if (wide) fillRacks(m);
      },
    };
  }

  const menuAt = (b, items, label) => {
    const r = b.getBoundingClientRect();
    showContextMenu(ws.app, r.left, r.bottom + 2, items, { label });
  };
  const sendMenu = (id) => {
    const m = ws.model();
    const has = m.tracks[id].sends.map((s) => s.to);
    const list = busesFor(m, id).filter((b) => !has.includes(b.id)).map((b) => ({ label: b.name, run: () => setSend(ws, id, b.id, -12) }));
    return [...list, ...(list.length ? ["-"] : []), { label: N_("New Bus with Reverb"), icon: "plus-lg", run: () => sendToNewRoom(ws, id) }];
  };

  function update() {
    const m = ws.model();
    const list = trackList(m);
    const ids = [...list.filter((x) => x.type !== "bus"), ...list.filter((x) => x.type === "bus")].map((x) => x.id).concat(MASTER);
    const wide = (id) => !!ws.session.view.wide || ws.session.tracks.includes(id);
    const next = ids.map((id) => `${id}:${m.tracks[id].type}:${wide(id)}`).join();
    if (next !== shape) {
      const active = row.contains(document.activeElement) ? document.activeElement : null;
      const at = active?.closest("[data-strip]")?.dataset.strip;
      const cls = active?.className;
      shape = next;
      const before = strips;
      strips = new Map(ids.map((id) => [id, before.get(id)?.wide === wide(id) && before.get(id).type === m.tracks[id].type ? before.get(id) : Object.assign(strip(id, wide(id)), { type: m.tracks[id].type })]));
      // strips that stay are not taken out of the page, so a fader that is held stays held
      const boxes = [...strips.values()].map((s) => s.box);
      for (const child of [...row.children]) if (!boxes.includes(child)) child.remove();
      boxes.forEach((b, i) => row.children[i] !== b && row.insertBefore(b, row.children[i] || null));
      if (at && !row.contains(document.activeElement)) strips.get(at)?.box.querySelector(`.${(cls || "of-strip__name").split(" ")[0]}`)?.focus({ preventScroll: true });
    }
    const colors = trackColors(m);
    for (const s of strips.values()) s.update(m, colors);
  }

  // ------------------------------------------------------------------------------------------------- meters

  const reduced = () => document.documentElement.classList.contains("of-reduce-motion");
  /** Runs while there is something to see: also for pads while the song rests, and until the last peak has fallen. */
  function levels(now) {
    raf = 0;
    if (!el.offsetParent) return;
    const m = ws.runtime.meters();
    const still = reduced();
    let moving = ws.transport.playing;
    for (const [id, s] of strips) {
      const p = (id === MASTER ? m.master : m.tracks[id])?.peak || [-Infinity, -Infinity];
      s.meter.draw(p, now, still);
      if (p[0] > -100 || p[1] > -100 || !s.meter.idle()) moving = true;
    }
    if (moving) raf = requestAnimationFrame(levels);
  }
  const wakeUp = () => (raf ||= requestAnimationFrame(levels));
  // pads and keys sound without an event of the transport
  const watch = setInterval(() => !raf && el.offsetParent && Object.values(ws.runtime.meters().tracks).some((x) => x.peak[0] > -100 || x.peak[1] > -100) && wakeUp(), 150);

  row.addEventListener("keydown", (e) => {
    const id = e.target.closest("[data-strip]")?.dataset.strip;
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!id || !by || !e.target.closest(".of-strip__name")) return;
    e.preventDefault();
    e.stopPropagation();
    const ids = [...strips.keys()];
    const to = ids[ids.indexOf(id) + by];
    if (!to) return;
    ws.set({ tracks: [to], clips: [] });
    const { box } = strips.get(to);
    box.querySelector(".of-strip__name").focus();
    box.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  row.addEventListener("contextmenu", (e) => {
    const id = e.target.closest("[data-strip]")?.dataset.strip;
    if (!id || id === MASTER || !own(ws.model().tracks, id) || !ws.timeline) return;
    e.preventDefault();
    if (!ws.session.tracks.includes(id)) ws.set({ tracks: [id], clips: [] });
    showContextMenu(ws.app, e.clientX, e.clientY, ["sound.mixer.wide", "-", ...trackItems(ws.timeline, id)], { label: t("Track") });
  });
  row.addEventListener("wheel", (e) => {
    if (e.deltaX || e.shiftKey || !e.deltaY || row.scrollWidth <= row.clientWidth) return;
    e.preventDefault();
    row.scrollLeft += e.deltaY;
  }, { passive: false });

  const themed = new MutationObserver(() => {
    for (const s of strips.values()) s.meter.recolor();
    wakeUp();
  });
  themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  const sized = new ResizeObserver(wakeUp);
  sized.observe(el);
  const offs = [
    ws.on("model", update),
    ws.on("session", update),
    ws.on("frame", wakeUp),
    ws.on("transport", () => {
      if (ws.transport.playing) for (const s of strips.values()) s.meter.clear();
      wakeUp();
    }),
  ];
  update();
  return {
    el,
    show: () => (update(), wakeUp()),
    destroy() {
      clearInterval(watch);
      cancelAnimationFrame(raf);
      themed.disconnect();
      sized.disconnect();
      offs.forEach((off) => off());
    },
  };
}
const levelOf = (x) => Math.round(levelAt(x) * 10) / 10;

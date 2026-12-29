// The details panel: everything about the chosen track or clip, in plain words. Effects are in mixer/devices.js.
//
//   mountDetails(ws) → { el, show }
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { sliderField } from "../../ui/controls.js";
import { MASTER, own } from "../../engine/sound/model.js";
import { clipSpan } from "../../engine/sound/validate.js";
import { formatClock } from "../../engine/sound/time.js";
import { mountDevices } from "../mixer/devices.js";
import { records, armTracks, armed, busesFor, change, muteTracks, sendToNewRoom, setSend, soloTracks, trackName } from "./tracks.js";
import { clipName } from "./index.js";

const slide = (o) => sliderField({ ...o, onInput: o.set, onChange: o.set });
const group = (title, ...content) => h("section.of-sound-details__group", h("h3", title), ...content);
const check = (label, set) => {
  const el = h("sl-switch", { size: "small" }, label);
  el.addEventListener("sl-change", () => set(el.checked));
  return el;
};

export function mountDetails(ws) {
  const el = h("div.of-sound-details");
  const devices = mountDevices(ws);
  let shown = null; // what the fields belong to: they stay while only values change, so a drag is not cut off
  let update = () => {};

  const nameField = (set) => {
    const input = h("input.of-sound-details__name", { type: "text", maxLength: 120, "aria-label": t("Name"), onchange: () => input.value.trim() && set(input.value.trim()) });
    return { input, set: (v) => document.activeElement !== input && (input.value = v) };
  };

  function trackFields(id) {
    const m = ws.model();
    const { type } = m.tracks[id];
    const name = nameField(change(ws, id, "name", N_("Rename Track")));
    name.input.disabled = id === MASTER;
    const gain = slide({ label: N_("Volume"), min: -60, max: 12, step: 0.5, unit: "dB", precision: 1, set: change(ws, id, "gain", N_("Change Volume")) });
    const pan = slide({ label: N_("Left and right"), min: -100, max: 100, set: (v) => change(ws, id, "pan", N_("Change Position"))(v / 100) });
    const mute = check(t("Mute"), () => muteTracks(ws, [id]));
    const solo = check(t("Solo"), () => soloTracks(ws, [id]));
    const arm = check(t("Ready to record"), () => armTracks(ws, [id]));
    const switches = h("div.of-sound-details__switches", mute, id === MASTER ? null : solo, records(ws, { type }) ? arm : null);
    const routing = id === MASTER ? null : routes(id);
    el.replaceChildren(name.input, gain.el, pan.el, switches, group(t("Effects"), devices.el), ...(routing ? [routing.el] : []));
    update = (model) => {
      const x = model.tracks[id];
      name.set(id === MASTER ? t("Master") : x.name);
      gain.set(x.gain);
      pan.set(Math.round(x.pan * 100));
      mute.checked = x.mute;
      solo.checked = ws.session.solo.includes(id);
      arm.checked = armed(ws).includes(id);
      devices.update(id);
      routing?.update(model);
    };
  }

  /** Where the sound goes: sends to buses, and the output. */
  function routes(id) {
    const box = h("div.of-sound-details__sends");
    const out = h("select", { "aria-label": t("Output"), onchange: () => (ws.run({ op: "track.update", id, set: { out: out.value } }, N_("Change Output")), out.blur()) });
    const room = h("button.of-btn", { type: "button", onclick: () => sendToNewRoom(ws, id) }, h("sl-icon", { name: "plus-lg", "aria-hidden": "true" }), t("Send to a new reverb"));
    let shape = null;
    let sliders = [];
    return {
      el: group(t("Sends and output"), box, room, h("label.of-sound-details__row", h("span", t("Output")), out)),
      update(model) {
        const buses = busesFor(model, id);
        const next = buses.map((b) => `${b.id}:${b.name}`).join() + model.tracks[id].out;
        if (next !== shape) {
          shape = next;
          sliders = buses.map((b) => [b.id, slide({ label: b.name, min: -60, max: 12, step: 0.5, unit: "dB", precision: 1, value: -60, set: (v) => setSend(ws, id, b.id, v <= -60 ? null : v) })]);
          box.replaceChildren(...sliders.map(([, s]) => s.el));
          out.replaceChildren(...[MASTER, ...buses.map((b) => b.id)].map((x) => h("option", { value: x }, trackName(model, x))));
        }
        out.value = model.tracks[id].out;
        for (const [to, s] of sliders) s.set(model.tracks[id].sends.find((x) => x.to === to)?.gain ?? -60);
      },
    };
  }

  function clipFields(id) {
    const m = ws.model();
    const c0 = m.clips[id];
    const put = (field, text) => (value) => ws.run({ op: "clip.update", id, set: { [field]: value } }, text, { coalesce: `${id}.${field}` });
    const name = nameField(put("name", N_("Rename Clip")));
    const place = h("p.of-sound-details__place");
    const gain = slide({ label: N_("Volume"), min: -60, max: 12, step: 0.5, unit: "dB", precision: 1, set: put("gain", N_("Change Clip Volume")) });
    const mute = check(t("Mute"), (on) => ws.run({ op: "clip.update", id, ...(on ? { set: { mute: true } } : { unset: ["mute"] }) }, on ? N_("Mute Clip") : N_("Unmute Clip")));
    const extra = [];
    const sets = [];
    if (c0.type === "pattern") {
      const transpose = slide({ label: N_("Pitch in semitones"), min: -24, max: 24, set: put("transpose", N_("Transpose Clip")) });
      extra.push(transpose.el, h("button.of-btn", { type: "button", onclick: () => ws.app.dock?.showPanel("sound-steps") }, t("Open in the step grid")));
      sets.push((c) => transpose.set(c.transpose || 0));
    } else if (c0.type === "audio") {
      const fade = (side, text) => {
        const s = slide({ label: text, min: 0, max: 86400, step: 0.01, unit: "s", precision: 2, set: (v) => {
          const c = ws.model().clips[id];
          const span = clipSpan(ws.model(), c);
          const next = [...c.fade];
          next[side] = Math.round(Math.max(0, Math.min(c.frames - next[1 - side], (v * ws.model().rate * c.frames) / span.len)));
          put("fade", N_("Change Fade"))(next);
        } });
        sets.push((c, model) => {
          const seconds = clipSpan(model, c).len / model.rate;
          s.limit(Math.max(0.01, Math.round(seconds * (1 - c.fade[1 - side] / c.frames) * 100) / 100)); // up to the other fade
          s.set((c.fade[side] / c.frames) * seconds);
        });
        return s.el;
      };
      const tune = slide({ label: N_("Pitch in semitones"), min: -24, max: 24, step: 0.1, precision: 1, set: put("semitones", N_("Transpose Clip")) });
      const speed = slide({ label: N_("Speed"), min: 25, max: 400, unit: "%", set: (v) => put("speed", N_("Change Speed"))(v / 100) });
      const reverse = check(t("Play backwards"), put("reverse", N_("Reverse Clip")));
      extra.push(fade(0, N_("Fade in")), fade(1, N_("Fade out")), tune.el, speed.el, reverse);
      sets.push((c) => (tune.set(c.semitones || 0), speed.set(Math.round((c.speed || 1) * 100)), (reverse.checked = !!c.reverse)));
    }
    el.replaceChildren(name.input, place, gain.el, ...extra, mute);
    update = (model) => {
      const c = model.clips[id];
      const span = clipSpan(model, c);
      name.set(clipName(model, c));
      place.textContent = t("{from} to {to}, {length}", { from: ws.timeline?.axis.format(ws.timeline.axis.fromFrames(span.start)) ?? formatClock(span.start, model.rate), to: ws.timeline?.axis.format(ws.timeline.axis.fromFrames(span.end)) ?? formatClock(span.end, model.rate), length: formatClock(span.len, model.rate) });
      gain.set(c.gain);
      mute.checked = !!c.mute;
      sets.forEach((f) => f(c, model));
    };
  }

  function render() {
    const m = ws.model();
    const clip = ws.session.clips.at(-1);
    const track = ws.session.tracks.at(-1);
    const next = own(m.clips, clip) ? `c:${clip}` : own(m.tracks, track) ? `t:${track}` : "";
    if (next !== shown) {
      shown = next;
      if (!next) update = () => {};
      if (!next) return el.replaceChildren(h("div.of-empty", t("Select a track to change its name, volume and position.")));
      if (next[0] === "c") clipFields(clip);
      else trackFields(track);
    }
    update(m);
  }
  ws.on("model", render);
  ws.on("session", render);
  ws.on("frame", devices.levels);
  render();
  return { el, show: render };
}

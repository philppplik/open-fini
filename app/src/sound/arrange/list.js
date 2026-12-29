// The clips of the current track as a list that nobody sees but everybody can use: a screen reader reads it, and it
// holds the keyboard for the timeline. While automation is shown its points stand at the end of the list.
//
//   mountClipList(tl) → { el, update(), focus() }
//
//   ←  →               move the clip by one line of the grid          Mod+← →        the clip before or after
//   Shift+← →          trim its end                                    Mod+Shift+← → trim its start
//   ↑  ↓               another track                                   Mod+↑ ↓        move the clip to another track
//   Home, End          first and last clip                             F2             rename
//   + −                zoom                                            Escape         nothing chosen
// Letters and Enter do what they do everywhere in the studio (commands.js, workspace.js).
// On a point of a curve ← → moves it in time and ↑ ↓ changes its value.
// A screen reader reads the clip again after each change, with its new place.
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { isMac } from "../../core/util.js";
import { showContextMenu } from "../../ui/menus.js";
import { own } from "../../engine/sound/model.js";
import { formatClock, meterAt, ticksToBeats, barTicks } from "../../engine/sound/time.js";
import { moveOps, pointOps, trimOps } from "./edits.js";
import { clipItems } from "./commands.js";
import { clipName } from "./tracks.js";

const SHOWN = 100; // options on each side of the current clip

export function mountClipList(tl) {
  const { ws } = tl;
  const el = h("div.of-tl__list", { role: "listbox", tabIndex: 0, "aria-multiselectable": "true" });
  const said = h("div.of-sr-only", { role: "status" });
  tl.el.append(said);

  /** "bar 5 to 8" or "0:02.000 to 0:04.500". */
  const where = (from, to) => {
    const m = ws.model();
    if (!tl.axis.musical) return t("{from} to {to}", { from: formatClock(tl.axis.toFrames(from), m.rate), to: formatClock(tl.axis.toFrames(to), m.rate) });
    const a = ticksToBeats(m, Math.round(from));
    const b = ticksToBeats(m, Math.max(0, Math.round(to) - 1));
    const whole = a.beat === 1 && Math.round(to - from) % barTicks(meterAt(m, from)) === 0;
    if (whole) return a.bar === b.bar ? t("bar {bar}", { bar: a.bar }) : t("bar {from} to {to}", { from: a.bar, to: b.bar });
    return t("bar {bar} beat {beat} to bar {toBar} beat {toBeat}", { bar: a.bar, beat: a.beat, toBar: b.bar, toBeat: b.beat });
  };
  const track = () => {
    const id = tl.point ? tl.rows.find((r) => r.lane?.control.id === tl.point.id)?.id : tl.current ? ws.model().clips[tl.current]?.track : null;
    return tl.rows.find((r) => r.id === id) || tl.rows.find((r) => ws.session.tracks.includes(r.id)) || tl.rows[0];
  };

  function update() {
    const r = track();
    const m = ws.model();
    el.setAttribute("aria-label", r ? t("Clips on {name}", { name: r.track.name }) : t("Clips"));
    if (!r) return el.replaceChildren();
    const clips = tl.clips(r.id);
    const at = Math.max(0, clips.findIndex((x) => x.id === tl.current));
    const options = clips.slice(Math.max(0, at - SHOWN), at + SHOWN).map((x) =>
      h("div", { role: "option", id: `of-clip-${x.id}`, "aria-selected": String(ws.session.clips.includes(x.id)) }, [r.track.name, t("clip {name}", { name: clipName(m, x.c) }), where(x.from, x.to), x.c.mute && t("muted")].filter(Boolean).join(", ")),
    );
    const c = r.lane?.control;
    for (const [tick, value] of (c && m.curves[c.id]) || []) options.push(h("div", { role: "option", id: `of-point-${tick}`, "aria-selected": String(tl.point?.id === c.id && tl.point.tick === tick) }, `${c.label}, ${tl.axis.format(tl.axis.fromTicks(tick))}, ${c.format(value)}`));
    if (!options.length) options.push(h("div", { role: "option", "aria-disabled": "true" }, t("No clips on this track")));
    el.replaceChildren(...options);
    const now = tl.point ? `of-point-${tl.point.tick}` : tl.current && `of-clip-${tl.current}`;
    if (now && options.some((o) => o.id === now)) el.setAttribute("aria-activedescendant", now);
    else el.removeAttribute("aria-activedescendant");
  }
  /** Reads the current clip or point again, because its text changed under the reader. */
  const say = () => (said.textContent = document.getElementById(el.getAttribute("aria-activedescendant"))?.textContent || "");

  function choose(item, r, keep = false) {
    tl.current = item?.id || null;
    tl.point = null;
    ws.set({ tracks: [r.id], clips: item ? (keep ? [...new Set([...ws.session.clips, item.id])] : [item.id]) : [] });
    tl.reveal(item?.from ?? tl.scroller.scrollLeft / tl.view.zoom, item?.to ?? 0, r.id);
  }
  tl.choose = choose;

  const stepAt = (u) => tl.step(u) || (tl.axis.musical ? 10 : ws.model().rate / 100);
  function edit(ops, label) {
    if (!ops.length) return;
    ws.run(ops, label, { coalesce: "keys" });
    const it = tl.current && own(ws.model().clips, tl.current) && tl.clips(ws.model().clips[tl.current].track).find((x) => x.id === tl.current);
    if (it) tl.reveal(it.from, it.to, it.c.track);
    say();
  }

  function onPoint(e) {
    const r = track();
    const c = r.lane?.control;
    const points = ws.model().curves[tl.point.id];
    const i = points.findIndex(([x]) => x === tl.point.tick);
    const [tick, value, ...shape] = points[i];
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const up = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (e.key === "Escape") return (tl.point = null), update(), tl.draw(), true;
    if (e.key === "Delete" || e.key === "Backspace") {
      ws.run(pointOps(ws.model(), c.id, tick, null), N_("Delete Point"));
      return true;
    }
    if (by && (isMac ? e.metaKey : e.ctrlKey)) {
      const n = points[i + by];
      if (n) tl.point = { id: c.id, tick: n[0] };
      return update(), tl.draw(), true;
    }
    let to = null;
    if (by) {
      const u = tl.axis.fromTicks(tick);
      const next = Math.max(0, tl.axis.toTicks(u + by * stepAt(u)));
      const [low, high] = [points[i - 1]?.[0] ?? -1, points[i + 1]?.[0] ?? Infinity];
      if (next > low && next < high) to = [next, value, ...shape];
    } else if (up) {
      const y = c.y(value) + up * (e.shiftKey ? 0.1 : 0.02);
      to = [tick, c.at(Math.max(0, Math.min(1, y))), ...shape];
    } else return false;
    if (to) {
      tl.point = { id: c.id, tick: to[0] };
      ws.run(pointOps(ws.model(), c.id, tick, to), N_("Move Point"), { coalesce: "keys" });
      update();
      say();
    }
    return true;
  }

  function onKey(e) {
    if (tl.point) return onPoint(e);
    const r = track();
    if (!r) return false;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const m = ws.model();
    const clips = tl.clips(r.id);
    const i = clips.findIndex((x) => x.id === tl.current);
    const item = clips[i];
    const ids = ws.session.clips;
    const side = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const down = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (e.altKey) return false;
    if (e.key === "+" || e.key === "-") return !mod && (tl.zoom(tl.view.zoom * (e.key === "+" ? 1.3 : 1 / 1.3)), true);
    if (e.key === "Home" || e.key === "End") return choose(clips.at(e.key === "Home" ? 0 : -1), r), say(), true;
    if (side && (!item || !ids.length)) {
      // nothing is chosen yet: the clip at the playhead, or the nearest one
      const u = tl.axis.fromFrames(ws.transport.position());
      const near = clips.reduce((a, x) => (!a || Math.abs(x.from - u) < Math.abs(a.from - u) ? x : a), null);
      return choose(clips.find((x) => u >= x.from && u < x.to) || near, r), say(), true;
    }
    if (side && mod && !e.shiftKey) return clips[i + side] && choose(clips[i + side], r), say(), true;
    if (side && e.shiftKey) {
      const edge = mod ? "start" : "end";
      const u = item[mod ? "from" : "to"];
      return edit(trimOps(m, tl.axis, ids, edge, side * stepAt(u)), N_("Trim Clip")), true;
    }
    if (side) return edit(moveOps(m, tl.axis, ids, side * stepAt(item.from)), N_("Move Clip")), true;
    if (down && mod) return edit(moveOps(m, tl.axis, ids, 0, { rows: down }), N_("Move Clip")), true;
    if (down) {
      const next = tl.rows[tl.rows.indexOf(r) + down];
      if (!next) return true;
      const u = item ? item.from : tl.axis.fromFrames(ws.transport.position());
      const list = tl.clips(next.id);
      return choose(list.find((x) => u >= x.from && u < x.to) || list.reduce((a, x) => (!a || Math.abs(x.from - u) < Math.abs(a.from - u) ? x : a), null), next), say(), true;
    }
    if (e.key === "F2" && item) return tl.renameClip(item.id), true;
    if (e.key === "Escape") return ids.length > 0 && (ws.set({ clips: [] }), true);
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      const o = tl.scroller.getBoundingClientRect();
      const row = tl.rows.indexOf(r) >= 0 ? r.y : 0;
      showContextMenu(ws.app, o.left + Math.max(tl.headW, item ? tl.xOf(item.from) : 0) + 8, o.top + tl.top + row - tl.scroller.scrollTop + 20, clipItems(tl), { label: t("Clip") });
      return true;
    }
    return false;
  }
  el.addEventListener("keydown", (e) => {
    if (!onKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  });
  el.addEventListener("focus", () => ((tl.focused = true), tl.draw()));
  el.addEventListener("blur", () => ((tl.focused = false), tl.draw()));
  return { el, update, focus: () => el.focus({ preventScroll: true }) };
}

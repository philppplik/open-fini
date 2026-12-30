// What mouse, pen and fingers do on the timeline.
//
//   mountGestures(tl) → { destroy }        adds tl.open(clip), tl.renameClip(clip)
//
//   on a clip          drag: move (Alt: copy), its edges: trim, the small squares of a recording: fade
//   on empty lanes     click: the playhead and the track, drag: choose several clips, double click: a new pattern
//   in the ruler       click or drag: the playhead. The strip above it is the loop: drag a new one, move it, pull its ends
//   on automation      click: a new point, drag: move it, double click: remove it
//   Ctrl or Cmd held while dragging ignores the grid; Shift+click adds to the choice.
//   fingers            one scrolls, two zoom, a chosen clip can be dragged, holding opens the menu
import { t, N_ } from "../../i18n/index.js";
import { showContextMenu } from "../../ui/menus.js";
import { barTicks, meterAt } from "../../engine/sound/time.js";
import { applyAll } from "../../engine/sound/ops.js";
import { edges, fadeOps, moveOps, newClipOps, pointOps, trimOps } from "./edits.js";
import { clipItems, spaceItems, markerItems, sectionItems } from "./commands.js";
import { clipName } from "./tracks.js";

export function mountGestures(tl) {
  const { ws, canvas, view } = tl;
  let gesture = null; // { move(e, p), end(e, p), cancel() } of the pointer that is down
  let holding = 0;

  /** What lies under a place. */
  function hit(p, touch = false) {
    const m = ws.model();
    const near = touch ? 14 : 6;
    const px = (u) => tl.xOf(u);
    if (p.x < tl.headW) return { part: "none" };
    if (p.y < tl.top) {
      const { loop, ruler, sections } = tl.strips;
      if (p.y < loop) {
        const on = ws.session.loop?.map((x) => px(tl.axis.fromTicks(x)));
        const zone = !on ? "new" : Math.abs(p.x - on[0]) < near ? "start" : Math.abs(p.x - on[1]) < near ? "end" : p.x > on[0] && p.x < on[1] ? "move" : "new";
        return { part: "loop", zone };
      }
      if (p.y < loop + ruler) {
        const id = Object.keys(m.markers).find((k) => {
          const x = p.x - px(m.markers[k].unit === "frame" ? tl.axis.fromFrames(m.markers[k].at) : tl.axis.fromTicks(m.markers[k].at));
          return x > -near && x < near + 6;
        });
        return id ? { part: "marker", id } : { part: "ruler" };
      }
      if (p.y < loop + ruler + sections) {
        const id = Object.keys(m.sections).find((k) => p.x >= px(tl.axis.fromTicks(m.sections[k].at)) && p.x < px(tl.axis.fromTicks(m.sections[k].at + m.sections[k].len)));
        if (id) {
          const s = m.sections[id];
          const [a, b] = [px(tl.axis.fromTicks(s.at)), px(tl.axis.fromTicks(s.at + s.len))];
          return { part: "section", id, zone: b - p.x < near ? "end" : p.x - a < near ? "start" : "body" };
        }
      }
      return { part: "ruler" };
    }
    const row = tl.rowAt(p.down);
    if (!row) return { part: "none" };
    if (p.down > row.y + row.h) {
      const c = row.lane.control;
      const points = m.curves[c.id] || [];
      const top = row.y + row.h;
      const point = points.find(([tick, value]) => Math.hypot(px(tl.axis.fromTicks(tick)) - p.x, top + 5 + (1 - c.y(value)) * (row.lane.h - 10) - p.down) < near + 4);
      return { part: "lane", row, point };
    }
    // the clip on top is the one drawn last
    const item = tl.clips(row.id).findLast((x) => p.x >= px(x.from) - 2 && p.x <= px(x.to) + 2);
    if (!item) return { part: "space", row };
    const [a, b] = [px(item.from), px(item.to)];
    const inside = p.down - row.y - 3;
    if (item.c.type === "audio" && inside > 12 && inside < 28 && b - a > 30) {
      const s = item.to - item.from;
      const [f0, f1] = [a + (item.c.fade[0] / item.c.frames) * s * view.zoom, b - (item.c.fade[1] / item.c.frames) * s * view.zoom];
      if (Math.abs(p.x - Math.max(f0, a + 4)) < near + 2) return { part: "clip", row, item, zone: "fadeIn" };
      if (Math.abs(p.x - Math.min(f1, b - 4)) < near + 2) return { part: "clip", row, item, zone: "fadeOut" };
    }
    const edge = Math.min(near + 1, (b - a) / 4);
    return { part: "clip", row, item, zone: p.x < a + edge ? "start" : p.x > b - edge ? "end" : "body" };
  }

  const CURSOR = { start: "ew-resize", end: "ew-resize", fadeIn: "col-resize", fadeOut: "col-resize" };
  function hover(e) {
    const p = tl.at(e);
    const x = hit(p);
    canvas.style.cursor = CURSOR[x.zone] || (x.part === "lane" ? (x.point ? "move" : "crosshair") : x.part === "clip" ? "default" : x.part === "loop" ? "pointer" : "");
    const now = x.part === "clip" ? x.item.id : null;
    if (now !== tl.hover) (tl.hover = now), tl.draw();
  }

  /** Shows the result of `ops` while a drag lasts. An edit that is not possible shows the last one that was. */
  let last = [];
  function preview(ops) {
    try {
      tl.draft = ops.length ? applyAll(ws.model(), ops).model : null;
      last = ops;
    } catch {
      /* stays as it was */
    }
    tl.draw();
  }
  function finish(label, after) {
    const ops = last;
    clear();
    if (ops.length) {
      const ids = ws.run(ops, label);
      after?.(ids);
    } else tl.draw();
  }
  function clear() {
    last = [];
    tl.draft = tl.box = tl.snapAt = tl.dropRow = null;
  }
  const free = (e) => e.ctrlKey || e.metaKey;

  // ------------------------------------------------------------------------------------------------- the parts

  function onClip(e, p, { item, row, zone }) {
    const { id } = item;
    const chosen = ws.session.clips;
    const more = e.shiftKey || ((e.ctrlKey || e.metaKey) && zone === "body");
    let after = null;
    if (more) ws.set({ tracks: [row.id], clips: chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] });
    else if (!chosen.includes(id)) ws.set({ tracks: [row.id], clips: [id] });
    else if (chosen.length > 1 && zone === "body") after = () => ws.set({ tracks: [row.id], clips: [id] });
    tl.current = id;
    tl.point = null;
    tl.list.update();
    tl.list.focus();
    if (more) return null;
    const ids = ws.session.clips;
    const m = ws.model();
    const points = edges(m, tl.axis, ids);
    const base = zone === "end" ? item.to : item.from;
    if (zone === "fadeIn" || zone === "fadeOut") {
      const side = zone === "fadeIn" ? 0 : 1;
      return {
        move: (ev, q) => preview(fadeOps(m, tl.axis, id, side, Math.max(0, side ? item.to - q.u : q.u - item.from))),
        end: () => finish(N_("Change Fade")),
      };
    }
    if (zone !== "body")
      return {
        move(ev, q) {
          const to = tl.snap(base + q.u - p.u, points, free(ev));
          tl.snapAt = to.hit;
          preview(trimOps(m, tl.axis, ids, zone, to.u - base));
        },
        end: () => finish(N_("Trim Clip")),
      };
    const rowOf = (down) => tl.rows.indexOf(tl.rowAt(Math.max(0, Math.min(down, (tl.rows.at(-1)?.y || 0) + 1))));
    const home = tl.rows.indexOf(row);
    let copy = false;
    return {
      move(ev, q) {
        copy = ev.altKey;
        const by = q.u - p.u;
        let to = tl.snap(base + by, points, free(ev));
        // the end of the clip catches edges as well
        if (to.hit === null && !free(ev)) {
          const wide = item.to - item.from;
          const tail = tl.snap(base + by + wide, points, false);
          if (tail.hit !== null && Math.abs(tail.u - wide - base - by) < 8 / view.zoom) to = { u: tail.u - wide, hit: tail.hit };
        }
        tl.snapAt = to.hit;
        const rows = Math.max(-1, rowOf(q.down)) - home;
        let ops = moveOps(m, tl.axis, ids, to.u - base, { rows, copy });
        tl.dropRow = rows && ops.some((o) => o.track) ? tl.rows[home + rows].id : null;
        if (copy && !rows && to.u === base) ops = [];
        preview(ops);
      },
      end: () => finish(copy ? N_("Copy Clip") : N_("Move Clip"), (made) => copy && made?.length && ((tl.current = made[0]), ws.set({ clips: made }))),
      click: after,
    };
  }

  function onSpace(e, p, { row }) {
    tl.point = null;
    tl.list.focus();
    const before = e.shiftKey ? ws.session.clips : [];
    return {
      move(ev, q) {
        tl.box = [p.u * view.zoom, p.down, q.u * view.zoom, q.down];
        const [a, b] = [Math.min(p.u, q.u), Math.max(p.u, q.u)];
        const [y0, y1] = [Math.min(p.down, q.down), Math.max(p.down, q.down)];
        const found = tl.rows.filter((r) => r.y < y1 && r.y + r.h > y0).flatMap((r) => tl.clips(r.id).filter((x) => x.from < b && x.to > a).map((x) => x.id));
        const next = [...new Set([...before, ...found])];
        if (next.length !== ws.session.clips.length || next.some((x) => !ws.session.clips.includes(x))) ws.set({ clips: next });
        tl.draw();
      },
      end: () => (clear(), tl.draw()),
      click(ev, q) {
        if (e.shiftKey) return;
        tl.current = null;
        ws.set({ tracks: [row.id], clips: [] });
        if (!ws.transport.playing) seek(tl.snap(q.u, [], free(ev)).u);
      },
    };
  }

  const seek = (u) => ws.transport.seek(Math.max(0, Math.round(tl.axis.toFrames(u)))).catch(() => {});
  function onRuler(e, p) {
    const to = (ev, q) => {
      tl.scrub = tl.snap(q.u, edges(ws.model(), tl.axis), free(ev)).u;
      tl.place();
    };
    to(e, p);
    const end = () => {
      const u = tl.scrub;
      seek(u).then(() => ((tl.scrub = null), tl.place()));
    };
    return { move: to, end, click: end, cancel: () => ((tl.scrub = null), tl.place()) };
  }

  function onLoop(e, p, { zone }) {
    const was = ws.session.loop;
    const now = was?.map((x) => tl.axis.fromTicks(x));
    const points = edges(ws.model(), tl.axis);
    const from = tl.snap(p.u, points, free(e)).u;
    const set = (a, b) => {
      const loop = [tl.axis.toTicks(Math.min(a, b)), tl.axis.toTicks(Math.max(a, b))];
      if (loop[1] - loop[0] < 30) return;
      ws.session.loop = loop; // heard when the drag is over
      tl.draw();
    };
    return {
      move(ev, q) {
        const to = tl.snap(zone === "move" ? now[0] + q.u - p.u : q.u, points, free(ev)).u;
        if (zone === "new") set(from, to);
        else if (zone === "start") set(to, now[1]);
        else if (zone === "end") set(now[0], to);
        else set(to, to + now[1] - now[0]);
      },
      end: () => ws.set({ loop: ws.session.loop }),
      click: () => ws.app.run("sound.loop"),
      cancel: () => ((ws.session.loop = was), tl.draw()),
    };
  }

  function onMark(e, p, x) {
    const m = ws.model();
    const isSection = x.part === "section";
    const entry = m[isSection ? "sections" : "markers"][x.id];
    const at = !isSection && entry.unit === "frame" ? tl.axis.fromFrames(entry.at) : tl.axis.fromTicks(entry.at);
    const end = isSection ? tl.axis.fromTicks(entry.at + entry.len) : at;
    const points = edges(m, tl.axis);
    return {
      move(ev, q) {
        const base = x.zone === "end" ? end : at;
        const to = tl.snap(base + q.u - p.u, points, free(ev)).u;
        const tick = tl.axis.toTicks(to);
        if (!isSection) return preview([{ op: "marker.update", id: x.id, set: { at: entry.unit === "frame" ? Math.round(tl.axis.toFrames(to)) : tick } }]);
        const set = x.zone === "body" ? { at: tick } : x.zone === "start" ? { at: Math.min(tick, entry.at + entry.len - 240), len: entry.at + entry.len - Math.min(tick, entry.at + entry.len - 240) } : { len: Math.max(240, tick - entry.at) };
        preview([{ op: "section.update", id: x.id, set }]);
      },
      end: () => finish(isSection ? N_("Move Section") : N_("Move Marker")),
      click: () => seek(at),
    };
  }

  let added = 0; // a double click that has just made a point does not remove it
  function onLane(e, p, { row, point }) {
    const c = row.lane.control;
    const m = ws.model();
    const top = row.y + row.h;
    const valueOf = (q) => c.at(Math.max(0, Math.min(1, 1 - (q.down - top - 5) / (row.lane.h - 10))));
    const from = point ? point[0] : null;
    const shape = point ? point.slice(2) : [];
    const taken = (m.curves[c.id] || []).map(([tick]) => tick).filter((tick) => tick !== from);
    ws.set({ tracks: [row.id], clips: [] });
    tl.list.focus();
    const put = (ev, q) => {
      const tick = point && Math.abs(q.x - p.x) < 4 ? from : tl.axis.toTicks(tl.snap(q.u, [], free(ev)).u);
      if (taken.includes(tick)) return;
      preview(pointOps(m, c.id, from, [tick, valueOf(q), ...shape]));
      tl.point = { id: c.id, tick };
    };
    if (point) (tl.point = { id: c.id, tick: from }), tl.list.update(), tl.draw();
    else put(e, p);
    if (!point) added = e.timeStamp;
    const end = () => finish(point ? N_("Move Point") : N_("Add Point"));
    return { move: put, end, click: point ? null : end };
  }

  // ------------------------------------------------------------------------------------------------- pointers

  function begin(e) {
    const p = tl.at(e);
    const x = hit(p, e.pointerType === "touch");
    const start = { clip: onClip, space: onSpace, ruler: onRuler, loop: onLoop, marker: onMark, section: onMark, lane: onLane }[x.part];
    if (!start) return x.part === "none" && ws.session.clips.length && ws.set({ clips: [] });
    gesture = start(e, p, x);
    if (!gesture) return;
    gesture.p = p;
    gesture.id = e.pointerId;
    gesture.moved = false;
    canvas.setPointerCapture(e.pointerId);
  }

  /** A finger may take these; everything else scrolls. */
  const grabs = (x) => (x.part === "clip" && ws.session.clips.includes(x.item.id)) || x.part === "loop" || x.part === "ruler" || (x.part === "lane" && !!x.point);

  let tapped = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button || gesture) return;
    clearTimeout(holding);
    if (e.pointerType === "touch") {
      const p = tl.at(e);
      holding = setTimeout(() => (stop(true), menu(e)), 550);
      if (!grabs(hit(p, true))) return void (tapped = { e, p });
    } else e.preventDefault();
    begin(e);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!gesture) return e.pointerType !== "touch" && !e.buttons && hover(e);
    if (e.pointerId !== gesture.id) return;
    follow(e);
  });
  let pulling = 0;
  function follow(e) {
    const p = tl.at(e);
    if (!gesture.moved && Math.hypot(p.x - gesture.p.x, p.y - gesture.p.y) < (e.pointerType === "touch" ? 8 : 3)) return;
    clearTimeout(holding);
    gesture.moved = true;
    gesture.move(e, p);
    // at the edge the song goes on by itself
    cancelAnimationFrame(pulling);
    const w = tl.scroller.clientWidth;
    const pull = p.x > w - 24 ? p.x - w + 24 : p.x < tl.headW + 16 && tl.scroller.scrollLeft > 0 ? p.x - tl.headW - 16 : 0;
    if (pull)
      pulling = requestAnimationFrame(() => {
        if (!gesture) return;
        const before = tl.scroller.scrollLeft;
        tl.scroller.scrollLeft += Math.max(-30, Math.min(30, pull / 2));
        if (tl.scroller.scrollLeft !== before) follow(e);
      });
  }
  function stop(cancelled, e) {
    clearTimeout(holding);
    cancelAnimationFrame(pulling);
    const g = gesture;
    gesture = null;
    if (!g) return;
    if (cancelled) return clear(), g.cancel?.(), tl.draw();
    const p = tl.at(e);
    if (g.moved) g.end(e, p);
    else clear(), g.click?.(e, p), tl.draw();
  }
  canvas.addEventListener("pointerup", (e) => {
    clearTimeout(holding);
    if (tapped && !gesture) {
      begin(tapped.e);
      tapped = null;
    }
    if (gesture?.id === e.pointerId) stop(false, e);
  });
  canvas.addEventListener("pointercancel", () => ((tapped = null), stop(true)));
  canvas.addEventListener("pointerleave", () => !gesture && tl.hover && ((tl.hover = null), tl.draw()));
  const escape = (e) => {
    if (e.key !== "Escape" || !gesture) return;
    e.preventDefault();
    e.stopPropagation();
    stop(true);
  };
  window.addEventListener("keydown", escape, true);

  // two fingers zoom; what a finger may take is not scrolled away
  let pinch = null;
  const spread = (e) => Math.max(20, Math.abs(e.touches[0].clientX - e.touches[1].clientX));
  tl.scroller.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) {
      stop(true);
      tapped = null;
      pinch = { zoom: view.zoom, spread: spread(e) };
      e.preventDefault();
    } else if (e.target === canvas && grabs(hit(tl.at(e.touches[0]), true))) e.preventDefault();
  }, { passive: false });
  tl.scroller.addEventListener("touchmove", (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    const x = (e.touches[0].clientX + e.touches[1].clientX) / 2 - tl.scroller.getBoundingClientRect().left;
    tl.zoom((pinch.zoom * spread(e)) / pinch.spread, x);
  }, { passive: false });
  tl.scroller.addEventListener("touchend", (e) => e.touches.length < 2 && (pinch = null));

  // ------------------------------------------------------------------------------------------------- opening

  tl.open = (id) => {
    const c = ws.model().clips[id];
    ws.set({ tracks: [c.track], clips: [id] });
    ws.app.dock?.showPanel(c.type === "pattern" ? "sound-steps" : "sound-details");
  };
  tl.renameClip = (id) => {
    const c = ws.model().clips[id];
    const r = tl.rows.find((x) => x.id === c.track);
    const item = tl.clips(c.track).find((x) => x.id === id);
    tl.ask({ x: Math.max(tl.headW, tl.xOf(item.from)), y: tl.top + r.y - tl.scroller.scrollTop, value: clipName(ws.model(), c), label: t("Name of the clip"), done: (name) => ws.run({ op: "clip.update", id, set: { name } }, N_("Rename Clip")) });
  };
  tl.renameMark = (kind, id) => {
    const m = ws.model();
    const s = m[`${kind}s`][id];
    tl.ask({ x: Math.max(tl.headW, tl.xOf(s.unit === "frame" ? tl.axis.fromFrames(s.at) : tl.axis.fromTicks(s.at))), y: kind === "section" ? tl.strips.loop + tl.strips.ruler : tl.strips.loop, value: s.name, label: t("Name"), done: (name) => ws.run({ op: `${kind}.update`, id, set: { name } }, N_("Rename")) });
  };
  canvas.addEventListener("dblclick", (e) => {
    const p = tl.at(e);
    const x = hit(p);
    if (x.part === "clip") tl.open(x.item.id);
    else if (x.part === "section" || x.part === "marker") tl.renameMark(x.part, x.id);
    else if (x.part === "lane" && x.point && e.timeStamp - added > 600) ws.run(pointOps(ws.model(), x.row.lane.control.id, x.point[0], null), N_("Delete Point"));
    else if (x.part === "space") {
      const tick = tl.axis.toTicks(p.u);
      const bar = meterAt(ws.model(), tick);
      const u = tl.axis.fromTicks(bar.at + Math.floor((tick - bar.at) / barTicks(bar)) * barTicks(bar));
      const clip = `c${Math.random().toString(36).slice(2, 10)}`;
      const ops = newClipOps(ws.model(), tl.axis, x.row.id, u, { clip, pattern: `p${clip.slice(1)}`, name: t("Pattern") });
      if (!ops.length) return;
      ws.run(ops, N_("New Pattern"));
      tl.current = clip;
      ws.set({ tracks: [x.row.id], clips: [clip] });
    }
  });

  function menu(e) {
    clearTimeout(holding);
    tapped = null;
    const p = tl.at(e);
    const x = hit(p, e.pointerType === "touch");
    let items = null;
    if (x.part === "clip") {
      if (!ws.session.clips.includes(x.item.id)) (tl.current = x.item.id), ws.set({ tracks: [x.row.id], clips: [x.item.id] });
      items = clipItems(tl);
    } else if (x.part === "section") items = sectionItems(tl, x.id);
    else if (x.part === "marker") items = markerItems(tl, x.id);
    else items = spaceItems(tl, p.u, x.row, x.point);
    showContextMenu(ws.app, e.clientX, e.clientY, items, { label: x.part === "clip" ? t("Clip") : t("Timeline") });
  }
  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    stop(true);
    menu(e);
  });

  return { destroy: () => (window.removeEventListener("keydown", escape, true), clearTimeout(holding)) };
}

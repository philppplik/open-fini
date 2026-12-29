// Draws the timeline: ruler, loop, sections, clips with waveforms or notes, fades and automation. Pure drawing: `v`
// describes everything that is seen, nothing here changes it. The playhead is an element of its own (index.js), so a
// playing song does not draw this picture again.
//
//   drawTimeline(ctx, v)
//   v: { w, h, headW, top, strips: { loop, ruler, sections, chords }, scrollX, scrollY, zoom, axis, model, rows, clipsOf(track),
//        colors: { <track>: color }, theme, session, current, focused, hover, point, peaks(source), waves: changes when
//        a waveform is ready, pictures: a Map this file keeps its rows in, dpr, names(clip), snapAt, box, dropRow }
//   rows: [{ id, track, y, h, lane: { h, control } | null }]    y from the first row
//   patternPicture(pattern) → { rows, list: [[tick, row, len]] }
import { clipSpan } from "../../engine/sound/validate.js";
import { rulerLines } from "../../ui/timeline/scale.js";
import { peakRange } from "../../engine/sound/peaks.js";
import { valueAt } from "./automation.js";

/** The curves of a fade, as the engine plays them (engines/crates/of-sound-dsp/src/gain.rs). */
const FADE = { linear: (x) => x, power: (x) => Math.sin((x * Math.PI) / 2), smooth: (x) => x * x * (3 - 2 * x), sharp: (x) => x ** 3 };

const NAME = 15; // height of the name of a clip

export function drawTimeline(ctx, v) {
  const { w, h, headW, top, scrollX, scrollY, zoom, axis, model, rows, theme } = v;
  const X = (u) => headW + u * zoom - scrollX;
  const from = scrollX / zoom;
  const to = (scrollX + w - headW) / zoom;
  ctx.fillStyle = theme.back;
  ctx.fillRect(0, 0, w, h);
  const lines = rulerLines(model, axis, from, to, zoom);
  const full = (r) => r.h + (r.lane?.h || 0);
  const visible = rows.filter((r) => top + r.y - scrollY < h && top + r.y + full(r) - scrollY > top);

  // rows and grid
  ctx.save();
  ctx.beginPath();
  ctx.rect(headW, top, w - headW, h - top);
  ctx.clip();
  for (const r of visible) {
    const y = top + r.y - scrollY;
    if (v.session.tracks.includes(r.id)) (ctx.fillStyle = theme.selectedRow), ctx.fillRect(headW, y, w - headW, r.h);
    if (r.lane) (ctx.fillStyle = theme.lane), ctx.fillRect(headW, y + r.h, w - headW, r.lane.h);
  }
  const lastRow = rows.at(-1);
  const bottom = Math.min(h, top + (lastRow ? lastRow.y + full(lastRow) : 0) - scrollY);
  for (const level of [2, 1, 0]) {
    ctx.fillStyle = [theme.line, theme.beat, theme.fine][level];
    for (const l of lines) if (l.level === level) ctx.fillRect(Math.round(X(l.u)), top, 1, bottom - top);
  }
  ctx.fillStyle = theme.line;
  for (const r of visible) ctx.fillRect(headW, Math.round(top + r.y + full(r) - scrollY) - 1, w - headW, 1);
  if (v.session.loop) {
    ctx.fillStyle = theme.loopFill;
    const [a, b] = v.session.loop.map((x) => X(axis.fromTicks(x)));
    ctx.fillRect(a, top, b - a, bottom - top);
  }

  for (const r of visible) {
    const y = top + r.y - scrollY;
    const clips = v.clipsOf(r.id);
    if (clips.length) {
      ctx.globalAlpha = r.track.mute || (v.session.solo.length && !v.session.solo.includes(r.id)) ? 0.4 : 1;
      ctx.drawImage(rowPicture(v, r, clips, X, from, to), 0, y, w, r.h);
      ctx.globalAlpha = 1;
    }
    if (r.lane) drawLane(ctx, v, r, y + r.h, X, from, to);
  }
  const drop = v.dropRow && rows.find((x) => x.id === v.dropRow);
  if (drop) {
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(headW + 1, top + drop.y - scrollY + 1, w - headW - 2, drop.h - 3);
  }
  if (v.box) {
    const [x0, y0, x1, y1] = v.box;
    const box = [headW + Math.min(x0, x1) - scrollX, top + Math.min(y0, y1) - scrollY, Math.abs(x1 - x0), Math.abs(y1 - y0)];
    ctx.fillStyle = theme.boxFill;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1;
    ctx.fillRect(...box);
    ctx.strokeRect(...box);
  }
  if (v.snapAt !== null && v.snapAt !== undefined) (ctx.fillStyle = theme.accent), ctx.fillRect(Math.round(X(v.snapAt)), top, 1, h - top);
  ctx.restore();
  drawTop(ctx, v, lines, X);
}

/**
 * The clips of a row as a picture of their own. It stays while nothing in it changes, so scrolling up and down and a drag
 * on one track do not draw the waveforms of all the others again.
 */
function rowPicture(v, r, clips, X, from, to) {
  const { model, session } = v;
  const mine = (id) => id && clips.some((x) => x.id === id);
  const key = [clips, model.patterns, model.sources, model.media, v.w, r.h, v.headW, v.scrollX, v.zoom, v.dpr, v.theme, v.waves, v.colors[r.id], clips.filter((x) => session.clips.includes(x.id)).map((x) => x.id).join(), mine(v.hover) && v.hover, mine(v.current) && v.focused && v.current];
  let p = v.pictures.get(r.id);
  if (p && p.key.every((x, i) => x === key[i])) return p.canvas;
  if (!p) v.pictures.set(r.id, (p = { canvas: document.createElement("canvas") }));
  p.key = key;
  p.canvas.width = Math.round(v.w * v.dpr); // clears it as well
  p.canvas.height = Math.round(r.h * v.dpr);
  const ctx = p.canvas.getContext("2d");
  ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  for (const c of clips) if (c.to >= from && c.from <= to) drawClip(ctx, v, c, X(c.from), 3, (c.to - c.from) * v.zoom, r.h - 7, v.colors[r.id]);
  return p.canvas;
}

function drawTop(ctx, v, lines, X) {
  const { w, headW, top, strips, theme, model, axis } = v;
  ctx.save();
  ctx.beginPath();
  ctx.rect(headW, 0, w - headW, top);
  ctx.clip();
  ctx.fillStyle = theme.bar;
  ctx.fillRect(headW, 0, w - headW, top);
  // the loop
  const on = v.session.loop;
  const loop = on || v.session.view.loop;
  if (loop) {
    const [a, b] = loop.map((x) => X(axis.fromTicks(x)));
    ctx.fillStyle = on ? theme.accent : theme.off;
    ctx.beginPath();
    ctx.roundRect(a, 2, Math.max(4, b - a), strips.loop - 3, 3);
    ctx.fill();
    if (on && b - a > 24) {
      ctx.fillStyle = theme.onAccent;
      for (const x of [a + 4, b - 6]) ctx.fillRect(x, 5, 2, strips.loop - 9);
    }
  }
  // bars or seconds
  ctx.font = theme.small;
  ctx.textBaseline = "middle";
  const y = strips.loop;
  for (const l of lines) {
    const x = Math.round(X(l.u));
    const tall = [strips.ruler, 8, 4][l.level];
    ctx.fillStyle = l.level === 0 ? theme.dim : theme.line;
    ctx.fillRect(x, y + strips.ruler - tall, 1, tall);
    if (l.label) (ctx.fillStyle = l.level === 0 ? theme.text : theme.dim), ctx.fillText(l.label, x + 4, y + strips.ruler / 2);
  }
  // sections and chords
  let at = strips.loop + strips.ruler;
  if (strips.sections) {
    Object.values(model.sections).forEach((s, i) => {
      const [a, b] = [X(axis.fromTicks(s.at)), X(axis.fromTicks(s.at + s.len))];
      if (b < headW || a > w) return;
      ctx.fillStyle = s.color || theme.sections[i % theme.sections.length];
      ctx.globalAlpha = 0.32;
      ctx.beginPath();
      ctx.roundRect(a + 0.5, at + 1, Math.max(3, b - a - 1), strips.sections - 3, 4);
      ctx.fill();
      ctx.globalAlpha = 1;
      label(ctx, s.name, Math.max(a, headW) + 7, at + strips.sections / 2, b - Math.max(a, headW) - 12, theme.text, theme.smallBold);
    });
    at += strips.sections;
  }
  if (strips.chords) {
    model.chords.forEach((c, i) => {
      const a = X(axis.fromTicks(c.at));
      const b = i + 1 < model.chords.length ? X(axis.fromTicks(model.chords[i + 1].at)) : a + 60;
      if (b < headW || a > w) return;
      ctx.fillStyle = theme.line;
      ctx.fillRect(Math.round(a), at, 1, strips.chords);
      label(ctx, c.name, a + 5, at + strips.chords / 2, b - a - 8, theme.dim, theme.small);
    });
  }
  // markers
  for (const m of Object.values(model.markers)) {
    const x = Math.round(X(m.unit === "frame" ? axis.fromFrames(m.at) : axis.fromTicks(m.at)));
    if (x < headW - 120 || x > w) continue;
    ctx.fillStyle = theme.marker;
    ctx.beginPath();
    ctx.moveTo(x, y + 2);
    ctx.lineTo(x + 9, y + 6);
    ctx.lineTo(x, y + 10);
    ctx.fill();
    ctx.fillRect(x, y + 2, 1.5, strips.ruler - 2);
    label(ctx, m.name, x + 12, y + 7, 100, theme.text, theme.smallBold, theme.bar);
  }
  ctx.fillStyle = theme.line;
  ctx.fillRect(headW, top - 1, w - headW, 1);
  ctx.restore();
}

function label(ctx, text, x, y, room, color, font, back) {
  if (!text || room < 12) return;
  ctx.font = font;
  ctx.textBaseline = "middle";
  let s = text;
  let wide = ctx.measureText(s).width;
  if (wide > room) {
    const n = Math.floor((s.length * room) / wide) - 1;
    if (n < 1) return;
    s = `${s.slice(0, n)}…`;
    wide = ctx.measureText(s).width;
  }
  if (back) (ctx.fillStyle = back), ctx.fillRect(x - 2, y - 6, wide + 4, 12);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

function drawClip(ctx, v, item, x, y, w, h, trackColor) {
  const { theme, session } = v;
  const { id, c } = item;
  const color = c.color || trackColor;
  const chosen = session.clips.includes(id);
  const before = ctx.globalAlpha;
  const alpha = c.mute ? before * 0.4 : before;
  const wide = Math.max(2, w - 1);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y, wide, h, 5);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = theme.panel;
  ctx.fill();
  ctx.globalAlpha = alpha * (chosen ? 0.5 : 0.3);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.clip();
  const named = h > 30;
  if (named) ctx.fillRect(x, y, wide + 1, NAME);
  const body = named ? NAME : 0;
  const [left, right] = [Math.max(x, v.headW), Math.min(x + wide, v.w)];
  if (right > left) {
    ctx.fillStyle = color;
    if (c.type === "audio") drawWave(ctx, v, item, x, y + body, h - body, left, right);
    else if (c.type === "pattern") drawNotes(ctx, v, item, x, y + body, wide, h - body, left, right);
    if (named) label(ctx, `${c.reverse ? "◀ " : ""}${v.names(c)}`, left + 5, y + NAME / 2 + 0.5, right - left - 8, theme.onClip, theme.smallBold);
  }
  ctx.restore();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.roundRect(x + 0.5, y, wide, h, 5);
  ctx.strokeStyle = chosen ? theme.text : color;
  ctx.lineWidth = chosen ? 1.75 : 1;
  ctx.stroke();
  if (v.current === id && v.focused) {
    ctx.setLineDash([3, 2]);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(x - 1.5, y - 2, wide + 4, h + 4);
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = before;
}

function drawWave(ctx, v, { id, c, from }, x, y, h, left, right) {
  const { model, axis, zoom, theme } = v;
  const span = clipSpan(model, c);
  const s = model.sources[c.src];
  const peaks = v.peaks(c.src);
  const mid = y + h / 2;
  const file = c.frames / Math.max(1, span.len); // samples of the file per frame of the song
  // fades and the level change the height, so what is seen is what is heard
  const [curveIn, curveOut] = [0, 1].map((i) => FADE[c.shape?.[i] || "power"]);
  const part = (n, len) => (len ? Math.max(0, Math.min(1, n / len)) : 1);
  const faded = (n) => curveIn(part(n, c.fade[0])) * curveOut(part(c.frames - n, c.fade[1]));
  const level = (n) => faded(n) * 10 ** (Math.min(12, c.gain) / 20);
  const at = (px) => (axis.toFrames(from + (px - x) / zoom) - span.start) * file;
  if (peaks) {
    const half = h / 2 - 1;
    const up = [];
    const down = [];
    let a = at(left);
    for (let px = left; px < right; px++) {
      const b = at(px + 1);
      const [lo, hi] = c.reverse ? peakRange(peaks, c.in + c.frames - b, c.in + c.frames - a) : peakRange(peaks, c.in + a, c.in + b);
      const g = level((a + b) / 2);
      up.push(px, mid - Math.min(1, hi * g) * half - 0.4);
      down.push(px, mid - Math.max(-1, lo * g) * half + 0.4);
      a = b;
    }
    ctx.beginPath();
    ctx.moveTo(up[0], up[1]);
    for (let i = 2; i < up.length; i += 2) ctx.lineTo(up[i], up[i + 1]);
    for (let i = down.length - 2; i >= 0; i -= 2) ctx.lineTo(down[i], down[i + 1]);
    ctx.fill();
  } else ctx.fillRect(left, mid - 0.5, right - left, 1);
  // the lines of the fades, with a handle at their end
  const X = (n) => x + (axis.fromFrames(span.start + n / file) - from) * zoom;
  const [a, b] = [X(c.fade[0]), X(c.frames - c.fade[1])];
  ctx.strokeStyle = theme.text;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const [n0, n1] of [[0, c.fade[0]], [c.frames - c.fade[1], c.frames]])
    if (n1 > n0) for (let i = 0; i <= 16; i++) ctx[i ? "lineTo" : "moveTo"](X(n0 + ((n1 - n0) * i) / 16), y + h * (1 - faded(n0 + ((n1 - n0) * i) / 16)));
  ctx.stroke();
  if (v.hover === id || v.session.clips.includes(id)) {
    ctx.fillStyle = theme.text;
    for (const px of [a, b]) ctx.fillRect(Math.max(x + 1, Math.min(px - 3, X(c.frames) - 7)), y, 6, 6);
  }
  if (s && !s.asset && !model.media[s.media]) label(ctx, theme.missing, left + 6, mid, right - left - 12, theme.text, theme.small, theme.panel);
}

function drawNotes(ctx, v, { c, from }, x, y, w, h, left, right) {
  const p = v.model.patterns[c.pattern];
  if (!p) return;
  const notes = patternPicture(p);
  const { zoom, axis } = v;
  const X = axis.musical ? (ticks) => x + ticks * zoom : (ticks) => x + (axis.fromTicks(c.at + ticks) - from) * zoom;
  const offset = (c.offset || 0) % p.len;
  const turnPx = X(p.len) - x;
  // a line where the pattern begins again
  if (turnPx > 14) {
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.5;
    for (let at = p.len - offset; at < c.len; at += p.len) {
      const px = X(at);
      if (px > right) break;
      if (px >= left) ctx.fillRect(Math.round(px), y, 1, h);
    }
    ctx.globalAlpha = alpha;
  }
  if (!notes.list.length) return;
  const rowH = Math.min(6, Math.max(1.5, (h - 6) / notes.rows));
  const spread = Math.max(0, h - 6 - rowH);
  const first = axis.musical ? Math.max(0, Math.floor(((left - x) / zoom + offset) / p.len) - 1) : 0;
  const skip = Math.max(1, Math.ceil(3 / Math.max(0.01, turnPx))); // far out, the turns lie on top of each other
  // one path for all of them: a big song has thousands of notes in the picture
  ctx.beginPath();
  for (let k = first; k * p.len - offset < c.len; k += skip) {
    const base = k * p.len - offset;
    if (X(base) > right) break;
    for (const [tick, row, len] of notes.list) {
      const a = base + tick;
      if (a < 0 || a >= c.len) continue;
      const px = X(a);
      const end = X(a + Math.min(len, c.len - a));
      if (px > right || end < left) continue;
      ctx.rect(px, y + 3 + (notes.rows > 1 ? (row / (notes.rows - 1)) * spread : spread / 2), Math.max(1.5, end - px - 0.75), Math.max(1, rowH - 0.5));
    }
  }
  ctx.fill();
}

function drawLane(ctx, v, r, y, X, from, to) {
  const { theme, model, axis } = v;
  const { control, h } = r.lane;
  const points = model.curves[control.id];
  const Y = (value) => y + 5 + (1 - Math.max(0, Math.min(1, control.y(value)))) * (h - 10);
  ctx.strokeStyle = v.colors[r.id];
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (!points?.length) {
    ctx.setLineDash([4, 4]);
    ctx.moveTo(v.headW, Y(control.value));
    ctx.lineTo(v.w, Y(control.value));
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }
  const step = 3 / v.zoom;
  ctx.moveTo(X(from), Y(valueAt(points, axis.toTicks(from))));
  for (let u = from + step; u <= to + step; u += step) ctx.lineTo(X(u), Y(valueAt(points, axis.toTicks(u))));
  ctx.stroke();
  for (const [tick, value] of points) {
    const x = X(axis.fromTicks(tick));
    if (x < v.headW - 6 || x > v.w + 6) continue;
    const on = v.point?.id === control.id && v.point.tick === tick;
    ctx.beginPath();
    ctx.arc(x, Y(value), on ? 5.5 : 4, 0, 7);
    ctx.fillStyle = on ? theme.accent : theme.panel;
    ctx.fill();
    ctx.stroke();
    if (on) label(ctx, control.format(value), x + 9, Math.max(y + 8, Math.min(y + h - 8, Y(value))), 90, theme.text, theme.smallBold, theme.panel);
  }
}

/** The notes of a pattern for its small picture: rows from the highest note to the lowest that is used. */
const pictures = new WeakMap();
export function patternPicture(p) {
  let out = pictures.get(p);
  if (!out) {
    const keys = Object.keys(p.lanes).filter((k) => p.lanes[k].length).map(Number).sort((a, b) => b - a);
    out = { rows: keys.length, list: keys.flatMap((k, row) => p.lanes[k].filter(([tick]) => tick < p.len).map(([tick, , x]) => [tick, row, x?.len ?? p.step ?? 240])) };
    pictures.set(p, out);
  }
  return out;
}

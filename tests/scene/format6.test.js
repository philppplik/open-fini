// Scene format 6 (docs/scene-studio.md ▸ Data model): older files stay as they are, and the new fields of
// scene/extras.js, scene/type.js, scene/paths.js and scene/controls.js do what the documentation says.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import * as M from "../../app/src/scene/model.js";
import { frameState } from "../../app/src/scene/evaluate.js";
import { layoutRich, unitState, formatNumber, timing, rankOf, isRich } from "../../app/src/scene/type.js";
import { parsePath, polyline, trimmed, pointAt, morph, shapeSubs, pathBox } from "../../app/src/scene/paths.js";
import { chartRows } from "../../app/src/scene/extras.js";
import * as C from "../../app/src/scene/controls.js";
import { valueAt } from "../../app/src/scene/keyframes.js";

const near = (a, b, e = 1e-3) => assert.ok(Math.abs(a - b) <= e, `${a} is not ${b}`);
const measure = (s) => s.length * 10;
const base = () => M.emptyScene({ preset: "1080p" });
const text = (over) => M.normalizeClip(base(), { type: "text", text: over }).text;

test("format 6: a format 5 file evaluates to the same layers as before", () => {
  // the hash was made with the code of 1.4.0-beta.2; the same scene was compared pixel by pixel in the browser
  const m = M.normalizeScene(JSON.parse(readFileSync(new URL("./fixtures/format5.json", import.meta.url), "utf8")));
  const h = createHash("sha1");
  for (let i = 0; i <= 80; i++) h.update(JSON.stringify(frameState(m, i / 10).layers));
  assert.equal(h.digest("hex"), "11e9a337e6b30f687bd0bb06938502a745dcbfd5");
  for (const c of Object.values(m.clips)) if (c.type === "text") assert.equal(isRich(c.text), false);
});

test("format 6: optional fields stay absent, bad ones are dropped", () => {
  const c = M.normalizeClip(base(), { type: "shape", shape: { kind: "path", d: "M0 0L1 1<script>" }, rep: { n: 1 }, matte: {}, mp: { d: "x" }, pin: { x: 0.5, y: 0.5 } });
  for (const k of ["rep", "matte", "mp", "pin", "hug", "stick"]) assert.equal(k in c, false, k);
  assert.equal(c.shape.d, "");
  assert.deepEqual(Object.keys(M.normalizeClip(base(), { type: "text" }).text).sort(), ["align", "anim", "bg", "bgPad", "bgRadius", "boxW", "color", "font", "italic", "lineHeight", "shadow", "size", "stroke", "strokeW", "text", "tracking", "weight"]);
});

test("type: fitting, wrapping, accents and counters", () => {
  const fit = layoutRich(measure, text({ text: "0123456789", size: 100, fitW: 50 }));
  near(fit.w, 50, 0.6);
  const wrap = layoutRich(measure, text({ text: "aa bb cc dd", size: 10, lineHeight: 1, fitW: 60, fitH: 20, accent: "#ff0000" }));
  assert.equal(wrap.lines.length, 2);
  near(wrap.lines[0].w, wrap.lines[1].w); // balanced
  const acc = layoutRich(measure, text({ text: "one *two* three", accent: "#ff0000" }));
  assert.equal(acc.units.filter((u) => u.acc).map((u) => u.s).join(""), "two");
  assert.equal(acc.n.word, 3);
  assert.equal(formatNumber(1234567.5, { dec: 1, grp: "." }), "1.234.567,5");
  assert.equal(formatNumber(-1200, { grp: ",", pre: "$" }), "−$1,200");
  const n = text({ text: "{n} km", n: { kf: [{ t: 0, v: 0 }, { t: 1, v: 200 }] } });
  assert.ok(n.n.kf);
  assert.equal(layoutRich(measure, { ...n, n: 150 }).units.map((u) => u.s).join(""), "150km");
  assert.equal(text({ text: "Straße", caps: true }).caps, true);
  assert.equal(layoutRich(measure, text({ text: "Straße", caps: true })).units.map((u) => u.s).join(""), "STRASSE");
});

test("type: animators start out, end at rest, and long texts still arrive", () => {
  const a = { by: "char", edge: "in", dur: 0.5, step: 0.1, y: 1, o: 0 };
  assert.equal(unitState(a, 0, 5, 0, 5).o, 0);
  assert.equal(unitState(a, 4, 5, 0.95, 5), null);
  assert.ok(timing(a, 400, 5).total < 3);
  assert.equal(unitState({ ...a, edge: "out" }, 0, 5, 1, 5), null);
  near(unitState({ ...a, edge: "out" }, 4, 5, 5, 5).o, 0);
  assert.deepEqual([0, 1, 2].map((i) => rankOf("center", i, 3)), [1, 0, 1]);
  assert.deepEqual([0, 1, 2, 3].map((i) => rankOf("random", i, 4, 7)).sort(), [0, 1, 2, 3]);
});

test("paths: lengths, trimming, following and morphing", () => {
  const [l] = polyline(parsePath("M0 0H100V100H0Z"));
  near(l.total, 400);
  const half = trimmed([l], 0, 0.5)[0];
  assert.deepEqual(half.slice(-2).map(Math.round), [100, 100]);
  assert.equal(trimmed([l], 0.3, 0.3).length, 0);
  assert.equal(trimmed([l], 0, 0.5, 0.75).length, 1); // wraps around the start as one line
  const p = pointAt("M0 0L100 0L100 100", 0.75);
  assert.deepEqual([Math.round(p.x), Math.round(p.y), Math.round(p.angle)], [100, 50, 90]);
  assert.equal(morph(parsePath("M0 0L10 0"), parsePath("M0 0L20 0"), 0.5)[0].c[4], 15);
  assert.equal(morph(parsePath("M0 0H9V9H0Z"), parsePath("M0 0L5 5"), 0.5)[0].closed, true);
  for (const kind of M.SHAPE_KINDS) if (!["chart", "path"].includes(kind)) assert.ok(shapeSubs(M.normalizeClip(base(), { type: "shape", shape: { kind } }).shape).length, kind);
  assert.deepEqual(pathBox("M10 20h30v5"), { x: 10, y: 20, w: 30, h: 5 });
});

test("transitions keep the outgoing clip underneath, mattes are not drawn themselves", () => {
  let m = base();
  const tk = m.tracks[1].id;
  const a = M.addClip(m, { type: "solid", track: tk, start: 0, dur: 2 });
  const b = M.addClip(a.model, { type: "solid", track: tk, start: 2, dur: 2 });
  m = M.setTransition(b.model, b.id, "in", "wipe-left", 1);
  assert.deepEqual(frameState(m, 2.5).layers.map((l) => l.clip.id), [a.id, b.id]);
  assert.equal(frameState(m, 3.2).layers.length, 1);
  assert.equal(M.setTransition(m, b.id, "in", "fade").clips[b.id].tin.under, undefined);
  const old = { ...m, clips: { ...m.clips, [b.id]: { ...m.clips[b.id], tin: { type: "wipe-left", dur: 1 } } } };
  assert.equal(frameState(old, 2.5).layers.length, 1);
  const push = frameState(M.setTransition(m, b.id, "in", "push-left", 1), 2.5).layers;
  near(push[1].fx.dx - push[0].fx.dx, 1); // both move together
  const t = M.addClip(m, { type: "text", start: 2, dur: 2 });
  const mm = M.updateClip(t.model, b.id, { matte: { clip: t.id, mode: "luma" } });
  const s = frameState(mm, 3.5);
  assert.deepEqual(s.layers.map((l) => l.clip.id), [b.id]);
  assert.equal(s.mattes[t.id].clip.id, t.id);
});

test("stretched compositions keep their start and end; cutting them shows the same picture", () => {
  let m = base();
  const k = M.addComp(m, { name: "T" });
  m = M.inSequence(k.model, k.id, (s) => M.addClip(s, { type: "solid", dur: 4 }).model);
  m = { ...m, comps: { ...m.comps, [k.id]: { ...m.comps[k.id], stretch: { a: 1, b: 1 } } } };
  const r = M.placeComp(m, k.id, { start: 0 });
  m = M.trimClip(r.model, r.id, "end", 10);
  assert.equal(m.clips[r.id].dur, 10);
  const time = (mm, t) => frameState(mm, t).layers[0].time;
  for (const [t, v] of [[0.5, 0.5], [5, 2], [9.5, 3.5]]) near(time(m, t), v);
  const cut = M.splitClip(m, r.id, 5).model;
  const trimmedStart = M.trimClip(m, r.id, "start", 2);
  for (const t of [2.5, 4, 6, 9.5]) {
    near(time(cut, t), time(m, t));
    near(time(trimmedStart, t), time(m, t));
  }
});

test("controls: one use changes the composition, several uses keep their own values", () => {
  let m = base();
  const k = M.addComp(m, { name: "T" });
  m = M.inSequence(k.model, k.id, (s) => {
    const a = M.addClip(s, { id: "txt", type: "text", dur: 3, text: { text: "Hi", color: "#ff000080" } });
    return M.addClip(a.model, { id: "bar", type: "shape", dur: 3, shape: { fill: { kf: [{ t: 0, v: "#ff000000" }, { t: 1, v: "#ff0000" }] } } }).model;
  });
  m = C.addControl(m, k.id, { id: "title", label: "Title", type: "text", targets: [["txt", "text.text"]], def: "Hi" });
  m = C.addControl(m, k.id, { id: "color", label: "Color", type: "color", targets: [["txt", "text.color"], ["bar", "shape.fill"]], def: "#ff0000" });
  m = M.normalizeScene(m);
  const r = M.placeComp(m, k.id, { start: 0 });
  m = C.setControls(r.model, "main", r.id, { title: "Yo", color: "#00ff00" });
  assert.equal(m.clips[r.id].vals, undefined);
  assert.equal(m.comps[k.id].clips.txt.text.text, "Yo");
  assert.equal(m.comps[k.id].clips.txt.text.color, "#00ff0080"); // keeps its opacity
  assert.deepEqual(m.comps[k.id].clips.bar.shape.fill.kf.map((x) => x.v), ["#00ff0000", "#00ff00"]);
  const d = M.duplicateClips(m, [r.id]);
  m = C.setControls(d.model, "main", d.ids[0], { title: "Second" });
  assert.equal(m.comps[k.id].clips.txt.text.text, "Yo");
  assert.equal(C.valuedModel(m, m.clips[d.ids[0]]).comps[k.id].clips.txt.text.text, "Second");
  assert.equal(C.valuedModel(m, m.clips[d.ids[0]]).comps, C.valuedModel(m, m.clips[d.ids[0]]).comps);
  assert.deepEqual(C.clipControls(m, "main", d.ids[0]).map((x) => x.value), ["Second", "#00ff00"]);
  assert.throws(() => C.setControls(m, "main", r.id, { nope: 1 }), /This template has: title, color/);
  assert.throws(() => C.setControls(m, "main", r.id, { color: "red" }), /needs a color/);
});

test("chart rows are read from text with either decimal sign", () => {
  assert.deepEqual(chartRows("Mon: 12\nTue: 1.250,5\nWed: 1,250.5\nThu 7,5: 7,5"), [{ l: "Mon", v: 12 }, { l: "Tue", v: 1250.5 }, { l: "Wed", v: 1250.5 }, { l: "Thu 7,5", v: 7.5 }]);
});

test("motion path: the clip's position is where the path begins", () => {
  const r = M.addClip(base(), { type: "shape", x: 100, y: 50, dur: 2, mp: { d: "M500 500h200", orient: true } });
  const m = M.setProp(r.model, r.id, "mp.p", { kf: [{ t: 0, v: 0 }, { t: 2, v: 1 }] });
  const l = frameState(m, 1).layers[0];
  assert.deepEqual([l.x, l.y, l.rot].map(Math.round), [200, 50, 0]);
  assert.equal(valueAt(M.propValue(m.clips[r.id], "mp.p"), 1), 0.5);
});

// Templates, controls and drawn layers for the assistant and `ofini scene` (app/src/scene/ai-design.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as D from "../../app/src/scene/ai-design.js";
import * as M from "../../app/src/scene/model.js";
import { precompose, summary } from "../../app/src/scene/ai-ops.js";
import { frameState } from "../../app/src/scene/evaluate.js";
import { TEXT_PRESETS } from "../../app/src/scene/type.js";
import { sceneDesignTools } from "../../app/src/vibe/tools/scene-design.js";

const empty = () => M.emptyScene({ width: 1920, height: 1080 });
const words = (m, id) => JSON.stringify(m.comps[m.clips[id].comp].clips);

test("the library is searched in both languages and shows the controls of one entry", async () => {
  assert.ok((await D.library()).templates.length >= 24);
  assert.ok((await D.library({ query: "Diagramm" })).assets.some((l) => l.startsWith("a-chart")));
  assert.equal((await D.library({ kind: "assets", query: "cat" })).templates.length, 0);
  assert.match((await D.library({ query: "zzz" })).note, /Nothing matches/);
  const one = await D.library({ id: "event" }, { lang: "de" });
  assert.equal(one.name, "Sommerfest");
  assert.equal(one.controls.find((c) => c.id === "month").value, "Juni");
  await assert.rejects(D.library({ id: "nope" }), /There is no template “nope”.*papercut.*a-chart/s);
});

test("a template is added with values, place and length, and wrong values are named", async () => {
  const r = await D.addTemplate(empty(), { id: "slab", start: 2, dur: 9, values: { name: "Kim", accent: "#00aa55" } });
  assert.deepEqual([r.result.start, r.result.end], [2, 11]);
  assert.match(words(r.model, r.result.id), /"Kim"/);
  const s = summary(r.model, { clips: [r.result.id] });
  assert.match(s.clips[0], /controls=accent,second,name,role/);
  assert.equal(s.detail[0].controls.find((c) => c.id === "name").value, "Kim");
  const a = await D.addTemplate(r.model, { id: "a-sticker", x: 300, y: 200, scale: 0.5 });
  assert.equal(a.result.start, 11, "at the end");
  assert.deepEqual([a.model.clips[a.result.id].x, a.model.clips[a.result.id].sx], [300, 0.5]);
  await assert.rejects(D.addTemplate(empty(), { id: "slab", values: { titel: "x" } }), /no control “titel”.*name, role/);
  await assert.rejects(D.addTemplate(empty(), { id: "slab", values: { accent: "red-ish" } }), /needs a color/);
  await assert.rejects(D.addTemplate(empty(), { id: "event", dur: 60 }), /fixed length/);
  const c = D.controls(a.model, { id: r.result.id, values: { role: "Baker" } });
  assert.equal(c.result.controls.find((x) => x.id === "role").value, "Baker");
  assert.equal(D.controls(c.model, { id: r.result.id }).model, c.model, "reading changes nothing");
});

test("a composition gets controls that work, and one that would do nothing is refused", () => {
  let m = empty();
  const t = M.addClip(m, { type: "text", start: 0, dur: 4, text: { text: "Hello" } });
  const b = M.addClip(t.model, { type: "shape", start: 0, dur: 4, shape: { kind: "rect", w: 100, h: 50, fill: "#ff0000" } });
  const p = precompose(b.model, { ids: [t.id, b.id], name: "Mine" });
  const comp = p.result.comp;
  m = p.model;
  const ids = Object.values(m.comps[comp].clips);
  const text = ids.find((c) => c.type === "text").id;
  const box = ids.find((c) => c.type === "shape").id;
  m = D.makeControl(m, { comp, id: "title", label: "Title", type: "text", targets: [{ clip: text, path: "text.text" }] }).model;
  const r = D.makeControl(m, { comp, id: "main", type: "color", targets: [{ clip: box, path: "shape.fill" }, { clip: text, path: "text.color", on: true }] });
  assert.deepEqual(r.result.controls.map((c) => [c.id, c.value]), [["title", "Hello"], ["main", "#ff0000"]]);
  const clip = p.result.id;
  assert.equal(D.controls(r.model, { id: clip, values: { title: "Bye" } }).result.controls[0].value, "Bye");
  assert.throws(() => D.makeControl(m, { comp, id: "x", type: "color", targets: [{ clip: text, path: "text.colour" }] }), /does not react to a color/);
  assert.throws(() => D.makeControl(m, { comp, id: "x", type: "text", targets: [{ clip: "zz", path: "text.text" }] }), /There is no clip “zz”/);
  assert.throws(() => D.makeControl(m, { comp: "k0", id: "x", type: "text", targets: [] }), /There is no composition/);
  assert.equal(D.makeControl(r.model, { comp, action: "remove", id: "main" }).result.controls.length, 1);
});

test("text motion, counting, paths, charts, repeaters, mattes and motion paths build frames", () => {
  const t = M.addClip(empty(), { type: "text", start: 0, dur: 4, text: { text: "Sold: {n}" } });
  let r = D.textMotion(t.model, { ids: [t.id], preset: "rise-words", step: 0.1, count: { to: 1200, dur: 1 } });
  r = D.textMotion(r.model, { ids: [t.id], edge: "out", preset: "soft-words" });
  assert.equal(r.model.clips[t.id].text.ani.length, 2);
  assert.equal(r.model.clips[t.id].text.n.kf[1].v, 1200);
  assert.throws(() => D.textMotion(t.model, { ids: [t.id], preset: "zap" }), /Unknown text animation/);
  const p = D.drawPath(r.model, { d: "M0 0L100 50L0 100", box: [100, 100], width: 400, stroke: "#ff0000", drawIn: 1, morphTo: "M0 50L100 50L0 60" });
  assert.equal(p.model.clips[p.result.id].shape.trimE.kf.length, 2);
  assert.throws(() => D.drawPath(empty(), { d: "hello!", box: [1, 1] }), /SVG path data/);
  assert.throws(() => D.drawPath(empty(), { d: "M0 0L1 1", box: [1, 1], drawIn: 1 }), /stroke color/);
  const c = D.addChart(p.model, { data: "Mon: 12\nTue: 18", type: "line", suffix: " €" });
  assert.equal(c.model.clips[c.result.id].shape.chart.data.length, 2);
  assert.throws(() => D.addChart(empty(), { data: "nothing" }), /needs rows/);
  const rep = D.repeat(c.model, { id: p.result.id, n: 12, mode: "radial", radius: 300, colors: ["#ff0000", "#00ff00"] });
  assert.deepEqual([rep.result.repeat.n, rep.result.repeat.r], [12, 300]);
  assert.throws(() => D.repeat(c.model, { id: p.result.id, n: 1 }), /2 to 400/);
  const mt = D.matte(rep.model, { id: c.result.id, by: t.id });
  assert.throws(() => D.matte(rep.model, { id: t.id, by: t.id }), /its own matte/);
  const mp = D.motionPath(mt.model, { id: p.result.id, d: "M0 0C300 -200 600 200 900 0", to: 2, orient: true });
  const x = (time) => frameState(mp.model, time).layers.find((l) => l.clip?.id === p.result.id || l.id === p.result.id);
  assert.ok(x(1));
  for (const id of [t.id, c.result.id, p.result.id]) assert.ok(summary(mp.model, { clips: [id] }).detail[0].id);
  assert.equal(D.motionPath(mp.model, { id: p.result.id, off: true }).model.clips[p.result.id].mp, undefined);
  assert.equal(D.repeat(mp.model, { id: p.result.id, off: true }).model.clips[p.result.id].rep, undefined);
});

test("the tool offers exactly the text animations that exist", () => {
  const tool = sceneDesignTools({}).find((x) => x.name === "scene_text_motion");
  const list = JSON.parse(JSON.stringify(tool.parameters ?? tool.schema ?? tool.inputSchema)).properties.preset.enum;
  assert.deepEqual(list, [...Object.keys(TEXT_PRESETS), "none"]);
});

test("finance: a table as text, a look for the whole film, and errors that help", async () => {
  const r = await D.addTemplate(empty(), { id: "columns", values: { data: "Month,Sales\nJan,1.5\nFeb,2.75" } });
  const data = D.controls(r.model, { id: r.result.id }).result.controls.find((c) => c.type === "table");
  assert.deepEqual([data.value.rows, data.value.columns], [2, 2]);
  assert.match(data.value.table, /Feb\t2\.75/);
  await assert.rejects(D.addTemplate(empty(), { id: "columns", values: { data: "hello" } }), /table/i);

  const l = await D.look(r.model, { style: "paper", brand: { name: "Mine", accent: "#d22222" } });
  assert.equal(l.result.changed, 1);
  assert.notEqual(l.result.colors.down.toLowerCase(), "#d22222");
  assert.equal(D.controls(l.model, { id: r.result.id }).result.controls.find((c) => c.type === "table").value.table, data.value.table, "numbers stay");
  assert.equal((await D.look(l.model)).result.look.brand.name, "Mine");
  assert.equal((await D.look(l.model, { brand: "none" })).result.look.brand, undefined);
  await assert.rejects(D.look(r.model, { style: "neon" }), /night.*paper/s);
  await assert.rejects(D.look(r.model, { brand: { accent: "red" } }), /brand\.accent needs a color/);

  const s = D.setData(l.model, { id: r.result.id }, { table: { cols: ["", "A"], rows: [["x", 3]] }, link: { kind: "sheet", doc: "Budget" } });
  assert.equal(D.linked(s.model).length, 1);
  assert.match(s.result.from, /Budget/);
});

test("charts from a table", () => {
  const c = D.addChart(empty(), { type: "race", table: "Year\tA\tB\n2024\t1\t2\n2025\t3\t1", format: "pct", numbers: "de" });
  assert.equal(c.model.clips[c.result.id].shape.chart.table.rows.length, 2);
  assert.throws(() => D.addChart(empty(), { type: "candles", table: "Day\tA\nx\t1" }), /five columns/);
  assert.throws(() => D.addChart(empty(), { type: "stack" }), /needs table/);
});

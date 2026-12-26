// The look of a film: styles, brands and what happens to templates that are already in it.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../app/src/scene/model.js";
import { applyLook, normBrand, normLook, brandFile, readBrandFile } from "../../app/src/scene/look.js";
import { STYLES, CLEAR, styleOf } from "../../app/src/scene/templates/styles.js";
import { colorDistance, contrast, inkOn } from "../../app/src/scene/color.js";
import { buildTemplate } from "../../app/src/scene/templates/index.js";
import { insertTemplate, sceneFromTemplate, lookOf } from "../../app/src/scene/templates/use.js";
import { clipControls, setControls } from "../../app/src/scene/controls.js";
import { sceneRecords, applySceneRecords } from "../../app/src/scene/collab.js";

const clear = (s, name) => {
  for (const [a, b] of [["accent", "up"], ["accent", "down"], ["up", "down"]]) assert.ok(colorDistance(s[a], s[b]) >= CLEAR, `${name}: ${a} ${s[a]} and ${b} ${s[b]} are ${colorDistance(s[a], s[b]).toFixed(3)} apart`);
};
const vals = (m, id) => Object.fromEntries(clipControls(m, "main", id).map((c) => [c.id, c.value]));

test("the accent of a style is never taken for rising or falling, and its text reads", () => {
  for (const [id, s] of Object.entries(STYLES)) {
    clear(s, id);
    assert.deepEqual([styleOf(id).up, styleOf(id).down], [s.up, s.down], `${id} keeps its own colors`);
    assert.ok(contrast(s.ink, s.back) >= 7, `${id}: text`);
    for (const k of ["accent", "up", "down"]) assert.ok(contrast(s[k], s.back) >= 3, `${id}: ${k} on the ground ${contrast(s[k], s.back).toFixed(2)}`);
    assert.ok(contrast(inkOn(s.accent), s.accent) >= 4.5, `${id}: words on the accent`);
  }
});

test("a brand in red, green or any other color moves the colors for good and bad out of its way", () => {
  for (const id of Object.keys(STYLES))
    for (const accent of ["#e3001b", "#c2371f", "#00a651", "#1e7b58", "#ff6600", "#0066cc", "#ffcc00", "#e5195f", "#7a28cb", "#00b5e2", "#111111", "#ffffff"]) clear(styleOf(id, { colors: { accent } }), `${id} with ${accent}`);
});

test("a film takes a style: words, numbers and tables stay, colors and drawing change", async () => {
  let m = sceneFromTemplate(await buildTemplate("movers", { lang: "de" }));
  const id = Object.keys(m.clips)[0];
  m = setControls(m, "main", id, { title: "Meine Woche", data: "A: 3\nB: -2", accent: "#123456" });
  const r = await applyLook(m, { style: "paper" });
  assert.deepEqual([r.changed, r.recolored], [1, 0]);
  const v = vals(r.model, id);
  assert.equal(v.title, "Meine Woche");
  assert.deepEqual(v.data.rows, [["A", 3], ["B", -2]]);
  assert.equal(v.back, STYLES.paper.back.toLowerCase());
  assert.equal(v.accent, STYLES.paper.accent.toLowerCase());
  assert.equal(v.source, "Beispieldaten, frei erfunden");
  const again = await applyLook(M.normalizeScene(JSON.parse(JSON.stringify(r.model))), { style: "loud", brand: { name: "Own", colors: { accent: "#0066cc" }, font: "Georgia" } });
  assert.deepEqual([again.changed, again.recolored], [1, 0], "a stored film is still recognized as unchanged");
  assert.equal(vals(again.model, id).accent, "#0066cc");
  assert.ok(Object.values(again.model.comps)[0].clips && JSON.stringify(again.model.comps).includes("Georgia"));
  const back = await applyLook(again.model, { style: "night", brand: null });
  assert.equal(back.changed, 1);
  assert.ok(!JSON.stringify(back.model.comps).includes("Georgia"));
});

test("a template changed by hand keeps its layers and takes the colors", async () => {
  let m = sceneFromTemplate(await buildTemplate("steps"));
  const k = Object.values(m.comps)[0];
  const chart = Object.values(k.clips).find((c) => c.shape?.chart);
  m = { ...m, comps: { [k.id]: { ...k, clips: { ...k.clips, [chart.id]: { ...chart, x: chart.x + 40 } } } } };
  const r = await applyLook(m, { style: "bank" });
  assert.deepEqual([r.changed, r.recolored], [0, 1]);
  assert.equal(r.model.comps[k.id].clips[chart.id].x, chart.x + 40);
  assert.equal(vals(r.model, Object.keys(m.clips)[0]).back, "#ffffff");
});

test("new templates follow the look of the film, and other templates stay as they are", async () => {
  let m = sceneFromTemplate(await buildTemplate("papercut"));
  const before = JSON.stringify(m.comps);
  m = (await applyLook(m, { style: "loud" })).model;
  assert.equal(JSON.stringify(m.comps), before);
  const r = insertTemplate(m, "main", await buildTemplate("chapter", lookOf(m)), {});
  assert.equal(vals(r.model, r.id).back, STYLES.loud.back.toLowerCase());
  const t = insertTemplate(m, "main", await buildTemplate("timer"), { use: 60 });
  assert.equal(M.sequence(t.model, "main").clips[t.id].dur, 60);
});

test("brands: only known fields, a file for colleagues, and the look is shared live", () => {
  assert.equal(normBrand({ name: "x" }), null);
  const b = normBrand({ name: " Mine ", colors: { accent: "#0066CC", bad: "#123456", ink: "red" }, font: 'Ge"orgia', logo: "javascript:alert(1)", x: 1 });
  assert.deepEqual(b, { name: "Mine", colors: { accent: "#0066cc" }, font: "Georgia" });
  assert.deepEqual(readBrandFile(brandFile(b)), b);
  assert.throws(() => readBrandFile("{}"), /not a brand file/);
  assert.equal(normLook({ style: "nope" }), null);
  const m = { ...M.emptyScene(), look: { style: "bank" } };
  assert.deepEqual(applySceneRecords(M.emptyScene(), sceneRecords(m)).look, { style: "bank" });
});

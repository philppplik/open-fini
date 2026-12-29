// Explanations on the whiteboard (app/src/office/board/explain): the ready ones, their facts, and life on a board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildExplanation, ExplainError } from "../../app/src/office/board/explain/build.js";
import { addExplanation } from "../../app/src/office/board/explain/insert.js";
import { SAMPLE_IDS, sampleScript, listSamples } from "../../app/src/office/board/explain/samples.js";
import { checkFormula, checkSentence } from "../../app/src/office/board/explain/facts.js";
import { packInk, unpackInk } from "../../app/src/engine/pen/ink.js";
import * as M from "../../app/src/office/board/model.js";
import { writeExcalidraw, writeTldraw } from "../../app/src/office/board/formats.js";
import { pageDisplayList } from "../../app/src/office/board/render.js";

const board = (script, seed) => addExplanation(M.emptyModel(), buildExplanation(script, { seed }), { page: "p1" });
const build = (...steps) => buildExplanation({ steps });
const inks = (m) => Object.values(m.elements).filter((e) => e.type === "ink");

for (const lang of ["en", "de"]) {
  test(`every ready explanation builds without a warning (${lang})`, () => {
    assert.ok(SAMPLE_IDS.length >= 7);
    for (const id of SAMPLE_IDS) {
      const r = buildExplanation(sampleScript(id, lang));
      assert.deepEqual(r.warnings, [], id);
      assert.ok(r.duration > 15 && r.duration < 90, `${id}: ${r.duration} s`);
      let clock = 0;
      for (const s of r.steps) {
        assert.ok(s.start >= clock - 1e-6 && s.end >= s.start);
        for (const p of s.parts) for (const q of p.strokes) assert.ok(q.points.every((v) => v.every(Number.isFinite)) && q.points[0][3] >= s.start - 1e-6 && q.points.at(-1)[3] <= s.end + 1e-6, `${id}: a stroke outside its step`);
        clock = s.end;
      }
    }
    assert.equal(listSamples(lang).length, SAMPLE_IDS.length);
  });
}

test("no two explanations are written the same way, one seed always is", () => {
  const ink = (seed) => JSON.stringify(inks(board(sampleScript("symmetry"), seed).model).map((e) => e.strokes));
  assert.equal(ink(1), ink(1));
  assert.notEqual(ink(1), ink(2));
});

test("wrong facts are refused with the step", () => {
  assert.throws(() => build({ draw: "rect", id: "r", size: [8, 4] }, { axis: 45, of: "r" }), (e) => e instanceof ExplainError && e.step === 2);
  assert.throws(() => build({ math: "2 + 2 = 5" }), /not true/);
  assert.throws(() => build({ say: "As we know, 7 * 8 = 54" }), /not true/);
  assert.throws(() => build({ draw: "rect", id: "r" }, { equal: ["r.side 1", "r.side 2"] }), /not equally long/);
  assert.throws(() => build({ draw: "triangle", id: "t" }, { rightAngle: "t.corner 1" }), /no right angle/);
  assert.throws(() => build({ circle: "nothing" }), /nothing/i);
  assert.equal(checkFormula("\\frac{1}{2} + \\frac{1}{4} = \\frac{3}{4}").state, "right");
  assert.equal(checkFormula("a^2 + b^2 = c^2").state, "open");
  assert.equal(checkSentence("So 3 + 4 = 7")[0].state, "right");
});

test("an explanation is a frame with ink that stays small enough to share", () => {
  for (const id of SAMPLE_IDS) {
    const { model, frame } = board(sampleScript(id));
    const f = model.elements[frame];
    assert.ok(f.explain.steps.length > 3);
    for (const e of inks(model)) {
      assert.equal(e.frame, frame);
      assert.ok(e.x >= f.x && e.y >= f.y && e.x + e.w <= f.x + f.w && e.y + e.h <= f.y + f.h, `${id}: ${e.text || e.alt} leaves the frame`);
      assert.ok(e.text || e.alt, "read aloud as something");
      assert.ok(JSON.stringify(e).length < 60000, `${id}: ${e.text || e.alt} is too large for one record`);
    }
    // the file and another person get the same board
    assert.deepEqual(M.normalizeBoard(JSON.parse(JSON.stringify(model))).elements, JSON.parse(JSON.stringify(model.elements)), id);
    assert.deepEqual(Object.keys(M.applyBoardRecords(M.emptyModel(), M.boardRecords(model)).elements).sort(), Object.keys(model.elements).sort());
  }
});

test("a second explanation goes beside the first, its text is found and written up", () => {
  const one = board(sampleScript("symmetry")).model;
  const { model, frame } = addExplanation(one, buildExplanation(sampleScript("circuit")), { page: "p1" });
  const [a, b] = Object.values(model.elements).filter((e) => e.type === "frame").sort((p, q) => p.x - q.x);
  assert.equal(b.id, frame);
  assert.ok(b.x > a.x + a.w);
  const md = M.boardToMarkdown(model).markdown;
  assert.match(md, /A rectangle has exactly two axes of symmetry\./);
  assert.match(md, /Open: no current, no light/);
});

test("a drawn arrow and its name follow what they join", () => {
  const { model } = board(sampleScript("water"));
  const list = inks(model);
  const sun = list.find((e) => e.alt === "sun" || e.alt === "Sun");
  const arrow = list.find((e) => e.tips && !e.text && e.start.id === sun.id);
  const name = list.find((e) => e.tips && e.text && e.start.id === sun.id);
  const tip = (e, el, k) => M.rotate([e.x + (el[k][0] / e.iw) * e.w, e.y + (el[k][1] / e.ih) * e.h], M.center(e), e.angle || 0);
  const target = (m, end) => [m.elements[end.id].x + m.elements[end.id].w * end.at[0], m.elements[end.id].y + m.elements[end.id].h * end.at[1]];
  const moved = M.moveElements(model, [sun.id], 300, 40);
  const next = moved.elements[arrow.id];
  for (const [i, end] of [[0, next.start], [1, next.end]]) {
    const at = tip(next, next.tips, i);
    const want = target(moved, end);
    assert.ok(Math.hypot(at[0] - want[0], at[1] - want[1]) < 1, `end ${i}: ${at} instead of ${want}`);
  }
  assert.equal(moved.elements[name.id].x, Math.round((name.x + 150) * 100) / 100);
  assert.equal(moved.elements[name.id].angle || 0, 0);
  // without its target the arrow stays where it is
  const alone = M.removeElements(model, [sun.id]).elements[arrow.id];
  assert.equal(alone.x, arrow.x);
  assert.equal(alone.tips, undefined);
  // a copy is tied to the copied sun
  const frame = list[0].frame;
  const copy = M.duplicateElements(model, [frame], 0, 2000).model;
  const twin = inks(copy).find((e) => e.y > 1900 && e.tips && !e.text && copy.elements[e.start.id].alt === sun.alt);
  assert.ok(copy.elements[twin.start.id].y > 1900);
});

test("ink can be resized, hit, drawn and exported", () => {
  const { model } = board(sampleScript("fractions"));
  const word = inks(model).find((e) => /addieren|Adding/.test(e.text || ""));
  const big = M.resizeElement(word, { x: word.x, y: word.y, w: word.w * 2, h: word.h * 2 });
  const width = (e) => Math.max(...M.inkStrokes(e).flatMap((s) => s.points.map((p) => p[0])));
  assert.ok(Math.abs(width(big) - 2 * width(word)) < 2);
  assert.ok(M.hitTest(word, word.x + word.w / 2, word.y + word.h / 2));
  const bar = inks(board(sampleScript("symmetry")).model).find((e) => e.alt === "Rectangle" || e.alt === "rectangle");
  assert.ok(M.hitTest(bar, bar.x, bar.y + bar.h / 2));
  assert.ok(!M.hitTest(bar, bar.x + bar.w / 4, bar.y + bar.h / 4), "the inside of a drawn figure lets clicks through");
  assert.ok(pageDisplayList(model, "p1").items[1].items.length > 100);
  const ex = writeExcalidraw(model);
  assert.ok(ex.json.elements.filter((e) => e.type === "freedraw").length > 50);
  assert.equal(new Set(ex.json.elements.map((e) => e.id)).size, ex.json.elements.length);
  assert.ok(writeTldraw(model).json.records.filter((r) => r.type === "draw").length > 50);
});

test("stored ink stays on the line that was drawn, corners included", () => {
  const off = (p, a, b) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dy * k);
  };
  for (const s of buildExplanation(sampleScript("symmetry")).steps) for (const p of s.parts) {
    const k = packInk(p.strokes);
    unpackInk(k.ink).forEach((u, i) => {
      const O = p.strokes[i].points;
      for (const q of u.points) assert.ok(O.some((a, n) => n && off([q[0] + k.x, q[1] + k.y], O[n - 1], a) < 1), `${p.kind}: ${q}`);
    });
  }
});

test("damaged ink and playback data are left out", () => {
  const { model, frame } = board(sampleScript("symmetry"));
  const raw = JSON.parse(JSON.stringify(model));
  const [a, b] = Object.values(raw.elements).filter((e) => e.type === "ink");
  a.strokes = [["x", 1, 2, 3, 4], [1, 2]];
  b.strokes = [[2, 0, 0, 50, 0, 1e12, 0, 50, 1], ...b.strokes];
  raw.elements[frame].explain.steps[1].start = -5;
  raw.elements[frame].explain.steps[1].end = "soon";
  const m = M.normalizeBoard(raw);
  assert.equal(m.elements[a.id], undefined);
  assert.equal(m.elements[b.id].strokes.length, b.strokes.length - 1);
  assert.equal(m.elements[frame].explain, undefined);
});

// ---------------------------------------------------------------------------------------------- the capability

const { registry } = await import("../../app/src/vibe/tools/capabilities.js");
const { runCapability } = await import("../../app/src/capabilities/run.js");
const { Doc } = await import("../../app/src/core/doc.js");
const { OfficeProject } = await import("../../app/src/core/office.js");
const { SAMPLE_NAMES } = await import("../../app/src/office/board/explain/words.js");
const { OFFICE_SKILLS } = await import("../../app/src/ai/skills-office.js");
const cap = registry.get("board.explanation.create");
const boardDoc = (kind = "board") => {
  const doc = new Doc({ name: "Board", studio: "office", width: 100, height: 100 });
  doc.office = new OfficeProject(M.emptyModel(), kind);
  return doc;
};

test("board_explain: the examples work, one undo step, replace keeps the place", async () => {
  assert.deepEqual(SAMPLE_NAMES, SAMPLE_IDS);
  for (const e of cap.examples) {
    const doc = boardDoc();
    const r = await runCapability(cap, { doc, app: null }, e.input);
    assert.equal(r.warnings, undefined, e.says);
    assert.ok(doc.office.model.elements[r.id].explain);
    doc.history.undo();
    assert.deepEqual(doc.office.model.elements, {});
  }
  const doc = boardDoc();
  const a = await runCapability(cap, { doc, app: null }, { sample: "circuit" });
  const b = await runCapability(cap, { doc, app: null }, { sample: "water" });
  const { x } = doc.office.model.elements[b.id];
  const c = await runCapability(cap, { doc, app: null }, { sample: "market", replace: b.id });
  assert.equal(doc.office.model.elements[c.id].x, x);
  assert.deepEqual(Object.values(doc.office.model.elements).filter((e) => e.explain).map((e) => e.id).sort(), [a.id, c.id].sort());
  const before = doc.office.model;
  assert.ok((await runCapability(cap, { doc, app: null }, { sample: "water" }, { dryRun: true })).dryRun);
  assert.deepEqual(Object.keys(doc.office.model.elements), Object.keys(before.elements));
});

test("board_explain: errors say what to change, nothing is drawn", async () => {
  const doc = boardDoc();
  const go = (input, host = { doc, app: null }) => runCapability(cap, host, input);
  await assert.rejects(go({ title: "x", steps: [{ draw: "rect", id: "r" }, { axis: 45, of: "r" }] }), (e) => e.code === "invalid_input" && e.path === "steps[1]" && /whole script/.test(e.hint));
  await assert.rejects(go({ title: "x" }), (e) => e.path === "steps");
  await assert.rejects(go({ sample: "water", replace: "nope" }), (e) => e.code === "not_found");
  await assert.rejects(go({ sample: "water" }, { doc: boardDoc("sheet"), app: null }), (e) => /office_new/.test(e.hint));
  await assert.rejects(go({ sample: "water" }, { doc, app: { prefs: { labsExplain: false } } }), (e) => e.code === "not_allowed" && /Labs/.test(e.hint));
  assert.deepEqual(doc.office.model.elements, {});
});

test("the skill's example builds, and it names every action and drawing", async () => {
  const skill = OFFICE_SKILLS.find((s) => s.includes("name: explain-on-board"));
  const script = JSON.parse(/## Example: a process\n([\s\S]*?)\n\n##/.exec(skill)[1]);
  assert.deepEqual(buildExplanation(script).warnings, []);
  const { ACTIONS, DRAWINGS, FIGURES } = await import("../../app/src/office/board/explain/words.js");
  for (const w of [...ACTIONS, ...DRAWINGS, ...FIGURES]) assert.match(skill, new RegExp(`\\b${w}\\b`), w);
});

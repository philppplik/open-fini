// "Show me" (app/src/ui/guide): the words that find a guide, which step is next, and that it only shows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUIDES, guideFor, numbersAbove } from "../../app/src/ui/guide/guides.js";
import { nextStep } from "../../app/src/ui/guide/show.js";
import { answerFor } from "../../app/src/ui/guide/ask.js";

const ASKED = {
  "cut-out": ["How do I cut somebody out?", "remove the background", "isolate a person", "Wie stelle ich jemanden frei?", "Person freistellen", "Hintergrund weg", "Wie entferne ich den Hintergrund?"],
  "round-corners": ["How can I make rounded corners?", "round the corners of a box", "Wie runde ich die Ecken ab?", "abgerundete Ecken", "Eckenradius"],
  "page-number": ["add page numbers", "How do I number my pages?", "Wie füge ich eine Seitenzahl ein?", "Seiten nummerieren"],
  sum: ["How do I add up a column?", "sum of these numbers", "total below the list", "Wie rechne ich die Zahlen zusammen?", "Summe unten", "Spalte addieren"],
  "cut-clip": ["How do I split a clip?", "cut the video in two", "Wie schneide ich einen Clip?", "Video teilen", "Clip zerschneiden"],
};
const OTHERS = ["How do I export a PDF?", "What is the price?", "Wie ändere ich die Schrift?", "Make the background blue", "Mach den Hintergrund blau", "Wie drehe ich ein Bild?", "Add a page", "Neue Seite", "cut and paste", "Wie füge ich ein Video ein?", "a round table", "eine runde Form zeichnen", "Print the document"];

test("everyday questions in English and German find their guide, others find none", () => {
  for (const [id, list] of Object.entries(ASKED)) for (const q of list) assert.equal(guideFor(q)?.id, id, q);
  for (const q of OTHERS) assert.equal(guideFor(q), null, q);
});

test("every guide says what is needed first, and every step has a control and a sentence", () => {
  for (const g of GUIDES) {
    assert.ok(g.after && g.after !== g.title, `${g.id} says what comes next`);
    assert.ok(g.title && g.need.control && g.need.say && typeof g.here === "function", g.id);
    for (const s of g.steps) assert.ok(s.control && s.say && (s.done || /^cmd:/.test(s.control)), g.id);
  }
});

test("the guide only shows: its code runs no command and presses, types and changes nothing", () => {
  for (const f of ["show.js", "controls.js", "guides.js"]) {
    const code = readFileSync(new URL(`../../app/src/ui/guide/${f}`, import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /\.run\(|\.click\(|dispatchEvent|\.setTool\(|setStudio\(|\.select\(|\.tx\(|\.value\s*=[^=]|\.show\(|execCommand/, f);
  }
});

test("the range above a cell is the real one", () => {
  const v = (cells, r, c = 0) => ({ sheet: { cells }, sel: { r, c } });
  assert.equal(numbersAbove(v({ A1: { v: 3 }, A2: { v: 4 }, A3: { v: 5 } }, 3)), "A1:A3");
  assert.equal(numbersAbove(v({ B1: { v: "Price" }, B2: { v: 4 }, B3: { f: "=B2*2" } }, 3, 1)), "B2:B3", "a heading is not a number");
  assert.equal(numbersAbove(v({ A1: { v: 3 } }, 3)), "", "a gap: there is nothing directly above");
  assert.equal(numbersAbove(v({}, 0)), "");
});

test("the next step: over what is done, back to what must stay, by what has run", () => {
  const app = { a: false, b: false };
  const steps = [{ done: (x) => x.a, keep: true }, { done: (x) => x.b }, {}];
  const at = (i, ran = []) => nextStep(steps, i, app, [], new Set(ran));
  assert.equal(at(0), 0);
  app.a = true;
  assert.equal(at(0), 1);
  app.a = false;
  assert.equal(at(1), 0, "undone: the guide goes back");
  Object.assign(app, { a: true, b: true });
  assert.equal(at(0), 2);
  assert.equal(at(2, [2]), 3, "a command that has run");
  assert.equal(nextStep([{ done: () => { throw new Error("loading"); } }], 0, app, [], new Set()), 0);
});

test("steps of a model: controls that do not exist are left out and named; without any, nothing is shown", () => {
  const app = { commands: new Map([["file.save", { id: "file.save", label: "Save" }]]), toolClasses: new Map(), isEnabled: () => true };
  const r = answerFor(app, { question: "something rare", steps: [{ control: "cmd:file.save", say: "Save it." }, { control: "cmd:magic.wand" }, { control: "nonsense" }] });
  assert.deepEqual(r.guide.steps.map((s) => s.control), ["cmd:file.save"]);
  assert.deepEqual(r.dropped, ["cmd:magic.wand", "nonsense"]);
  assert.equal(answerFor(app, { question: "How do I cut somebody out?", steps: [{ control: "cmd:file.save" }] }).guide.id, "cut-out", "a prepared guide comes first");
});

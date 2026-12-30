// "Show me" (app/src/ui/guide): the words that find a guide, which step is next, and that it only shows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUIDES, guideFor, keysIn, numbersAbove } from "../../app/src/ui/guide/guides.js";
import { nextStep } from "../../app/src/ui/guide/show.js";
import { answerFor } from "../../app/src/ui/guide/ask.js";

const ASKED = {
  "cut-out": ["How do I cut somebody out?", "remove the background", "isolate a person", "Wie stelle ich jemanden frei?", "Person freistellen", "Hintergrund weg", "Wie entferne ich den Hintergrund?"],
  "round-corners": ["How can I make rounded corners?", "round the corners of a box", "Wie runde ich die Ecken ab?", "abgerundete Ecken", "Eckenradius"],
  "page-number": ["add page numbers", "How do I number my pages?", "Wie füge ich eine Seitenzahl ein?", "Seiten nummerieren"],
  sum: ["How do I add up a column?", "sum of these numbers", "total below the list", "Wie rechne ich die Zahlen zusammen?", "Summe unten", "Spalte addieren"],
  "cut-clip": ["How do I split a clip?", "cut the video in two", "Wie schneide ich einen Clip?", "Video teilen", "Clip zerschneiden"],
};
const OTHERS = ["What is the price?", "Wie ändere ich die Schriftart?", "Make the background blue", "Mach den Hintergrund blau", "Wie drehe ich ein Bild?", "Add a page", "Neue Seite", "cut and paste", "Wie füge ich ein Video ein?", "a round table", "eine runde Form zeichnen", "Print the document"];

test("everyday questions in English and German find their guide, others find none", () => {
  for (const [id, list] of Object.entries(ASKED)) for (const q of list) assert.equal(guideFor(q)?.id, id, q);
  for (const q of OTHERS) assert.equal(guideFor(q), null, q);
});

test("every guide says what is needed first, and every step has a control and a sentence", () => {
  for (const g of GUIDES) {
    assert.ok(g.after && g.after !== g.title, `${g.id} says what comes next`);
    assert.ok(g.title && g.need.control && g.need.say && typeof g.here === "function", g.id);
    for (const s of g.steps) assert.ok(s.control && s.say && (s.done || s.look || /^cmd:/.test(s.control)), g.id);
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

test("the most used questions find the right guide and not a similar one", () => {
  const asked = {
    "vector-tools": ["Which vector tools are there?", "Welche Vektorwerkzeuge gibt es?", "Which tool should I use for drawing? pen tool"],
    gradients: ["How do the gradient tools work?", "Wie funktionieren die verschiedenen Verläufe?", "Farbverlauf"],
    "scene-keyframes": ["How do I set keyframes?", "Wie setze ich Keyframes?", "animate a title"],
    "world-keyframes": ["keyframes in World", "Wie animiere ich in 3D?", "Keyframes in der World setzen"],
    crop: ["How do I crop a picture?", "Bild zuschneiden"],
    resize: ["make the image smaller", "Bild verkleinern", "Größe vom Bild ändern"],
    text: ["add text", "Wie schreibe ich einen Text?"],
    color: ["How do I change the color?", "Farbe ändern"],
    align: ["align two objects", "Objekte ausrichten"],
    "insert-picture": ["insert a picture", "Wie füge ich ein Bild ein?"],
    export: ["How do I export a PDF?", "Als PDF speichern", "Video exportieren"],
    save: ["How do I save?", "Datei speichern"],
    share: ["work together with others", "Wie teile ich ein Dokument?", "Dokument teilen"],
    music: ["add music to my video", "Musik einfügen"],
    table: ["insert a table", "Tabelle einfügen"],
    chart: ["make a chart", "Diagramm erstellen"],
    slides: ["add a slide", "Präsentation starten", "neue Folie"],
  };
  for (const [id, list] of Object.entries(asked)) for (const q of list) assert.equal(guideFor(q)?.id, id, q);
  for (const q of ["table of contents", "animate", "What is the price?", "Wie spät ist es?", "Druck die Seite"]) assert.equal(guideFor(q), null, q);
});

test("Where is what: the studio that is named, else the one that is open", () => {
  const app = { doc: {}, studio: "pixel" };
  assert.equal(guideFor("Where is what?", app).tour, "pixel");
  assert.equal(guideFor("Wo ist was in Vector?", app).tour, "vector");
  assert.equal(guideFor("Where is what?"), null, "nothing is open and no studio named");
});

test("a comparison goes on only when the person says so", () => {
  const steps = [{ look: true }, { look: true }];
  assert.equal(nextStep(steps, 0, {}, [], new Set()), 0);
  assert.equal(nextStep(steps, 0, {}, [], new Set([0])), 1);
});

test("keyframes are counted wherever they are", () => {
  assert.equal(keysIn({ x: { kf: [{ t: 0 }, { t: 1 }] }, y: 3, fx: [{ p: { a: { kf: [{ t: 0 }] } } }] }), 3);
});

test("a pasted page does not freeze the search for a guide", () => {
  for (const word of ["add ", "share ", "key frame ", "align bild ", "change picture "]) {
    const start = performance.now();
    guideFor(word.repeat(5000));
    assert.ok(performance.now() - start < 500, word);
  }
});

test("a studio in a question is found as a whole word", () => {
  assert.equal(guideFor("Where is everything in Pixel?")?.id, "where-pixel");
  assert.equal(guideFor("Where is everything in (vector)?")?.id, "where-vector");
  assert.equal(guideFor("Where is everything in the pixels?")?.id, undefined);
});

// "Show me" (app/src/ui/guide): the words that find a guide, which step is next, and that it only shows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GUIDES, guideFor } from "../../app/src/ui/guide/guides.js";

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

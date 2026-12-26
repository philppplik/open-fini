// Markdown written by models becomes real Office content; marks that are meant stay (engine/office/ai-text.js).
import test from "node:test";
import assert from "node:assert/strict";
import { aiDocument, aiRuns, aiLines, aiCell, adopt, unescapeBreaks, dropFences, looksLikeMarkdown, texToHtml, normalizeAi, hasBlocks, hasInline } from "../../app/src/engine/office/ai-text.js";
import * as M from "../../app/src/engine/office/model.js";

const text = (runs) => runs.map((r) => (M.isText(r) ? r.text : r.type === "break" ? "\n" : `<${r.type}>`)).join("");
const shape = (s) => aiDocument(s).blocks.map((b) => (b.type === "paragraph" ? `${b.style}${b.list ? `/${b.list.kind}${b.list.level}` : ""}: ${text(b.runs)}` : b.type));
const marked = (runs, key) => runs.filter((r) => r[key]).map((r) => r.text);

test("a typical answer: headings, bold, lists, quote, table, rule", () => {
  const s = "# Marketingplan 2027\n\n## 1. **Zielgruppe**\n\nWir sprechen **junge Familien** und *Studierende* an.\n\n- Instagram\n- TikTok\n  - Reels\n    - kurz\n\n1. Planen\n2. Umsetzen\n\n> Weniger ist mehr.\n\n| Kanal | Budget |\n|---|---:|\n| Social | **5.000 €** |\n\n---\n\nEnde";
  const d = aiDocument(s);
  assert.deepEqual(shape(s), ["Heading1: Marketingplan 2027", "Heading2: 1. Zielgruppe", "Normal: Wir sprechen junge Familien und Studierende an.", "List/bullet0: Instagram", "List/bullet0: TikTok", "List/bullet1: Reels", "List/bullet2: kurz", "List/number0: Planen", "List/number0: Umsetzen", "Quote: Weniger ist mehr.", "table", "rule", "Normal: Ende"]);
  assert.deepEqual(marked(d.blocks[2].runs, "b"), ["junge Familien"]);
  assert.deepEqual(marked(d.blocks[2].runs, "i"), ["Studierende"]);
  const cell = d.blocks[10].rows[1].cells[1].blocks[0];
  assert.equal(text(cell.runs), "5.000 €");
  assert.equal(cell.runs[0].b, true);
});

test("escaped line breaks, a fence around everything and leftover fences", () => {
  assert.deepEqual(shape("## Titel\\n\\nErster Absatz.\\n- eins\\n- zwei"), ["Heading2: Titel", "Normal: Erster Absatz.", "List/bullet0: eins", "List/bullet0: zwei"]);
  assert.deepEqual(shape("```markdown\n## Title\n\nText\n```"), ["Heading2: Title", "Normal: Text"]);
  assert.deepEqual(shape("```\n## Title\n\n**Text**\n```"), ["Heading2: Title", "Normal: Text"]);
  assert.deepEqual(shape("```markdown\n## Title\n\nText"), ["Heading2: Title", "Normal: Text"]);
  assert.deepEqual(shape("## Title\n\nText\n```"), ["Heading2: Title", "Normal: Text"]);
  assert.equal(dropFences("```js\nlet a = 1;\n```"), "```js\nlet a = 1;\n```");
  assert.equal(dropFences("```\nlet a = 1;\n```"), "```\nlet a = 1;\n```");
  assert.deepEqual(shape("```markdown\n# A\n\n```js\nx\n```\n\nEnd\n```"), ["Heading1: A", "Code: x", "Normal: End"]);
});

test("line breaks that are meant as text stay", () => {
  for (const s of ["C:\\new\\table", "\\\\server\\neu", 'The characters "\\n" end a line.', "use \\n for a new line", "\\nu and \\neq", "`a\\nb`"]) assert.equal(unescapeBreaks(s), s);
  assert.equal(unescapeBreaks("Hallo\\nwelt"), "Hallo\nwelt");
  assert.equal(unescapeBreaks("A\\r\\nB"), "A\nB");
});

test("marks that are meant stay", () => {
  for (const s of ["C# and F#", "5 * 3 * 2 = 30", "5*3*2 = 30", "snake_case_name and __init__.py", "List<String> x < y", "$5 and $10", "- 5 °C", "# 3", "> 10 %", "1. Platz", "2 + 2", "~5 bis ~10", "a | b", "[1]", "Fußnote *", "AT&T &c", "**"]) assert.equal(text(aiRuns(s)), s, s);
  assert.deepEqual(shape("24. Dezember 2026\n\nSehr geehrte Frau Muster,"), ["Normal: 24. Dezember 2026", "Normal: Sehr geehrte Frau Muster,"]);
  assert.deepEqual(shape("1. Januar 2027"), ["Normal: 1. Januar 2027"]);
  assert.deepEqual(shape("Use List<String> in C#."), ["Normal: Use List<String> in C#."]);
  assert.deepEqual(shape("---\nname: x\n---\n\nText").at(-1), "Normal: Text");
});

test("slips of models: ##Title, bullets as signs, bold that ends in a sign", () => {
  assert.deepEqual(shape("##Titel\nText"), ["Heading2: Titel", "Normal: Text"]);
  assert.deepEqual(shape("• eins\n• zwei"), ["List/bullet0: eins", "List/bullet0: zwei"]);
  const r = aiRuns("**Hinweis:**Bitte lesen. **Note: **now");
  assert.equal(text(r), "Hinweis: Bitte lesen. Note: now");
  assert.deepEqual(marked(r, "b"), ["Hinweis:", "Note:"]);
});

test("single line ends: kept in an address, joined in wrapped text", () => {
  assert.deepEqual(shape("Max Muster\nMusterweg 1\n12345 Ort"), ["Normal: Max Muster\nMusterweg 1\n12345 Ort"]);
  const w = "This paragraph was wrapped by the model at about seventy characters\nper line, as is usual in mail, so that the ends of lines mean nothing\nat all.";
  assert.deepEqual(shape(w), [`Normal: ${w.replace(/\n/g, " ")}`]);
});

test("links, code, footnotes and formulas", () => {
  const r = aiRuns("See [the docs](https://example.com) and `npm i`, x<sub>1</sub>");
  assert.equal(r.find((x) => x.link)?.link, "https://example.com");
  assert.equal(r.find((x) => x.font)?.text, "npm i");
  assert.equal(r.find((x) => x.va === "sub")?.text, "1");
  const d = aiDocument("Claim[^1].\n\n[^1]: Source");
  assert.equal(text(d.blocks[0].runs), "Claim<footnote>.");
  assert.equal(Object.keys(d.footnotes).length, 1);
  for (const s of ["Es gilt \\(a^2 + b^2 = c^2\\).", "Es gilt $a^2 + b^2 = c^2$."]) {
    const m = aiRuns(s);
    assert.equal(text(m), "Es gilt a2 + b2 = c2.");
    assert.deepEqual(m.filter((x) => x.va === "super").map((x) => x.text), ["2", "2", "2"]);
  }
  assert.deepEqual(shape("\\[ x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a} \\]"), ["Normal: x = (−b ± √(b2−4ac))/2a"]);
  assert.equal(texToHtml("\\alpha \\leq \\frac{1}{2}"), "α ≤ 1/2");
});

test("adopt gives pictures, footnotes and lists free ids", () => {
  const base = aiDocument("- old\n\nA[^1]\n\n[^1]: one");
  const add = aiDocument("- new\n\nB[^1]\n\n[^1]: two");
  const r = adopt({ ...M.createDocument(), ...base }, add);
  assert.equal(Object.keys(r.model.footnotes).length, 2);
  assert.notEqual(r.blocks[0].list.id, base.blocks[0].list.id);
  const id = r.blocks[1].runs.find((x) => x.type === "footnote").id;
  assert.equal(text(r.model.footnotes[id][0].runs), "two");
});

test("slides and boards: text, formats and levels", () => {
  const r = aiLines("- **Ziel:** mehr Umsatz\n  - Online\n- Kosten", { bullets: "level" });
  assert.equal(r.text, "Ziel: mehr Umsatz\nOnline\nKosten");
  assert.deepEqual(r.levels, [0, 1, 0]);
  assert.deepEqual(r.spans, [{ start: 0, end: 5, bold: true }]);
  assert.equal(aiLines("## Idee\\n- eins\\n- zwei").text, "Idee\n• eins\n• zwei");
  assert.equal(aiLines("A\n\tB", { bullets: "level" }).text, "A\n\tB"); // nothing to translate: the caller reads tabs
  assert.equal(aiLines("| a | b |\n|---|---|\n| 1 | 2 |").text, "a · b\n1 · 2");
  assert.equal(aiLines("5 * 3 in C#").text, "5 * 3 in C#");
});

test("spreadsheet cells: marks go, formulas and numbers stay", () => {
  assert.equal(aiCell("**Summe**"), "Summe");
  assert.equal(aiCell("**1,234**"), "1,234");
  assert.equal(aiCell("Zeile 1\\nZeile 2"), "Zeile 1\nZeile 2");
  for (const v of ["=A1*B1*C1", '="**x**"', "- 5", "# 3", 12, null, "a*b*c", "2026-12-25"]) assert.equal(aiCell(v), v);
});

test("looksLikeMarkdown is careful with code and plain text", () => {
  for (const s of ["# Title\n\nText", "**Bold** text", "- a\n- b\n- c", "| a | b |\n|---|---|\n| 1 | 2 |", "[x](https://a.b)"]) assert.ok(looksLikeMarkdown(s), s);
  for (const s of ["Just text.", "C# is fine", "# comment\nimport os\nprint(1)", "5 * 3 * 2", "- one", "int main() {\n  return 0;\n}", "a_b_c"]) assert.ok(!looksLikeMarkdown(s), s);
});

test("long or crafted texts take linear time", () => {
  const started = performance.now();
  for (const piece of ["\n", "\t", " ", "[a", "**", "```\n", "1.\n", "| ", "<", "\\("]) {
    const text = `Title${piece.repeat(150_000)}\u0001`;
    normalizeAi(text);
    looksLikeMarkdown(text);
    hasBlocks(text);
    hasInline(text);
  }
  assert.ok(performance.now() - started < 20_000, `${Math.round(performance.now() - started)} ms`);
});

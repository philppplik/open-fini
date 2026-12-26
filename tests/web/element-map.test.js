// Which element is it after an edit? engine/web/element-map.js, with exact changes from the editor and without.
import test from "node:test";
import assert from "node:assert/strict";
import { findMadeSource, formatText, mapElement, parseHtml, startTagRange } from "../../app/src/engine/web/index.js";

/** The part of a CodeMirror ChangeDesc that mapElement uses, for one replaced range. */
const change = ({ from, to, insert }) => ({
  mapPos: (pos, assoc) => (pos < from || (pos === from && assoc < 0) ? pos : pos > to || (pos === to && (assoc > 0 || from === to)) ? pos + insert.length - (to - from) : assoc < 0 ? from : from + insert.length),
});
const edit = (src, c) => src.slice(0, c.from) + c.insert + src.slice(c.to);
const PAGE = `<!doctype html><html><body><header><p>Same</p></header><main>${"<section><p>Same</p></section>".repeat(6)}</main><footer><p>Same</p></footer></body></html>`;

test("random edits: every element that was not touched is found again, among identical ones too", () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const pieces = ["", "<section><p>Same</p></section>", "<p>Same</p>", "text", "<footer><b>x</b></footer>", "<!-- <p> -->"];
  for (let round = 0; round < 400; round++) {
    const before = parseHtml(PAGE);
    // whole elements are inserted, replaced or removed
    const el = before.elements[2 + rnd(before.elements.length - 2)];
    const c = { from: el.start, to: rnd(2) ? el.end : el.start, insert: pieces[rnd(pieces.length)] };
    const after = parseHtml(edit(PAGE, c));
    for (const e of before.elements) {
      if (e.start >= c.from && e.end <= c.to) continue; // removed
      const id = mapElement(before, after, e.id, change(c));
      const start = e.start < c.from ? e.start : e.start + c.insert.length - (c.to - c.from);
      assert.notEqual(id, null, `round ${round}: <${e.tag}> at ${e.start} is lost`);
      assert.equal(after.elements[id].tag, e.tag);
      assert.equal(after.elements[id].start, start, `round ${round}: <${e.tag}> at ${e.start}`);
    }
  }
});

test("formatting a page keeps every element, in both directions", () => {
  const before = parseHtml(PAGE);
  const after = parseHtml(formatText("html", PAGE, { indentSize: 2, lineWidth: 80 }).text);
  assert.notEqual(before.source, after.source);
  for (const e of before.elements) {
    assert.equal(mapElement(before, after, e.id), e.id);
    assert.equal(mapElement(after, before, e.id), e.id);
  }
});

test("without the exact change the texts decide; what is gone is null and never a neighbor", () => {
  const before = parseHtml('<ul><li id="a">1</li><li id="b">2</li><li id="c">3</li></ul><footer></footer>');
  const after = parseHtml('<ul><li id="a">1</li><li id="c">3</li></ul><footer></footer>');
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => mapElement(before, after, i)), [0, 1, null, 2, 3]);
  assert.equal(mapElement(before, after, 99), null);
  assert.equal(mapElement(null, after, 0), null);
});

test("startTagRange: a line of its own is told apart from a line that several elements share", () => {
  const src = '<main>\n  <p class="x">One</p>\n  <a>1</a><a>2</a>\n  <div><b>x</b></div>\n</main>';
  const P = parseHtml(src);
  const of = (tag, n = 0) => startTagRange(src, P.elements.filter((e) => e.tag === tag)[n]);
  assert.equal(src.slice(of("p").from, of("p").to), '<p class="x">');
  assert.deepEqual([of("main").own, of("p").own, of("a").own, of("a", 1).own, of("div").own], [true, true, false, false, false]);
});

test("findMadeSource: the one place that writes the element, or none", () => {
  const files = [
    { path: "a.js", text: 'el.innerHTML = `<aside class="card  big"><b>Hi</b></aside>`; x = "<i>one</i>";' },
    { path: "b.js", text: '"<li class=\\"row\\">"; "<li class=\\"row\\">"' },
    { path: "index.html", text: '<aside class="card big">', skip: () => true },
  ];
  const find = (...hints) => findMadeSource(files, hints);
  assert.deepEqual(find({ tag: "aside", cls: "card big" }), { file: "a.js", from: 16, to: 41 });
  assert.equal(find({ tag: "li", cls: "row" }), null, "written twice: either could be wrong");
  assert.equal(find({ tag: "aside", cls: "other" }), null);
  assert.equal(find({ tag: "u", cls: "", text: "x" }, { tag: "aside", cls: "card big" })?.file, "a.js", "a parent that is written somewhere");
  assert.equal(find({ tag: "i", text: "one" })?.file, "a.js");
  assert.equal(find({ tag: "a(b" }, null, 5), null, "nonsense from the page");
});

import test from "node:test";
import assert from "node:assert/strict";
import { brokenWord, findFaults, sayFault } from "../../app/src/engine/place/facts.js";
import { setTextMeasurer } from "../../app/src/core/fonts.js";
import { approxMeasurer } from "../../app/src/engine/layout/measurers.js";
import { endCard } from "../../app/src/ui/vibe/run-end.js";
import { scriptedChat } from "./scripted.js";

setTextMeasurer(approxMeasurer);
void endCard;
const space = { w: 1000, h: 1000 };
let z = 0;
const shape = (id, x, y, w, h, more = {}) => ({ id, name: id, type: "rect", z: z++, box: { x, y, w, h }, seen: true, solid: true, ...more });
const words = (id, x, y, w, size = 20, more = {}) => ({ id, name: id, type: "text", text: id, size, z: z++, box: { x, y, w, h: size * 1.2 }, rows: [{ x, y, w, h: size }], ...more });
const kinds = (items, o = {}) => findFaults({ space, items, ...o }).map((f) => f.kind);

test("a word cut in two is found, a normal line break, a hyphen and Chinese are not", () => {
  assert.equal(brokenWord("LINDENFEST", ["LINDENFES", "T"]), "LINDENFES|T");
  assert.equal(brokenWord("Our big day and more", ["Our big", "day and", "more"]), "");
  assert.equal(brokenWord("well-known place", ["well-", "known place"]), "");
  assert.equal(brokenWord("extraordinary", ["extra-", "ordinary"]), "", "hyphenated by the layout");
  assert.equal(brokenWord("設計的力量", ["設計", "的力量"]), "");
  assert.equal(brokenWord("one\ntwo", ["one", "two"]), "");
  assert.equal(brokenWord("inside in side", ["inside", "in", "side"]), "", "the same letters elsewhere");
});

test("what a person would call a mistake", () => {
  const card = shape("card", 100, 100, 200, 200);
  assert.deepEqual(kinds([card, words("fits", 110, 110, 150)]), []);
  assert.deepEqual(kinds([card, words("wide", 110, 110, 220)]), ["leaves"]);
  assert.deepEqual(kinds([shape("button", 100, 100, 80, 30, { text: "Order now", size: 20, rows: [{ x: 90, y: 105, w: 100, h: 20 }] })]), ["spill"]);
  assert.deepEqual(kinds([words("a", 100, 100, 200), words("b", 150, 108, 200)]), ["words"]);
  assert.deepEqual(kinds([words("off", 900, 100, 200)]), ["outside"]);
  assert.deepEqual(kinds([words("under", 100, 100, 100), shape("cover", 90, 90, 200, 60)]), ["covered"]);
  assert.deepEqual(kinds([shape("one", 0, 0, 50, 50), shape("two", 0, 0, 50, 50)]), ["stacked"]);
  assert.deepEqual(kinds([words("LINDENFEST", 100, 100, 100, 20, { broken: "LINDENFES|T" })]), ["broken"]);
});

test("design on purpose is left alone", () => {
  assert.deepEqual(kinds([shape("photo", 0, 0, 1000, 1000, { type: "image" }), words("title", 100, 100, 300)]), [], "words on a photo");
  assert.deepEqual(kinds([shape("photo", 100, 100, 400, 400), shape("badge", 460, 80, 80, 80)]), [], "a badge on a corner");
  assert.deepEqual(kinds([shape("sun", 500, 50, 200, 200, { type: "ellipse" }), words("headline", 60, 100, 600, 90)]), [], "a headline across a circle");
  assert.deepEqual(kinds([shape("bleed", -50, -50, 1100, 300)]), [], "a picture that runs off the page");
  assert.deepEqual(kinds([words("price", 100, 100, 60, 40), words("per month", 100, 141, 80, 14)]), [], "tight lines");
  assert.deepEqual(kinds([words("first", 100, 100, 200, 20, { from: 0, to: 3 }), words("second", 100, 100, 200, 20, { from: 3, to: 6 })]), [], "one after the other in a film");
  assert.deepEqual(kinds([words("tilted", 950, 100, 200, 20, { turned: true })]), []);
  assert.deepEqual(kinds([shape("glass", 100, 100, 50, 50, { solid: false }), shape("glass 2", 100, 100, 50, 50, { solid: false })]), []);
});

test("arrows: across a foreign box, not across the background or their own ends", () => {
  const [a, b, c] = [shape("A", 100, 100, 100, 50), shape("B", 100, 200, 100, 50), shape("C", 100, 300, 100, 50)];
  const arrow = { id: "ar", type: "arrow", text: "no", size: 16, z: 99, box: { x: 150, y: 150, w: 0, h: 150 }, link: ["A", "C"], points: [[150, 150], [150, 300]], rows: [{ x: 140, y: 215, w: 20, h: 16 }] };
  const withWords = { ...b, text: "Refuse", size: 20, rows: [{ x: 120, y: 215, w: 60, h: 20 }] };
  assert.deepEqual(kinds([a, withWords, c, arrow]).sort(), ["label", "through"]);
  assert.deepEqual(kinds([shape("lane", 0, 0, 400, 500), a, c, arrow]), []);
});

test("sentences without numbers the reader cannot use", () => {
  assert.equal(sayFault({ kind: "leaves", a: "2 TB of storage", b: "", px: 31.6 }), "“2 TB of storage” sticks 32 px out of its card.");
  assert.equal(sayFault({ kind: "broken", word: "LINDENFEST", px: 0 }), "The word “LINDENFEST” is broken in the middle.");
});

const text = (input) => ({ name: "add_text", input });
const LONG = text({ text: "A headline that is much too long for this page ".repeat(5).trim(), x: 40, y: 40, fontSize: 60, name: "Headline" });
const results = (c) => c.session.chat.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result").map((b) => (typeof b.content === "string" ? b.content : JSON.stringify(b.content)));

test("a call answers with the faults it made, once", async () => {
  const c = scriptedChat((n) => [{ calls: [LONG] }, { calls: [text({ text: "Fine", x: 40, y: 300, fontSize: 20 })] }, { text: "It is there." }, { text: "The headline is too long on purpose." }][n - 1]);
  await c.session.send("Add a headline");
  const [first, second] = results(c);
  assert.match(first, /layoutFaults.*leaves the page by \d+ px/s);
  assert.doesNotMatch(second, /layoutFaults/);
});

test("before done: one round of repair, then the person reads what is left", async () => {
  const c = scriptedChat((n) => (n === 1 ? { calls: [LONG] } : { text: "Done, the headline is there." }));
  await c.session.send("Add a headline");
  assert.equal(c.provider.requests.length, 3, "one round, no loop");
  assert.match(c.provider.requests[2].messages.at(-1).content, /measured the layout.*leaves the page/s);
  const s = c.session.runStatus;
  assert.equal(s.left.length, 1);
  assert.match(s.left[0], /leaves the page by/);
  assert.deepEqual(c.session.chat.run.left, s.left);
});

test("a repaired layout ends without a word, and old faults are not the assistant's", async () => {
  let id = "";
  const c = scriptedChat((n, r) => {
    if (n === 1) return { calls: [LONG] };
    if (n === 3) {
      id = /\[(n_\w+)\]/.exec(r.messages.at(-1).content)[1];
      return { calls: [{ name: "set_style", input: { ids: [id], fontSize: 5 } }] };
    }
    return { text: "The headline is there." };
  });
  await c.session.send("Add a headline");
  assert.deepEqual(c.session.runStatus.left, []);
  c.app.doc.walkAll((x) => x.id === id && (c.app.doc.stories[x.storyId].defaults.char.fontSize = 60) && c.app.doc.touch(x));
  c.app.doc.history.clear();
  const d = scriptedChat((n) => (n === 1 ? { calls: [text({ text: "Small", x: 40, y: 400, fontSize: 20 })] } : { text: "Added." }), { app: c.app });
  await d.session.send("Add a line");
  assert.equal(d.provider.requests.length, 2);
  assert.deepEqual(d.session.runStatus.left, []);
});

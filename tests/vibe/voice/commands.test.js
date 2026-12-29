// The spoken commands as text, 100 per language plus 60 unseen ones, and what must never run a command.
import test from "node:test";
import assert from "node:assert/strict";
import { interpret, normalize } from "../../../app/src/vibe/voice-commands.js";
import { context, short, GERMAN } from "./context.js";

for (const lang of ["en", "de"]) {
  for (const [file, count] of [["commands", 100], ["unseen", 60]]) {
    test(`${file} (${lang}): fewer than 5 wrong runs in 100, at least 95 right`, async () => {
      const list = (await import(`./${file}.${lang}.js`)).default;
      assert.equal(list.length, count);
      const wrong = [];
      const missed = [];
      for (const [said, want, where] of list) {
        const r = interpret(said, context(lang, where));
        const got = short(r);
        if (got !== want.replace(":selection", ":button")) (r.type === "run" ? wrong : missed).push(`${said}: ${got} instead of ${want}`);
      }
      assert.ok((wrong.length / count) * 100 < 5, wrong.join("\n"));
      assert.ok(((wrong.length + missed.length) / count) * 100 <= 5, [...wrong, ...missed].join("\n"));
    });
  }

  test(`ordinary sentences run nothing with an open microphone (${lang})`, () => {
    // every longer sentence of the interface, as if somebody read them out next to the microphone
    const source = lang === "de" ? Object.values(GERMAN) : Object.keys(GERMAN);
    const sentences = source.flatMap((s) => s.split(/(?<=[.!?])\s+/)).filter((s) => /[.!?]$/.test(s) && s.split(" ").length >= 5 && !/[{}]/.test(s));
    assert.ok(sentences.length > 1000);
    const ctx = context(lang, "vector", { always: true });
    const hits = sentences.filter((s) => !["assistant", "nothing"].includes(interpret(s, ctx).type));
    assert.ok(hits.length <= sentences.length / 200, hits.join("\n"));
  });
}

test("a command takes far less than 300 ms", () => {
  const ctx = context("de", "vector");
  interpret("öffne das World Studio", ctx);
  const at = performance.now();
  for (let i = 0; i < 20; i++) interpret("mach die Überschrift größer und zeig das Raster", ctx);
  assert.ok((performance.now() - at) / 20 < 100);
});

test("two things that fit are a question, not a guess", () => {
  const r = interpret("make the photo bigger", context("en", "vector", { objects: [{ id: "a", name: "Beach", type: "image", x: 0, y: 0, w: 9, h: 9 }, { id: "b", name: "Forest", type: "image", x: 50, y: 0, w: 9, h: 9 }], selection: [] }));
  assert.equal(r.type, "choose");
  assert.deepEqual(r.options.map((o) => o.label), ["Beach", "Forest"]);
});

test("a single word from a radio is no command, a pressed button makes it one", () => {
  assert.equal(interpret("export", context("en", "vector", { always: false })).type, "run");
  assert.equal(interpret("sun", context("en", "world", { always: true })).type, "assistant");
});

test("the assistant gets the sentence as it was said", () => {
  assert.deepEqual(interpret("Frag den Assistenten, mach das Foto schöner bitte", context("de")), { type: "assistant", text: "mach das Foto schöner", request: true });
  assert.equal(interpret("Schreib einen Slogan für die Bäckerei Müller!", context("de")).text, "Schreib einen Slogan für die Bäckerei Müller!");
});

test("the examples of the interface work, in both languages", () => {
  for (const [lang, list] of [["en", ["open World Studio", "make the headline bigger", "undo that", "next page", "save", "stop dictation", "ask the assistant", "cancel"]], ["de", ["öffne World Studio", "mach die Überschrift größer", "mach das rückgängig", "nächste Seite", "speichern", "Diktat beenden", "frag den Assistenten", "abbrechen"]]])
    for (const s of list) assert.equal(interpret(s, context(lang, "layout")).type, "run", s);
});

test("normalize folds umlauts, case and punctuation", () => assert.equal(normalize("Öffne, bitte: das „Größte“!"), "oeffne bitte das groesste"));

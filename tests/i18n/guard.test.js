// CI guard: no text that a person reads may be left out of the translation (same check as `npm run i18n:lint`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lint } from "../../scripts/i18n-lint.mjs";
import { SRC } from "../../scripts/i18n-extract.mjs";
import { findTexts, handling, isName, mergePlurals, NOT_INTERFACE } from "../../scripts/lib/ui-texts.mjs";

test("every text of the interface is marked for translation (docs/i18n.md ▸ The guard)", () => {
  assert.deepEqual(lint().map((x) => `${x.path}:${x.line} ${x.sink} ${JSON.stringify(x.value)}`), []);
});

const at = (path, text) => lint([{ path: `${SRC}/${path}`, text }], new Set(["Known text"])).map((x) => x.value);

test("the guard finds new texts in the usual places", () => {
  assert.deepEqual(at("ui/x.js", 'h("p", "Nothing here yet")'), ["Nothing here yet"]);
  assert.deepEqual(at("ui/x.js", 'h("button", { "aria-label": "Close this" }, icon)'), ["Close this"]);
  assert.deepEqual(at("ui/x.js", "app.toast(`Saved ${file.name}.`)"), ["Saved {name}."]);
  assert.deepEqual(at("ui/x.js", 'el.textContent = busy ? "Loading…" : "Done"'), ["Loading…", "Done"]);
  assert.deepEqual(at("ui/x.js", 'openDialog({ title: "Brand new dialog" })'), ["Brand new dialog"]);
  assert.deepEqual(at("commands/x.js", 'throw new Error("The file is empty.")'), [], "shown through tm(): the extraction collects it");
});

test("the guard leaves marked texts, code, names and exceptions alone", () => {
  assert.deepEqual(at("ui/x.js", 'h("p", t("Nothing here yet"))'), []);
  assert.deepEqual(at("ui/x.js", 'openDialog({ title: "Known text" })'), [], "the dialog translates its title");
  assert.deepEqual(at("ui/x.js", 'h("p", "Known text")'), ["Known text"], "h() does not translate");
  assert.deepEqual(at("ui/x.js", 'h("code", "npm run build"); h("span", "WebP"); h("div.of-row"); if (mode === "Two words") run();'), []);
  assert.deepEqual(at("ui/x.js", 'h("p", /* i18n-ignore: a sample */ "Quick brown fox")'), []);
  assert.deepEqual(at("vibe/tools/x.js", 'const T = { description: "Adds a page to the document." }'), [], "read by the model");
});

test("exceptions say why", () => {
  for (const [re, why] of NOT_INTERFACE) assert.ok(re instanceof RegExp && why.length > 10, String(re));
  assert.ok(isName("WebP") && !isName("Save"));
  assert.equal(handling("engine/x.js", { sink: "label:" }), "show");
  assert.equal(handling("ui/x.js", { sink: "label:" }), "mark");
});

test("a count with its word becomes one plural message", () => {
  const [x] = findTexts('app.toast(`Moved ${sel.length} layer${sel.length === 1 ? "" : "s"}.`)');
  assert.equal(x.value, "Moved {n, plural, one {# layer} other {# layers}}.");
  assert.equal(mergePlurals({ value: "plain", params: [] }).value, "plain");
});

test("the guard finds a bare text in a condition and names that go untranslated into a message", () => {
  assert.deepEqual(at("ui/x.js", 'const el = list.length ? items() : h("div.of-empty", "Your chats appear here.")'), ["Your chats appear here."]);
  assert.deepEqual(at("ui/x.js", 't("Dictating into “{field}”", { field: studio.label })'), ["studio.label"]);
  assert.deepEqual(at("ui/x.js", 't("Open {kind}", { kind: KINDS[id] })'), ["KINDS[id]"]);
  assert.deepEqual(at("ui/x.js", 't("Open {kind}", { kind: "Document" })'), ["Document"]);
  assert.deepEqual(at("ui/x.js", 't("Open {kind}", { kind: t(studio.label), name: file.name, tool: "WebP" })'), []);
});

test("the guard finds a t() that is something else at that place", () => {
  const head = 'import { t, t as tr } from "../i18n/index.js";\n';
  assert.deepEqual(at("ui/x.js", `${head}function f(job) { say(tr("Known text")); const tr = job.trace; }`), ["tr()"]);
  assert.deepEqual(at("ui/x.js", `${head}const f = (t) => t("Known text");`), ["t()"]);
  assert.deepEqual(at("ui/x.js", `${head}function f(x) { { const t = x; use(t); } return t("Known text") + x.map((tr) => tr.id); }`), []);
  assert.deepEqual(at("ui/x.js", 'import { N_ } from "../i18n/index.js";\nfunction f() { const t = (id) => id; t("row"); }'), [], "a file that does not import t may use the name");
});

test("a backslash and braces in a template stay what they are in the message", () => {
  const [found] = findTexts("app.toast(`C:\\\\Users {x} ${name}`)");
  assert.equal(found.value, "C:\\\\Users \\{x\\} {name}");
});

test("the guard finds a text that a helper takes by position", () => {
  assert.deepEqual(at("ui/x.js", 'const num = (label, get) => field({ label, get }); num("Header cols", 3);'), ["Header cols"]);
  assert.deepEqual(at("ui/x.js", 'function num(key, title = "") {} num("rows", "Header cols"); num("rows", t("Known text"));'), ["Header cols"]);
  assert.deepEqual(at("ui/x.js", 'const f = (value, run) => run(value); f("Two words");'), [], "a parameter that is not a text");
  const inEngine = (text) => findTexts(text).filter((x) => handling("engine/pixel/x.js", x) === "show").map((x) => x.value);
  assert.deepEqual(inEngine('import { rangeControl as range, selectControl } from "./effect.js"; range("reds", "Reds", 0, 1); selectControl("m", "Method", [["rel", "Relative"]], "rel");'), ["Reds", "Method", "Relative"]);
  assert.deepEqual(inEngine('const SEL_LABELS = ["Reds", "Yellows"];'), ["Reds", "Yellows"]);
  assert.deepEqual(inEngine('const fail = (code, message) => {}; fail("type", "must be an object of this kind");'), [], "a report for the model");
});

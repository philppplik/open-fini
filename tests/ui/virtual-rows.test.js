// Which rows of a long list are drawn (ui/code/virtual-rows.js), and what the Code Studio panels ask for in a folder on disk.
import test from "node:test";
import assert from "node:assert/strict";
import { visibleRows } from "../../app/src/ui/code/virtual-rows.js";
import { createModel } from "../../app/src/ui/code/model.js";
import { WebProject } from "../../app/src/core/web.js";

test("short lists are drawn whole, long ones around what can be seen", () => {
  assert.deepEqual(visibleRows(120, 24, 0, 100), [0, 120]);
  for (const top of [0, 1, 500, 23000, 1e6]) {
    const [a, b] = visibleRows(1000, 24, top, 480);
    const y = Math.min(top, 1000 * 24 - 480);
    assert.ok(a * 24 <= y && b * 24 >= y + 480, `the view at ${top} is covered by ${a} to ${b}`);
    assert.ok(a >= 0 && b <= 1000 && b - a <= 60, `${b - a} rows`);
  }
  assert.ok(visibleRows(1000, 24, 0, 0)[1] > 20, "a panel that has no height yet gets some rows");
});

test("paths are sorted once and stay right after every change of the tree", () => {
  const web = WebProject.fromFiles({ "b.js": "", "a10.js": "", "a9.js": "", "css/x.css": "" });
  assert.deepEqual(web.paths, ["css/x.css", "a9.js", "a10.js", "b.js"]);
  web.paths.length = 0; // a copy: whoever asks may change it
  web.create("a1.js", "");
  web.rename("b.js", "0.js");
  web.remove("a10.js");
  assert.deepEqual(web.paths, ["css/x.css", "0.js", "a1.js", "a9.js"]);
  assert.deepEqual(web.tree().map((n) => n.path), ["css", "0.js", "a1.js", "a9.js"]);
});

test("a stylesheet of a folder on disk that is not read yet is left out instead of failing", () => {
  const web = WebProject.fromFiles({ "index.html": "<p>", "a.css": ".a{}", "b.css": ".b{}" });
  const b = web.files.get("b.css");
  delete b.text;
  const model = createModel(web);
  assert.deepEqual(model.cssFiles(), ["a.css"]);
  assert.deepEqual(model.classNames(), ["a"]);
  b.text = "@font-face{font-family:\"Mine\"} .b{}";
  web.rev++;
  web.emit("load", { paths: ["b.css"] });
  assert.deepEqual(model.classNames(), ["a", "b"]);
  assert.deepEqual(model.fontFaces(), ["Mine"]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import * as CM from "../../app/vendor/codemirror/codemirror.js";
import { syncHighlight, setSyncRanges } from "../../app/src/ui/code/sync.js";

/** An editor without a window: setSyncRanges and edits go through the same transactions as in the app. */
const editor = (doc) => ({
  state: CM.EditorState.create({ doc, extensions: [syncHighlight] }),
  dispatch(spec) { this.state = this.state.update(spec).state; },
});

test("a range behind the end of the text does not break later edits", () => {
  for (const [sel, hover] of [[{ from: 1723, to: 1800 }, null], [null, { from: 1723, to: 1800 }], [{ from: 2, to: 1723 }, null]]) {
    const ed = editor("<main>\n  <p>Text</p>\n</main>\n");
    setSyncRanges(ed, sel, hover);
    ed.dispatch({ changes: { from: 0, to: 6, insert: "<section>" } });
    ed.dispatch({ changes: { from: 0, to: 3 } });
    assert.ok(ed.state.doc.toString().startsWith("ction>"));
  }
});

test("the marked lines still follow an edit in front of them", () => {
  const ed = editor("one\ntwo\nthree\n");
  setSyncRanges(ed, { from: 4, to: 7 }, null);
  ed.dispatch({ changes: { from: 0, insert: "zero\n" } });
  const at = [];
  ed.state.field(syncHighlight).deco.between(0, ed.state.doc.length, (from) => void at.push(ed.state.doc.lineAt(from).text));
  assert.deepEqual(at, ["two"]);
});

test("a start tag behind or across the end of the text does not break later edits either", () => {
  for (const tag of [{ from: 1723, to: 1740 }, { from: 9, to: 1723 }]) {
    const ed = editor("<main>\n  <p>Text</p>\n</main>\n");
    setSyncRanges(ed, { from: 9, to: 20, tag }, null);
    ed.dispatch({ changes: { from: 0, to: 6, insert: "<section>" } });
    ed.dispatch({ changes: { from: 0, to: 3 } });
    assert.ok(ed.state.doc.toString().startsWith("ction>"));
  }
});

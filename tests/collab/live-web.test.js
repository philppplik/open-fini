// Live edits of a website that arrive from a room (ui/collab/live.js ▸ TextBinding).
import test from "node:test";
import assert from "node:assert/strict";
import { Doc } from "../../app/src/core/doc.js";
import { ensureWeb } from "../../app/src/core/web.js";
import { internetBlocked } from "../../app/src/core/security.js";
import { TextCRDT } from "../../app/src/collab/text-crdt.js";
import { TextBinding } from "../../app/src/ui/collab/live-text.js";

const FAR = "f".repeat(22);

test("the first change from the room takes the internet from the preview, before it is written, and only once", () => {
  const doc = new Doc({ name: "Site" });
  ensureWeb(doc, { "index.html": "<p>hi</p>" });
  const { web } = doc;
  const mgr = { app: { emit() {}, toast() {} }, session: null, changed() {}, enqueue() {}, name: () => "Far", knowsFiles: () => false };
  const b = new TextBinding(mgr, doc, { owner: "a", site: "m".repeat(22) });
  let during = null;
  web.on("text", () => (during = internetBlocked(doc)));
  web.on("tree", () => (during = internetBlocked(doc)));
  web.setText("index.html", "<p>mine</p>");
  b.flush(); // without the right to edit, the person's own edit is taken back: nothing came from the room
  assert.equal(web.text("index.html"), "<p>hi</p>");
  assert.equal(internetBlocked(doc), false);
  const far = new TextCRDT(FAR);
  const type = (text) => b.receive(FAR, { kind: "text", path: "new.js", ops: [far.insert(far.length, text)] });
  type("one");
  assert.equal(web.text("new.js"), "one");
  assert.deepEqual([during, internetBlocked(doc)], [true, true]);
  web.internetOk = true; // the person allowed it
  type("two");
  assert.equal(web.text("new.js"), "onetwo");
  assert.equal(internetBlocked(doc), false);
  clearTimeout(b.timer);
});

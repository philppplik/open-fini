// Copy and paste between two designs: the pasted layers bring the components, variables, styles and images they use.
import test from "node:test";
import assert from "node:assert/strict";
import { buildTemplate } from "../../app/src/proto/templates/index.js";
import { emptyDocument } from "../../app/src/engine/proto/schema.js";
import { apply } from "../../app/src/engine/proto/ops.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { clipOf, payloadFromHtml } from "../../app/src/proto/paste.js";
import * as E from "../../app/src/proto/tools/edit.js";

const copy = (model, ids) => payloadFromHtml(clipOf(model, ids).html); // what another window reads

test("a screen pastes into another design with its components, variables and styles", async () => {
  const src = await buildTemplate("mobile", { title: "Source" });
  const target = emptyDocument({ title: "Target" });
  const page = Object.keys(target.pages)[0];
  for (const screen of Object.values(src.nodes).filter((n) => n.parent == null)) {
    const res = E.pasteNodes(target, copy(src, [screen.id]), { page });
    const out = apply(target, res.op);
    assert.deepEqual(validate(out.model).errors, [], screen.name);
    assert.equal(out.model.nodes[res.ids[0]].name, screen.name);
    assert.deepEqual(apply(out.model, out.inverse).model, target, "one undo step removes everything again");
  }
});

test("pasting twice adds the components once, and nothing extra within one design", async () => {
  const src = await buildTemplate("mobile", { title: "Source" });
  const target = emptyDocument({ title: "Target" });
  const page = Object.keys(target.pages)[0];
  const inst = Object.values(src.nodes).find((n) => n.type === "instance");
  const clip = copy(src, [inst.id]);
  const one = apply(target, E.pasteNodes(target, clip, { page }).op).model;
  assert.ok(one.nodes[inst.of], "the main component came along");
  const second = E.pasteNodes(one, clip, { page });
  assert.equal(second.op.op, "node.insert");
  assert.equal(Object.keys(apply(one, second.op).model.nodes).length, Object.keys(one.nodes).length + 1);
  assert.equal(E.pasteNodes(src, clip, { page: inst.page }).op.op, "node.insert");
});

test("a pasted component keeps the connection between its properties and its own layers", async () => {
  const src = await buildTemplate("mobile", { title: "Source" });
  const comp = Object.values(src.nodes).find((n) => n.bind && Object.keys(n.bind).length && src.nodes[Object.keys(n.bind)[0].split(".")[0]]);
  const root = src.nodes[comp.parent]?.type === "componentSet" ? comp.parent : comp.id;
  const res = E.pasteNodes(src, E.copyNodes(src, [root]), { page: comp.page });
  const added = new Set(res.op.nodes.map((n) => n.id));
  for (const n of res.op.nodes) for (const k of Object.keys(n.bind || {})) assert.ok(added.has(k.split(".")[0]), k);
});

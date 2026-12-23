import { test } from "node:test";
import assert from "node:assert/strict";
import { applyCommentOp, newThread, normalizeThreads } from "../../app/src/collab/comments.js";

const me = "a".repeat(22);
const msg = (id, text) => ({ id, author: me, nick: "Ana", color: "#112233", text, ts: 2 });

test("a thread with a deleted message survives saving and opening the document", () => {
  const threads = [newThread({ id: "t1", anchor: { kind: "doc" }, author: { id: me, nick: "Ana", color: "#112233" }, text: "First", ts: 1 })];
  assert.ok(applyCommentOp(threads, { op: "reply", threadId: "t1", msg: msg("m1", "Typo") }, { sender: me }));
  assert.ok(applyCommentOp(threads, { op: "delete", threadId: "t1", msgId: "m1" }, { sender: me }));
  const [th] = normalizeThreads(JSON.parse(JSON.stringify(threads)));
  assert.equal(th?.messages.length, 2);
  assert.equal(th.messages[1].deleted, true);
});

test("messages without text that were not deleted are still refused", () => {
  const th = newThread({ id: "t1", anchor: { kind: "doc" }, author: { id: me, nick: "Ana", color: "#112233" }, text: "First", ts: 1 });
  th.messages.push(msg("m1", "  "));
  assert.equal(normalizeThreads([th]).length, 0);
});

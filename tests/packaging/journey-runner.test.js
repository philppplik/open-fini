import { test } from "node:test";
import assert from "node:assert/strict";
import { runJourney, within } from "../../scripts/lib/journey.mjs";

test("an answer in time passes through, no answer is a stall that the runner may repeat", async () => {
  assert.equal(await within(Promise.resolve(3), 1000, "x"), 3);
  await assert.rejects(within(new Promise(() => {}), 20, "closing a page"), (err) => err.stalled && /closing a page: no answer/.test(err.message));
});

test("a page that cannot be opened fails its journey and not the whole run", async () => {
  const r = await runJourney({ send: () => Promise.reject(new Error("gone")) }, { name: "x" }, { base: "" });
  assert.equal(r.name, "x");
  assert.equal(r.error.message, "gone");
});

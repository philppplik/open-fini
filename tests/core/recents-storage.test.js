import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The store needs a browser (journey welcome-file). Here: nothing changes the list outside the queue.
test("every change of the recent files waits for the one before it", () => {
  const src = readFileSync(new URL("../../app/src/core/storage.js", import.meta.url), "utf8");
  for (const m of src.matchAll(/kvSet\("recents"/g)) {
    const from = src.lastIndexOf("\nexport ", m.index);
    assert.match(src.slice(from, src.indexOf("\n", from + 1)), /= inTurn\(/);
  }
});

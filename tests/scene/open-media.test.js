import test from "node:test";
import assert from "node:assert/strict";
import { commonRate } from "../../app/src/ui/open-media.js";

test("measured frame rates become the common ones", () => {
  assert.deepEqual([29.98, 23.98, 59.9, 25.0001, 0, NaN, 15, 27.2, 500].map(commonRate), [29.97, 23.976, 59.94, 25, 30, 30, 15, 27, 120]);
});

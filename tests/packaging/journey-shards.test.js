import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadJourneys, shard } from "../../scripts/journeys.mjs";

test("the parts in CI run every journey exactly once", async () => {
  const ci = readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const parts = JSON.parse(/part: (\[[\d, ]+\])/.exec(ci)[1]);
  assert.deepEqual(parts, parts.map((_, i) => i + 1), "counted from 1 without a gap");
  const all = (await loadJourneys()).map((j) => j.name);
  const run = parts.flatMap((p) => shard(all, p, parts.length));
  assert.deepEqual(run.toSorted(), all.toSorted());
});

test("a part that does not exist is refused", () => {
  for (const [part, parts] of [[0, 3], [4, 3], [NaN, 3], [1, undefined]]) assert.throws(() => shard([], part, parts), /--shard/);
});

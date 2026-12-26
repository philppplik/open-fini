import test from "node:test";
import assert from "node:assert/strict";
import { channelOf } from "../../app/src/core/updates.js";

test("the channel of a version is read from the version itself", () => {
  const cases = { "1.4.0": "stable", "1.4.0-beta.2": "beta", "2.0.0-alpha": "alpha", "1.4.0-rc.1": "rc", "1.4.0-nightly.3": "preview", "1.4.0+build-7": "stable", "": "development" };
  for (const [v, want] of Object.entries(cases)) assert.equal(channelOf(v), want, v);
  assert.equal(channelOf(undefined), "development");
});

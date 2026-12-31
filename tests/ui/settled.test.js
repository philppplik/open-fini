import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { settled, unfinished } from "../../app/src/ui/settled.js";

/** A page as lists of elements per selector. */
const page = (o) => ({ querySelectorAll: (q) => o[q] || [] });
const yes = () => true;

test("a person never looks at bare components, missing icons or gray cards", () => {
  assert.equal(unfinished(page({}), yes), null);
  assert.equal(unfinished(page({ ":not(:defined)": [{}] }), yes), "component");
  assert.equal(unfinished(page({ ":not(:defined)": [{}] }), () => false), null, "what is not on the screen does not matter");
  assert.equal(unfinished(page({ "sl-icon": [{ shadowRoot: { querySelector: () => null } }] }), yes), "icon");
  assert.equal(unfinished(page({ ".of-wl .is-loading": [{}] }), yes), "templates");
  assert.equal(unfinished(page({ ".of-wl img": [{ complete: false }] }), yes), "picture");
});

test("the start waits for it, but not forever", async () => {
  let n = 3;
  assert.equal(await settled(2000, () => n-- > 0), true);
  assert.equal(await settled(60, () => "icon"), false);
});

test("the start screen goes away after the welcome window is there", () => {
  const boot = readFileSync(new URL("../../app/src/boot.js", import.meta.url), "utf8");
  assert.match(boot, /await Promise\.race\(\[slow, welcomeAtStart\(/);
  assert.match(boot, /await app\.run\("file\.welcome"/);
});

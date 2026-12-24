import test from "node:test";
import assert from "node:assert/strict";
import { compareLocale, extensionFolders } from "../../scripts/ext-strings.mjs";
import { validateMessage, placeholders } from "../../app/src/i18n/format.js";

for (const folder of extensionFolders()) {
  test(`${folder}: every text has a German translation with the same placeholders`, () => {
    const { missing, unused, have } = compareLocale(folder, "de");
    assert.deepEqual(missing, [], "missing (node scripts/ext-strings.mjs <folder> prints them)");
    assert.deepEqual(unused, [], "unused");
    for (const [en, de] of Object.entries(have)) {
      if (/\$\{/.test(en)) continue; // a snippet placeholder, not one of ours
      assert.equal(validateMessage(de), null, de);
      assert.deepEqual(placeholders(de), placeholders(en), en);
    }
  });
}

// What a pixel effect calls its controls is data of a pure engine, built by helpers: `range("reds", "Reds", …)`. The panel
// translates it, so every such text has to be in the catalog. This test reads the finished effects, not the source.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as pixel from "../../app/src/engine/pixel/index.js";
import * as helpers from "../../app/src/engine/pixel/effect.js";
import { LAYER_FX } from "../../app/src/core/effects.js";
import { ELEMENT_CATEGORIES, FRAMEWORK_ELEMENT_CATEGORIES } from "../../app/src/engine/web/index.js";
import { isName, SHARED_HELPERS } from "../../scripts/lib/ui-texts.mjs";
import { extract } from "../../scripts/i18n-extract.mjs";

const de = JSON.parse(readFileSync(new URL("../../app/src/i18n/locales/de.json", import.meta.url), "utf8"));
/** The panel shows "HSL Red" as a swatch "Red" and "Red Output" as a tab "Red" (ui/adjust/fields.js). */
const shown = (s) => s.replace(/^HSL /, "").replace(/ Output$/, "");

test("every label, group, hint and option of the pixel effects has a German text", () => {
  const missing = new Set();
  const need = (s) => s && /\p{L}{2}/u.test(s) && !isName(s) && !(shown(s) in de) && missing.add(s);
  const effects = [...Object.values(pixel.ADJUSTMENTS), ...Object.values(pixel.FILTERS), pixel.DEVELOP, pixel.TONEMAP, ...Object.values(LAYER_FX)];
  assert.ok(effects.length > 40);
  for (const e of effects) {
    need(e.label);
    for (const c of e.controls) [c.label, c.group, c.hint, ...(c.options || []).map((o) => o.label)].forEach(need);
  }
  assert.deepEqual([...missing], []);
});

test("the names of the website elements are in the catalog", () => {
  const { catalog } = extract();
  const known = (s) => s in catalog || s.replace(/\d+/, "{value}") in catalog;
  const all = [...ELEMENT_CATEGORIES, ...FRAMEWORK_ELEMENT_CATEGORIES].flatMap((c) => [c.label, ...c.items.flatMap((i) => [i.label, i.description])]);
  assert.deepEqual(all.filter((s) => s && !known(s) && !isName(s)), []);
});

test("the guard knows every helper that other files take from engine/pixel/effect.js", () => {
  const known = SHARED_HELPERS["engine/pixel/effect.js"];
  assert.deepEqual(Object.keys(helpers).filter((n) => /Control$|^define/.test(n)).sort(), Object.keys(known).sort());
});

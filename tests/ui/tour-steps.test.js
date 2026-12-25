import test from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { TOURS, validateTours } from "../../app/src/ui/tour-steps.js";
import { WHATS_NEW, whatsNewFor } from "../../app/src/ui/whats-new.js";
import { TOOL_HELP, PANEL_HELP, STUDIO_HELP } from "../../app/src/ui/help-content.js";

/** Every studio in the source, also those behind Labs: a new one needs a tour and a sentence for What's This?. */
const STUDIO_IDS = [...new Set(globSync("*.js", { cwd: new URL("../../app/src/studios/", import.meta.url) }).flatMap((f) => [...readFileSync(new URL(`../../app/src/studios/${f}`, import.meta.url), "utf8").matchAll(/^ {2,4}id: "([a-z]+)",$/gm)].map((m) => m[1])))];

test("tour definitions are well formed", () => {
  assert.deepEqual(validateTours(TOURS), []);
  for (const k of ["welcome", ...STUDIO_IDS]) assert.ok(TOURS[k], k);
});

test("tour selectors are plain CSS selectors", () => {
  for (const t of Object.values(TOURS)) for (const s of t.steps) assert.match(s.target, /^[.#\[a-z][\w\-.#\[\]="':>() ]*$/i, s.id);
});

test("every class a tour points at still exists in the interface", () => {
  const root = new URL("../../app/src/", import.meta.url);
  const code = globSync("**/*.js", { cwd: root }).filter((f) => !/tour-steps|help-content|locales|[\\/]vibe[\\/]tools/.test(f)).map((f) => readFileSync(new URL(f.replaceAll("\\", "/"), root), "utf8")).join("\n");
  const known = new Set(code.match(/\bof-[\w-]+/g));
  for (const [key, tour] of Object.entries(TOURS)) for (const s of tour.steps) for (const [, c] of s.target.matchAll(/\.(of-[\w-]+)/g)) assert.ok(known.has(c), `${key}/${s.id}: nothing has the class ${c} any more`);
});

test("validateTours catches mistakes", () => {
  const bad = { x: { title: "T", steps: [{ id: "a", target: "", placement: "nowhere", title: "", body: "" }, { id: "a", target: ".x", placement: "top", title: "t", body: "b", when: "later" }] } };
  assert.ok(validateTours(bad).length >= 5);
});

test("what's new entries have content; help text exists for the studios", () => {
  assert.ok(whatsNewFor(WHATS_NEW[0].version));
  for (const e of WHATS_NEW) for (const i of e.items) assert.ok(i.title && i.text && i.icon);
  for (const id of STUDIO_IDS) assert.ok(STUDIO_HELP[id], id);
  assert.ok(Object.keys(TOOL_HELP).length >= 35 && Object.keys(PANEL_HELP).length >= 12);
  for (const v of [...Object.values(TOOL_HELP), ...Object.values(PANEL_HELP)]) assert.ok(v.length > 20 && v.length < 140);
});

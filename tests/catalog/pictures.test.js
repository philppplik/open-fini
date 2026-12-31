import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { allTemplates } from "../../app/src/catalog/index.js";
import { pictureOf } from "../../app/src/catalog/pictures.js";
import { PICTURES } from "../../app/src/catalog/pictures.gen.js";

const dir = fileURLToPath(new URL("../../app/assets/templates/", import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith(".webp"));

test("every template has a real picture (node scripts/template-pictures.mjs makes the missing ones)", async () => {
  const all = await allTemplates();
  // a website that loads a library from the web can only be drawn with --online; until then it says "Needs the internet"
  assert.deepEqual(all.filter((e) => !e.online && !pictureOf(e.id)).map((e) => e.id), []);
});

test("the list of pictures is the folder, and every picture belongs to a template", async () => {
  assert.deepEqual([...PICTURES].sort(), files.map((f) => f.slice(0, -5)).sort());
  const ids = new Set((await allTemplates()).map((e) => e.id));
  assert.deepEqual(PICTURES.filter((p) => !ids.has(p.replace(/\.de$/, ""))), []);
});

test("pictures are small: 40 KB each, 3 MB together", () => {
  const sizes = files.map((f) => [f, statSync(dir + f).size]);
  assert.deepEqual(sizes.filter(([, n]) => n > 40 * 1024 || n < 300), []);
  assert.ok(sizes.reduce((a, [, n]) => a + n, 0) < 3 * 1024 * 1024);
});

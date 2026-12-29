// Every icon the source names has a file: a missing one shows as an empty space in menus and on buttons.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../../app/", import.meta.url));
const names = (dir) => new Set(readdirSync(join(app, dir)).map((f) => f.replace(/\.svg$/, "")));
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".js") ? [join(dir, e.name)] : []));

test("named icons exist", () => {
  const vendored = names("vendor/shoelace/assets/icons");
  const own = names("assets/icons");
  const missing = [];
  for (const file of files(join(app, "src"))) {
    for (const m of readFileSync(file, "utf8").matchAll(/\bicon\s*[:=]\s*["']([a-z0-9][a-z0-9-:]*)["']|"sl-icon",\s*\{\s*name:\s*["']([a-z0-9-]+)["']/g)) {
      const name = m[1] || m[2];
      if (!vendored.has(name) && !own.has(name.replace(/^of:/, ""))) missing.push(`${name} (${file.slice(app.length)})`);
    }
  }
  assert.deepEqual(missing, []);
});

test("every heading level of the Code Studio has its icon", () => {
  for (let n = 1; n <= 6; n++) assert.ok(existsSync(join(app, `vendor/shoelace/assets/icons/type-h${n}.svg`)), `h${n}`);
});

// Guards README.md, the first page developers see: every link inside the repository leads somewhere, also its anchor,
// every picture has a description, and the pictures stay small and out of the app.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const md = readFileSync(join(root, "README.md"), "utf8");
const text = md.replace(/^```[\s\S]*?^```/gm, "");

/** The anchor GitHub makes of a heading. */
const slug = (heading) => heading.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
const anchors = (file) => new Set([...readFileSync(file, "utf8").matchAll(/^#{1,6} (.+)$/gm)].map((m) => slug(m[1])));

test("README: links inside the repository resolve", () => {
  const links = [...text.matchAll(/\]\(([^)\s]+)\)/g), ...text.matchAll(/src="([^"]+)"/g)].map((m) => m[1]).filter((l) => !/^https?:/.test(l));
  assert.ok(links.length > 20);
  for (const link of links) {
    const [path, anchor] = link.split("#");
    const file = path ? join(root, path) : join(root, "README.md");
    assert.ok(existsSync(file), `${link} does not exist`);
    if (anchor) assert.ok(anchors(file).has(anchor), `${link}: no such heading`);
  }
});

test("README: pictures have a description, are used and stay small", () => {
  for (const [tag] of text.matchAll(/<img [^>]*docs\/media[^>]*>/g)) assert.match(tag, /alt="[^"]{30,}"/, tag);
  let all = 0;
  for (const name of readdirSync(join(root, "docs/media"))) {
    assert.ok(md.includes(`docs/media/${name}`), `${name} is not used`);
    const { size } = statSync(join(root, "docs/media", name));
    assert.ok(size <= 3 * 1024 * 1024, `${name} is larger than 3 MB`);
    all += size;
  }
  assert.ok(all <= 15 * 1024 * 1024, "the pictures together are larger than 15 MB");
});

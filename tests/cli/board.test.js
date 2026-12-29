// `ofini board explain`: a script or a ready explanation written into a whiteboard file.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../../cli/ofini.mjs", import.meta.url));

test("ofini board explain: ready, from a script, and refused", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "ofini-board-"));
  const ofini = (...args) => new Promise((done) => execFile(process.execPath, [CLI, ...args], { cwd }, (err, out, bad) => done({ code: err?.code ?? 0, out: out + bad })));
  try {
    assert.equal((await ofini("new", "board", "a.ofini")).code, 0);
    let r = await ofini("board", "explain", "a.ofini", "--sample", "fractions", "--lang", "de", "--in-place");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /in \d+ steps/);
    await writeFile(join(cwd, "s.json"), JSON.stringify({ title: "Sum", steps: [{ math: "2+2=4" }] }));
    r = await ofini("board", "explain", "a.ofini", "--script", "s.json", "--in-place");
    assert.equal(r.code, 0, r.out);
    await writeFile(join(cwd, "s.json"), JSON.stringify({ title: "Sum", steps: [{ math: "2+2=5" }] }));
    r = await ofini("board", "explain", "a.ofini", "--script", "s.json", "--in-place");
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /Step 1: .* is not true/);
    await ofini("new", "sheet", "t.ofini");
    r = await ofini("board", "explain", "t.ofini", "--sample", "water", "--in-place");
    assert.notEqual(r.code, 0);
    assert.match(r.out, /works on whiteboards/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

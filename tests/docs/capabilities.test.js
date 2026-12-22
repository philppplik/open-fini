// docs/capabilities.md is generated from the command, tool, skill, MCP and CLI registries (scripts/capabilities.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { collect, render, OUT, OWNERS } from "../../scripts/capabilities.mjs";

const inv = await collect(); // throws when a new command prefix or tool group has no owner

test("the capability matrix is up to date", () => {
  const cur = existsSync(OUT) ? readFileSync(OUT, "utf8").replace(/\r\n/g, "\n") : "";
  assert.ok(cur === render(inv), "docs/capabilities.md is out of date. Run: npm run capabilities");
});

test("the inventory finds every surface and gives each item one known owner", () => {
  const owners = new Set(OWNERS.map((o) => o.id));
  for (const kind of ["commands", "tools", "skills", "mcp", "cli"]) {
    assert.ok(inv[kind].length > 10, `only ${inv[kind].length} ${kind} found`);
    assert.equal(new Set(inv[kind].map((x) => x.id)).size, inv[kind].length, `${kind}: ids are unique`);
    for (const x of inv[kind]) assert.ok(owners.has(x.owner), `${kind} ${x.id}: owner ${x.owner}`);
  }
  // modules that register their commands only when their studio opens are included
  for (const id of ["sheet", "slides", "board", "scene", "proto"]) assert.ok(inv.commands.some((c) => c.owner === id), `${id} commands`);
});

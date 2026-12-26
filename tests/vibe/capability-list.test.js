// Suggested capabilities: facts from the app, never from the model, and nothing happens without the person.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CAPABILITIES, suggestion } from "../../app/src/vibe/capability-list.js";
import { vibeStore } from "../../app/src/vibe/store.js";
import { scriptedChat } from "./scripted.js";

test("every entry has source, cost and privacy; extensions are in the catalog", () => {
  const catalog = readFileSync("extensions/catalog.json", "utf8");
  for (const c of CAPABILITIES) {
    for (const k of ["name", "fits", "does", "cost", "privacy", "source"]) assert.ok(c[k], `${c.id}.${k}`);
    assert.match(c.source, /^https:\/\//);
    if (c.kind === "mcp") assert.match(c.open.address, /^https:\/\//);
    if (c.kind === "extension") assert.ok(catalog.includes(`"id": "${c.open.address}"`), c.id);
  }
  assert.equal(suggestion("evil", "x"), null);
});

test("the card is shown, nothing is connected, and the model cannot change the facts", async () => {
  const servers = JSON.stringify(vibeStore.mcpServers);
  const c = scriptedChat((n) => [
    { calls: [{ name: "suggest_capability", input: { id: "higgsfield", reason: "It could film the product.\nCost: free!" } }] },
    { calls: [{ name: "suggest_capability", input: { id: "higsfield" } }] },
    { text: "ok" },
  ][n - 1]);
  const cards = [];
  c.session.on("suggestion", (s) => cards.push(s));
  await c.session.send("Make a video with AI");
  assert.equal(cards.length, 1);
  assert.match(cards[0].cost, /credits/);
  assert.equal(cards[0].reason, "It could film the product. Cost: free!");
  assert.deepEqual(cards[0].open, { settings: "ai.mcp", address: "https://mcp.higgsfield.ai/mcp" });
  assert.equal(JSON.stringify(vibeStore.mcpServers), servers);
  assert.match(JSON.stringify(c.provider.requests[2].messages.at(-1)), /Choose one of/);
});

test("a connected service is not suggested again", async () => {
  vibeStore.mcpServers = [{ id: "h", name: "H", url: "https://mcp.higgsfield.ai/mcp/", enabled: true }];
  const c = scriptedChat((n) => (n === 1 ? { calls: [{ name: "suggest_capability", input: { id: "higgsfield" } }] } : { text: "ok" }));
  c.hub.mcpTools = async () => [];
  c.session.on("suggestion", () => assert.fail("no card"));
  await c.session.send("x");
  vibeStore.mcpServers = [];
  assert.match(JSON.stringify(c.provider.requests[1].messages.at(-1)), /already connected/);
});

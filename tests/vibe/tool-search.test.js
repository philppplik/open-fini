// The tool search with what people really ask, in German and English (issue #314). `node tests/vibe/tool-search.test.js --list`
// prints every miss with what came instead.
import test from "node:test";
import assert from "node:assert/strict";
import { searchTools } from "../../app/src/vibe/tool-search.js";
import { STUDIO_TOOLSETS } from "../../app/src/vibe/tool-sets.js";
import { createOpenFiniTools, TOOL_GROUPS } from "../../app/src/vibe/tools/index.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServer } from "../../app/src/engine/mcp/server.js";
import { createDocumentHost } from "../../cli/lib/mcp-file.mjs";
import { createFileHost } from "../../cli/lib/mcp.mjs";
import { writeOfini } from "../../cli/lib/project.mjs";
import { Doc } from "../../app/src/core/doc.js";
import { fakeApp } from "./helpers.js";
import { PAIRS, SENTENCES, HELD_OUT } from "./tool-questions.js";

const app = fakeApp();
const tools = createOpenFiniTools(app, {});
const names = new Set(tools.map((t) => t.name));

const dir = mkdtempSync(join(tmpdir(), "ofini-search-"));
writeFileSync(join(dir, "a.ofini"), writeOfini(new Doc({ name: "a", width: 100, height: 100, studio: "vector" })));
const server = createMcpServer({ host: await createDocumentHost({ path: join(dir, "a.ofini"), write: true, protoHost: createFileHost }) });
test.after(() => rmSync(dir, { recursive: true, force: true }));
const session = server.session();
const rpc = (method, params) => server.handle({ jsonrpc: "2.0", id: 1, method, params }, session);
await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "t", version: "1" } });
const agentSearch = async (studio, query) => JSON.parse((await rpc("tools/call", { name: "find_tools", arguments: { studio, query, limit: 5 } })).result.content[0].text).tools;

/** As an agent searches over MCP: inside one studio. */
const scoped = async (studio, q) => (await agentSearch(studio, q)).map((x) => x.name);
/** As the assistant searches: all tools, those of the open studio first. */
const open = (studio, q) => searchTools(tools, q, { groups: TOOL_GROUPS, limit: 5, prefer: new Set(STUDIO_TOOLSETS[studio]) }).map((h) => h.tool.name);

async function measure(list, find) {
  const out = { de: 0, en: 0, deFirst: 0, enFirst: 0, of: list.length, misses: [] };
  for (const [studio, de, en, want] of list) {
    for (const [lang, q] of [["de", de], ["en", en]]) {
      const got = await find(studio, q);
      const rank = got.findIndex((n) => [].concat(want).includes(n));
      if (rank >= 0) out[lang]++;
      else out.misses.push(`${lang} ${studio}: ${q} -> ${[].concat(want).join("|")}, got ${got.join(", ") || "nothing"}`);
      if (rank === 0) out[`${lang}First`]++;
    }
  }
  return out;
}
const report = (label, r) => `${label}: German ${r.de}/${r.of} in the first five (${r.deFirst} first), English ${r.en}/${r.of} (${r.enFirst} first)`;

test("every question names tools that exist", () => {
  for (const [studio, , , want] of [...PAIRS, ...SENTENCES, ...HELD_OUT]) {
    assert.ok(STUDIO_TOOLSETS[studio], studio);
    for (const n of [].concat(want)) assert.ok(names.has(n), n);
  }
});

const LISTS = [["two words, one studio", PAIRS, scoped, 22, 22], ["whole sentences", SENTENCES, open, 40, 39], ["whole sentences, held out", HELD_OUT, open, 19, 21]];
for (const [label, list, find, de, en] of LISTS) {
  test(`tool search: ${label}`, async (t) => {
    const r = await measure(list, find);
    t.diagnostic(report(label, r));
    if (process.argv.includes("--list")) console.log(`${report(label, r)}\n  ${r.misses.join("\n  ")}`);
    assert.ok(r.de >= de && r.en >= en, `${report(label, r)}\n${r.misses.join("\n")}`);
  });
}

test("a search inside a studio stays there, whatever the language", async () => {
  for (const [studio, de, en] of PAIRS) {
    for (const q of [de, en]) for (const x of await agentSearch(studio, q)) assert.ok([studio, "all"].includes(x.studio), `${studio}: ${x.name}`);
  }
});

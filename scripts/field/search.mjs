// Measures the tool search alone, without a model: does find_tools list a needed tool among the first 1, 5 or 10 for
// plain requests in English and German and for the few words an agent would type? Asks the real MCP server, so any later
// search is measured the same way.
//   node scripts/field/search.mjs [--held | --list file.json] [--out result.json] [--misses]
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { serveFile } from "./surface-file.mjs";
import { wilson } from "./stats.mjs";
import { sourceVersion } from "./version.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
export const FORMS = ["en", "de", "words"];

export async function measureSearch({ held = false, list = null } = {}) {
  const { requests } = JSON.parse(readFileSync(list || here(held ? "requests-held.json" : "requests.json"), "utf8"));
  const dir = mkdtempSync(join(tmpdir(), "ofini-field-"));
  const file = join(dir, "empty.ofini");
  execFileSync(process.execPath, [here("../../cli/ofini.mjs"), "new", "vector", file]);
  const server = serveFile(file);
  try {
    await server.rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "field", version: "1" } });
    const find = async (query, studio) => {
      const { result, error } = await server.rpc("tools/call", { name: "find_tools", arguments: { query, limit: 10, ...(studio && { studio }) } });
      if (error || result.isError) throw new Error(error?.message || result.content[0].text);
      return (result.structuredContent?.tools || JSON.parse(result.content[0].text).tools || []).map((t) => t.name);
    };
    const known = new Set();
    const rows = [];
    for (const r of requests) {
      const missing = [];
      for (const name of r.any) {
        if (known.has(name)) continue;
        const { result } = await server.rpc("tools/call", { name: "describe_tools", arguments: { names: [name] } });
        if (result?.isError || !JSON.stringify(result.structuredContent ?? result.content).includes(name)) missing.push(name);
        else known.add(name);
      }
      if (missing.length === r.any.length) throw new Error(`No tool with the names ${missing.join(", ")}: correct the list.`);
      for (const form of FORMS)
        for (const scope of ["all", "studio"]) {
          const listed = await find(r[form], scope === "studio" ? r.studio : null);
          rows.push({ studio: r.studio, form, scope, query: r[form], any: r.any, rank: listed.findIndex((n) => r.any.includes(n)) + 1 || null, first: listed.slice(0, 3) });
        }
    }
    return { kind: "tool-search", date: new Date().toISOString(), ...sourceVersion(), list: list ? "fresh" : held ? "held" : "open", rows };
  } finally {
    await server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

export function searchTable({ rows }) {
  const out = [];
  for (const form of FORMS)
    for (const scope of ["all", "studio"]) {
      const l = rows.filter((r) => r.form === form && r.scope === scope);
      const hit = (k) => l.filter((r) => r.rank && r.rank <= k).length;
      const [low, high] = wilson(hit(5), l.length);
      out.push({ form, scope, n: l.length, first: hit(1), top5: hit(5), top10: hit(10), range5: `${Math.round(low * 100)}–${Math.round(high * 100)} %` });
    }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const args = process.argv.slice(2);
  const list = args.includes("--list") ? args[args.indexOf("--list") + 1] : null; // a list that is kept outside the repository until it is used
  const result = await measureSearch({ held: args.includes("--held"), list });
  console.table(searchTable(result));
  if (args.includes("--misses")) for (const r of result.rows.filter((x) => !x.rank || x.rank > 5)) console.log(`${r.form}/${r.scope}  “${r.query}” needs ${r.any.join(" or ")}, got ${r.first.join(", ") || "nothing"}`);
  const out = args[args.indexOf("--out") + 1];
  if (args.includes("--out")) writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
}

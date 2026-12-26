// Surface "file": every document of a run is served by its own `ofini mcp --file … --write` (docs/cli.md ▸ MCP server).
// No app and no browser; tools that measure or paint are missing, the same way they are for any agent without the app.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../../cli/ofini.mjs", import.meta.url));

/** One MCP connection to one file: rpc(method, params) → the whole answer. */
export function serveFile(file, { studios = [] } = {}) {
  // an environment without keys: only what Node needs to start
  const env = Object.fromEntries(["PATH", "Path", "SystemRoot", "TEMP", "TMP", "HOME", "USERPROFILE", "LANG"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
  const child = spawn(process.execPath, [CLI, "mcp", "--file", file, "--write", ...(studios.length ? ["--studio", studios.join(",")] : [])], { env });
  const waiting = new Map();
  let text = "";
  let notes = "";
  let id = 0;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d) => {
    text += d;
    for (let i; (i = text.indexOf("\n")) >= 0; text = text.slice(i + 1)) {
      const m = JSON.parse(text.slice(0, i));
      waiting.get(m.id)?.ok(m);
      waiting.delete(m.id);
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d) => (notes = (notes + d).slice(-2000)));
  child.on("exit", () => {
    for (const w of waiting.values()) w.no(new Error(`ofini mcp ended: ${notes.trim()}`));
    waiting.clear();
  });
  child.stdin.on("error", () => {}); // the exit handler has the reason
  return {
    rpc: (method, params) =>
      new Promise((ok, no) => {
        if (child.exitCode != null) return no(new Error(`ofini mcp ended: ${notes.trim()}`));
        waiting.set(++id, { ok, no });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      }),
    close: () => new Promise((ok) => (child.exitCode != null ? ok() : (child.once("exit", ok), child.stdin.end(), setTimeout(() => child.kill(), 2000).unref()))),
  };
}

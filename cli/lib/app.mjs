// `ofini app`: works in the documents that are open in the running desktop app (docs/mcp-server.md ▸ From a script). A
// small MCP client with a connection of its own (OFINI_MCP_TOKEN), so the person's permissions hold for a script as for
// any other agent.
import { readFileSync } from "node:fs";
import { REFUSED, endpointPath, readEndpoint, withToken } from "./mcp.mjs";
import { UsageError } from "./args.mjs";
import { CliError, EXIT } from "./project.mjs";
import { needArgs, writeOutput } from "./io.mjs";

const PATIENCE_MS = 5 * 60 * 1000; // how long a command waits for the person's answer in the app

/** Opens a session with the app: { call(tool, args) → { value, blocks }, close() }. */
export async function connectApp(ctx, flags, { fetchImpl = globalThis.fetch, version = "0.0.0", patience = PATIENCE_MS } = {}) {
  const env = ctx.io.env || process.env;
  const found = readEndpoint(flags.endpoint || endpointPath(env));
  if (!found) throw new CliError("The OpenFini app does not share its documents right now. Turn on Settings ▸ Artificial intelligence ▸ MCP server in the desktop app.", EXIT.UNSUPPORTED);
  const ep = withToken(found, env);
  let session = null;
  let id = 0;
  const headers = () => ({ authorization: `Bearer ${ep.token}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...(session ? { "mcp-session-id": session } : {}) });
  async function rpc(method, params) {
    let r;
    try {
      r = await fetchImpl(ep.url, { method: "POST", headers: headers(), body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    } catch {
      throw new CliError("The OpenFini app does not answer. Is it running?", EXIT.UNSUPPORTED);
    }
    if (r.status === 401) throw new CliError(REFUSED, EXIT.UNSUPPORTED);
    session = r.headers.get("mcp-session-id") || session;
    const text = await r.text();
    try {
      return JSON.parse(text);
    } catch {
      throw new CliError(`The OpenFini app answered with status ${r.status}.`, EXIT.UNSUPPORTED);
    }
  }
  const hello = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "ofini", version } });
  if (hello.error) throw new CliError(hello.error.message, EXIT.PROBLEMS);
  return {
    async call(tool, args) {
      const until = Date.now() + patience;
      let told = false;
      for (;;) {
        const r = await rpc("tools/call", { name: tool, arguments: args });
        const waiting = r.error ? /^Waiting for the OpenFini user/.test(r.error.message) : r.result?.structuredContent?.code === "waiting" || (r.result?.isError && /^Waiting for the OpenFini user/.test(r.result.content?.[0]?.text || ""));
        if (waiting && Date.now() < until) {
          if (!told) ctx.out.hint("Waiting for your answer in OpenFini…");
          told = true;
          await new Promise((res) => setTimeout(res, 250));
          continue;
        }
        if (r.error) throw new CliError(r.error.message, EXIT.PROBLEMS);
        const blocks = r.result.content || [];
        if (r.result.isError) throw new CliError(blocks[0]?.text || "The step failed.", EXIT.PROBLEMS);
        let value = blocks[0]?.text ?? "";
        try {
          value = JSON.parse(value);
        } catch {
          /* plain text */
        }
        return { value, blocks };
      }
    },
    close: () => fetchImpl(ep.url, { method: "DELETE", headers: headers() }).then((r) => r.text(), () => {}),
  };
}

const show = (ctx, value) => {
  if (ctx.out.json) ctx.out.data(value);
  else ctx.out.result(typeof value === "string" ? value : JSON.stringify(value, null, 2));
};

/** A command that makes one call and prints the answer. */
const one = (make) => async (flags, args, ctx) => {
  const [tool, input] = await make(flags, args, ctx);
  const app = await connectApp(ctx, flags);
  try {
    show(ctx, (await app.call(tool, input)).value);
  } finally {
    await app.close();
  }
  return 0;
};

function inputOf(text, ctx) {
  if (text === undefined) return {};
  const raw = text === "-" ? String(ctx.io.readStdin ? ctx.io.readStdin() : readFileSync(0)) : text;
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {
    /* below */
  }
  throw new UsageError(`The input must be a JSON object, for example '{"type":"rect","x":10,"y":10}'. “-” reads it from standard input, which avoids quoting.`);
}

async function cmdPicture(flags, args, ctx) {
  if (!flags.out) throw new UsageError("Name the picture file with --out.");
  const app = await connectApp(ctx, flags);
  try {
    const { blocks } = await app.call("take_picture", { ...doc(flags), ...(flags.page ? { page: whole(flags.page, "--page") } : {}), ...(flags.node ? { id: flags.node } : {}) });
    const image = blocks.find((b) => b.type === "image");
    if (!image) throw new CliError("The app sent no picture.", EXIT.PROBLEMS);
    writeOutput(ctx, flags.out, Buffer.from(image.data, "base64"), { force: !!flags.force });
    if (ctx.out.json) ctx.out.data({ file: flags.out, type: image.mimeType });
    else if (flags.out !== "-") ctx.out.result(`${flags.out} (${image.mimeType})`);
  } finally {
    await app.close();
  }
  return 0;
}

const doc = (flags) => (flags.doc ? { document: flags.doc } : {});
function whole(v, flag) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new UsageError(`${flag} takes a whole number.`);
  return n;
}

const APP = { endpoint: { type: "string", desc: "Endpoint file of the app (default: the app's data folder)" } };
const DOC = { doc: { type: "string", desc: "Document id from “ofini app list” (default: the one in front)" } };

export const APP_SUMMARY = "Work in the documents open in the running desktop app";
export const APP_COMMANDS = {
  list: { summary: "The open documents you may use, with version and permission", usage: "ofini app list", flags: { ...APP }, run: one(() => ["list_documents", {}]), examples: ["ofini app list --json"] },
  state: { summary: "Studio, selection, version, recent changes and outline of a document", usage: "ofini app state [--doc <id>]", flags: { ...APP, ...DOC }, run: one((f) => ["get_state", doc(f)]), examples: ["ofini app state"] },
  find: { summary: "Find tools by what you want to do", usage: "ofini app find <words> [--studio <studio>]", flags: { ...APP, studio: { type: "string", desc: "Only this studio" } }, run: one((f, a) => ["find_tools", { ...(a.length ? { query: a.join(" ") } : {}), ...(f.studio ? { studio: f.studio } : {}) }]), examples: ["ofini app find add a chart --studio sheet"] },
  describe: { summary: "Full description and input of tools", usage: "ofini app describe <tool...>", flags: { ...APP }, run: one((f, a) => (needArgs(a, 1, "tool name"), ["describe_tools", { names: a }])), examples: ["ofini app describe add_shape"] },
  run: {
    summary: "Run a tool on an open document; a change is one undo step",
    usage: "ofini app run <tool> [<json>|-] [--doc <id>] [--if-version <n>]",
    flags: { ...APP, ...DOC, "if-version": { type: "string", desc: "Refuse the change when the document has another version" } },
    run: one((f, a, ctx) => (needArgs(a, 1, "tool name"), ["run_tool", { tool: a[0], input: inputOf(a[1], ctx), ...doc(f), ...(f["if-version"] !== undefined ? { version: whole(f["if-version"], "--if-version") } : {}) }])),
    examples: ["ofini app run add_shape '{\"type\":\"rect\",\"x\":10,\"y\":10,\"w\":80,\"h\":40}'", "ofini app run world_light - < light.json"],
  },
  picture: { summary: "Save a picture of a document, page or layer", usage: "ofini app picture --out <file> [--doc <id>] [--page <n>] [--node <id>]", flags: { ...APP, ...DOC, out: { type: "string", short: "o", desc: "Output file (“-” for standard output)" }, force: { type: "bool", short: "f", desc: "Replace an existing file" }, page: { type: "string", desc: "Page, slide or sheet, counted from 1" }, node: { type: "string", desc: "Proto: layer or frame id" } }, run: cmdPicture, examples: ["ofini app picture -o now.png"] },
  log: { summary: "What this name did in the app lately", usage: "ofini app log", flags: { ...APP }, run: one(() => ["read_log", {}]), examples: ["ofini app log --json"] },
};

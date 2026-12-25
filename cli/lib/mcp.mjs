// `ofini mcp`: OpenFini's MCP server over stdio (docs/mcp-server.md, ADR 0045).
//
//   ofini mcp                         relays to the running desktop app (Streamable HTTP on 127.0.0.1): the address
//                                     from the endpoint file the app writes while its server runs, the token of the
//                                     connection from OFINI_MCP_TOKEN (Settings ▸ MCP server ▸ Connect an agent)
//   ofini mcp --file work.ofini       serves one file of any kind without the app (read-only)
//   ofini mcp --file work.ofini --write
//                                     … and lets the client change it: every write call is validated and written
//                                     back atomically (temporary file in the same folder, renamed over the original);
//                                     comment replies (proto_reply_comment) are saved the same way (.ofini files only)
//   --studio layout                   lists every tool of a studio instead of only the tools that find them
//
// Standard output carries only JSON-RPC messages, one per line; messages for people go to standard error. The MCP
// logic is engine/mcp/server.js; the tools are the assistant's (vibe/tools/), bound to the file by mcp-file.mjs. This
// file holds the host of Proto designs, the two transports and the command.
import { readFileSync, writeFileSync, statSync, realpathSync, renameSync, rmSync, openSync, closeSync } from "node:fs";
import { resolve, basename, dirname, join } from "node:path";
import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import { createMcpServer, parseMessage } from "../../app/src/engine/mcp/server.js";
import { STUDIO_SETS } from "../../app/src/engine/mcp/providers/suite.js";
import { validate } from "../../app/src/engine/proto/validate.js";
import { pageList } from "../../app/src/engine/proto/tree.js";
import { storeModel } from "../../app/src/engine/proto/format.js";
import { UsageError } from "./args.mjs";
import { CliError, EXIT } from "./project.mjs";
import { readProto, assertWritable, protoBytes } from "./proto-model.mjs";

/** The identifier of the desktop app (src-tauri/tauri.conf.json); its data folder holds the endpoint file. */
export const APP_ID = "io.github.philppplik.openfini";
export const ENDPOINT_FILE = "mcp-endpoint.json";

/** Where the desktop app writes its endpoint file (Tauri's app data folder), or OFINI_MCP_ENDPOINT. */
export function endpointPath(env = process.env, platform = process.platform, home = homedir()) {
  if (env.OFINI_MCP_ENDPOINT) return env.OFINI_MCP_ENDPOINT;
  if (platform === "win32") return join(env.APPDATA || join(home, "AppData", "Roaming"), APP_ID, ENDPOINT_FILE);
  if (platform === "darwin") return join(home, "Library", "Application Support", APP_ID, ENDPOINT_FILE);
  return join(env.XDG_DATA_HOME || join(home, ".local", "share"), APP_ID, ENDPOINT_FILE);
}

const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

/** After a crash the file stays, and another program may have the port by now: it must not get the token. */
function running(pid) {
  if (pid == null) return true; // written by an older version
  if (!Number.isInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0); // sends nothing, only asks
    return true;
  } catch (e) {
    return e.code === "EPERM"; // it runs for another user
  }
}

/** Reads and checks the endpoint file: the URL must be a loopback MCP endpoint (127.0.0.1, localhost or [::1]), so the
 * token never goes elsewhere. `token` is null unless the app still has the shared token of earlier versions. */
export function readEndpoint(path) {
  let data;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
  const url = String(data?.url || "");
  const token = data?.token == null ? null : String(data.token);
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}\/mcp$/.test(url) || (token !== null && !TOKEN.test(token))) return null;
  if (!running(data.pid)) return null;
  return { url, token, pid: data.pid ?? null };
}

const NO_TOKEN = "Create a connection in the app (Settings ▸ Artificial intelligence ▸ MCP server ▸ Connect an agent) and copy its setup.";
export const REFUSED = `OpenFini does not know this connection: it was forgotten or has a new token. ${NO_TOKEN}`;

/** The endpoint with the token of this program's own connection (OFINI_MCP_TOKEN). Never repeats a token in a message. */
export function withToken(endpoint, env = process.env) {
  const own = String(env.OFINI_MCP_TOKEN || "").trim();
  if (own && !TOKEN.test(own)) throw new CliError(`OFINI_MCP_TOKEN is not a token of OpenFini. ${NO_TOKEN}`, EXIT.USAGE);
  if (!own && !endpoint.token) throw new CliError(`This program has no connection to OpenFini yet: OFINI_MCP_TOKEN is not set. ${NO_TOKEN}`, EXIT.UNSUPPORTED);
  return { ...endpoint, token: own || endpoint.token };
}

// ------------------------------------------------------------------------------------------------ file host

/**
 * A document host for one design file (see engine/mcp/server.js for the interface).
 * @param {{ path: string, write?: boolean, cwd?: string }} o
 */
export async function createFileHost({ path, write = false, cwd = process.cwd() }) {
  const abs = resolve(cwd, path);
  let real;
  try {
    real = realpathSync(abs);
    if (!statSync(real).isFile()) throw new Error("not a file");
  } catch {
    throw new CliError(`${path}: no such design file.`, EXIT.IO);
  }
  const state = readProto(new Uint8Array(readFileSync(real)), basename(real));
  if (write) assertWritable(state);
  const [{ Doc }, { OfficeProject }, { protoTools }, { protoTarget }] = await Promise.all([
    import("../../app/src/core/doc.js"),
    import("../../app/src/core/office.js"),
    import("../../app/src/vibe/tools/proto.js"),
    import("../../app/src/proto/ai-runtime.js"),
  ]);
  const doc = new Doc({ name: state.model.meta?.title || basename(real), studio: "proto", width: 1440, height: 1024, pages: 1 });
  doc.office = new OfficeProject(storeModel(state.model), "proto");
  doc.history.clear();
  const app = { doc, docs: [doc], prefs: { labsProto: true }, studio: "proto", protoUI: null, on() {}, emit() {}, toast() {} };
  const id = basename(real).replace(/\.(ofini|json)$/i, "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "design";
  const tools = new Map();
  const prefix = (s) => `MCP · ${s.client.name || "client"}`;
  const model = () => doc.office.model;
  const definitions = protoTools(app);
  let saved = model();
  // comment threads live in the .ofini document (document.json ▸ comments); a bare model JSON has none
  const C = state.source === "ofini" ? await import("../../app/src/collab/comments.js") : null;
  if (C) state.doc.comments = C.normalizeThreads(state.doc.comments);
  const authorId = randomBytes(16).toString("base64url"); // this server's member id (22 characters), like a device's
  let commentsChanged = false;

  return {
    kind: "file",
    path: real,
    doc,
    documents: () => [{ id, title: model().meta?.title || basename(real), pages: pageList(model()).map((p) => ({ id: p.id, name: p.name || p.id })), writable: write && !state.load.readOnly, active: true, file: basename(real) }],
    definitions: () => definitions,
    toolset(docId, s) {
      const key = prefix(s);
      if (!tools.has(key)) tools.set(key, new Map(protoTools(app, { labelPrefix: key }).map((t) => [t.name, t])));
      return tools.get(key);
    },
    target: (docId, s) => protoTarget(app, { labelPrefix: prefix(s) }),
    access: async () => (write ? "write" : "read"),
    async comments() {
      if (!C) return null;
      return {
        threads: () => state.doc.comments,
        authorId,
        env: { protoModel: model },
        commit(op) {
          const ok = C.applyCommentOp(state.doc.comments, op, { sender: authorId });
          if (ok) commentsChanged = true;
          return ok;
        },
      };
    },
    revision: () => model(),
    async screenshot(docId, a) {
      const { renderSvg } = await import("../../app/src/engine/proto/svg.js");
      const m = model();
      const nodeId = a.id || Object.values(m.nodes).find((n) => n.parent == null)?.id;
      if (!nodeId || !m.nodes[nodeId]) throw new Error(a.id ? `There is no layer “${a.id}”.` : "The design is empty.");
      const r = renderSvg(m, nodeId, { scale: a.scale || 1 });
      return [{ type: "text", text: `SVG render of ${m.nodes[nodeId].name || nodeId} (${Math.round(r.width)} × ${Math.round(r.height)} px), approximate: the headless layout solver with base-14 text metrics. PNG screenshots need the desktop app.` }, { type: "text", text: r.svg }];
    },
    /** Writes the design back after a successful write call: validated, then atomically. */
    committed() {
      const m = model();
      if (m === saved && !commentsChanged) return;
      const errors = validate(m).errors;
      if (errors.length) throw new Error(`The change left ${errors.length} validation error(s); the file was not written.`);
      const tmp = join(dirname(real), `.${basename(real)}.${randomBytes(6).toString("hex")}.tmp`);
      let fd = null;
      try {
        fd = openSync(tmp, "wx", 0o600); // exclusive: never follows a planted file or link
        writeFileSync(fd, protoBytes(state, m, real));
        closeSync(fd);
        fd = null;
        renameSync(tmp, real);
        saved = m;
        commentsChanged = false;
      } catch (e) {
        if (fd != null) closeSync(fd);
        rmSync(tmp, { force: true });
        throw new Error(`Could not write ${basename(real)}: ${e.code || e.message}`);
      }
    },
  };
}

// ------------------------------------------------------------------------------------------------ stdio

/** Serves `server` over newline-delimited JSON-RPC on input/output (MCP stdio transport). Resolves at the end of input. */
export function serveStdio(server, { input = process.stdin, output = process.stdout, tickMs = 500 } = {}) {
  const session = server.session();
  const send = (m) => output.write(`${JSON.stringify(m)}\n`);
  session.notify = send;
  const timer = setInterval(() => server.tick(), tickMs);
  timer.unref?.();
  let chain = Promise.resolve();
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    chain = chain.then(async () => {
      const p = parseMessage(line);
      const res = p.error || (await server.handle(p.message, session));
      if (res) send(res);
    });
  });
  return new Promise((res) => rl.on("close", () => chain.then(() => (clearInterval(timer), server.close(session), res()))));
}

/** Relays stdio to the desktop app's Streamable HTTP endpoint. */
export async function relayStdio(endpoint, { input = process.stdin, output = process.stdout, fetchImpl = globalThis.fetch, log = () => {}, studios = [] } = {}) {
  const send = (m) => output.write(`${typeof m === "string" ? m : JSON.stringify(m)}\n`);
  let sessionId = null;
  let version = null;
  let streaming = null;
  let hello = null; // the initialize message, to start a new session when the old one ended
  const headers = () => ({ Authorization: `Bearer ${endpoint.token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}), ...(version ? { "MCP-Protocol-Version": version } : {}) });
  const fail = (msg, text) => msg && "id" in msg && msg.id !== null && typeof msg.method === "string" && send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: text } });

  async function forwardSse(body) {
    const dec = new TextDecoder();
    let buf = "";
    for await (const chunk of body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const ev = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = ev.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (data) send(data);
      }
    }
  }
  /** A new session after the old one ended (long pause, restart of the server). */
  async function renew() {
    sessionId = null;
    streaming = null;
    const r = await fetchImpl(endpoint.url, { method: "POST", headers: headers(), body: hello });
    await r.text();
    sessionId = r.ok ? r.headers.get("mcp-session-id") : null;
    if (!sessionId) return false;
    await fetchImpl(endpoint.url, { method: "POST", headers: headers(), body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) });
    openStream();
    return true;
  }
  function openStream() {
    if (streaming || !sessionId) return;
    streaming = fetchImpl(endpoint.url, { method: "GET", headers: { ...headers(), Accept: "text/event-stream" } }).then((r) => (r.ok && r.body ? forwardSse(r.body) : null)).catch(() => {});
  }

  let chain = Promise.resolve();
  const rl = createInterface({ input, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    chain = chain.then(async () => {
      const p = parseMessage(line);
      if (p.error) return send(p.error);
      const msg = p.message;
      try {
        const r = await fetchImpl(endpoint.url, { method: "POST", headers: headers(), body: line });
        if (msg?.method === "initialize") hello = line;
        if (msg?.method === "initialize" && r.ok) sessionId = r.headers.get("mcp-session-id") || sessionId;
        if (msg?.method === "notifications/initialized") {
          openStream();
          // --studio: the full tool lists, before the client asks for the list
          for (const studio of studios) await fetchImpl(endpoint.url, { method: "POST", headers: headers(), body: JSON.stringify({ jsonrpc: "2.0", id: `ofini-studio-${studio}`, method: "tools/call", params: { name: "list_studio_tools", arguments: { studio } } }) }).then((x) => x.text());
        }
        if (r.status === 202) return;
        if (r.status === 401) return fail(msg, REFUSED);
        if (r.status === 403) return fail(msg, "OpenFini refused the connection. Restart the client.");
        if (r.status === 404 && hello && msg?.method !== "initialize" && (await renew())) return fail(msg, "The connection to OpenFini was renewed after a break. Documents may have changed: call get_state, then repeat the call.");
        if (r.status === 404) return fail(msg, "The OpenFini session ended (the server was restarted or the person ended the connection). Restart the client.");
        const type = r.headers.get("content-type") || "";
        if (type.includes("text/event-stream") && r.body) await forwardSse(r.body);
        else {
          const text = await r.text();
          if (text) send(text);
          if (msg?.method === "initialize") {
            try {
              version = JSON.parse(text)?.result?.protocolVersion || null;
            } catch {
              /* not JSON */
            }
          }
        }

      } catch (e) {
        log(`ofini mcp: OpenFini is not reachable (${e.cause?.code || e.message}). Is the app running with its MCP server on?`);
        fail(msg, "OpenFini is not reachable. Start the desktop app and turn on Settings ▸ Artificial intelligence ▸ MCP server.");
      }
    });
  });
  await new Promise((res) => rl.on("close", res));
  await chain;
  if (sessionId) await fetchImpl(endpoint.url, { method: "DELETE", headers: headers() }).catch(() => {});
}

// ------------------------------------------------------------------------------------------------ command

export async function cmdMcp(flags, args, ctx, version) {
  if (args.length) throw new UsageError(`Unexpected argument “${args[0]}”. Use --file <file> to serve a file.`);
  const err = (s) => ctx.io.stderr.write(`${s}\n`);
  if (flags.write && !flags.file) throw new UsageError("--write needs --file <file>.");
  const studios = String(flags.studio || "").split(",").map((x) => x.trim()).filter(Boolean);
  const odd = studios.find((x) => !STUDIO_SETS.includes(x));
  if (odd) throw new UsageError(`There is no studio “${odd}”. Studios: ${STUDIO_SETS.join(", ")}.`);
  if (flags.file) {
    const { createDocumentHost } = await import("./mcp-file.mjs");
    const host = await createDocumentHost({ path: flags.file, write: !!flags.write, cwd: ctx.cwd, protoHost: createFileHost });
    if (studios.length) {
      const sets = host.suite.sets;
      host.suite.sets = (s) => [...sets(s), ...studios];
    }
    if (!flags.quiet) err(`ofini mcp: serving ${basename(host.path)} over stdio (${flags.write ? "read and write" : "read-only"}).`);
    await serveStdio(createMcpServer({ host, version }), { input: ctx.io.stdin, output: ctx.io.stdout });
    return 0;
  }
  const file = flags.endpoint || endpointPath(ctx.io.env || process.env);
  const ep = readEndpoint(file);
  if (!ep) {
    err("ofini mcp: the OpenFini desktop app's MCP server is not running.");
    err("  Turn it on in the app (Settings ▸ Artificial intelligence ▸ MCP server), or serve a file headless:");
    err("  ofini mcp --file work.ofini [--write]");
    return EXIT.UNSUPPORTED;
  }
  const own = withToken(ep, ctx.io.env || process.env);
  if (!flags.quiet) err(`ofini mcp: relaying to the OpenFini app at ${ep.url}.`);
  await relayStdio(own, { input: ctx.io.stdin, output: ctx.io.stdout, log: err, studios });
  return 0;
}

export const MCP_COMMAND = {
  summary: "MCP server for coding agents over stdio (relay to the app, or one file without it)",
  usage: "ofini mcp [--file <file> [--write]] [--studio <list>]",
  details: ["Without --file, relays to the running desktop app (its MCP server must be on). OFINI_MCP_TOKEN holds the token of the connection.", "With --file, serves one .ofini file of any kind; other office files can be read.", "Standard output carries only MCP messages; notes go to standard error. Reference: docs/mcp-server.md"],
  flags: { file: { type: "string", desc: "Serve this file instead of relaying to the app" }, write: { type: "bool", desc: "Allow the client to change the file (written back atomically after each change)" }, studio: { type: "string", desc: `List every tool of these studios: ${STUDIO_SETS.join(", ")}` }, endpoint: { type: "string", desc: "Endpoint file of the app (default: the app's data folder)" } },
  examples: ["claude mcp add openfini --env OFINI_MCP_TOKEN=<token> -- ofini mcp", "claude mcp add openfini-file -- ofini mcp --file app.ofini --write", "ofini mcp --file app.ofini < requests.jsonl"],
};

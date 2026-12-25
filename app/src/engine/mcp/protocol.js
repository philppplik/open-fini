// What the MCP server (server.js) and its providers share: protocol versions, limits, error classes and small helpers.
// Pure.

export const LATEST_PROTOCOL = "2025-11-25";
export const PROTOCOL_VERSIONS = Object.freeze([LATEST_PROTOCOL, "2025-06-18", "2025-03-26"]);
export const LIMITS = Object.freeze({ requestBytes: 4 * 1024 * 1024, createNodes: 2000, writesPerMinute: 60, approvalWaitMs: 20000, resultChars: 100000, showsPerMinute: 6, parallelCalls: 4, waitingCalls: 16 });

/** JSON-RPC error codes. */
export const ERR = Object.freeze({ PARSE: -32700, INVALID_REQUEST: -32600, METHOD: -32601, PARAMS: -32602, INTERNAL: -32603, DENIED: -32001, NOT_INITIALIZED: -32002, RESOURCE: -32002 });

export const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Text of an agent or a document for a prompt or a message: one line, without control, line separator, direction and
 * zero-width characters that could make it look like something else.
 */
export function plain(text, max = 80) {
  const s = String(text ?? "").slice(0, max * 8).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const FIRST = ["url", "to", "target", "text", "path", "name", "message"];
const FIELD_CHARS = 200;
/** The input of a call as separate fields for the person, each shortened by itself, what matters most first. */
export function fieldsOf(input) {
  const rank = (k) => (FIRST.includes(k) ? FIRST.indexOf(k) : FIRST.length);
  return Object.entries(isObj(input) ? input : {}).sort(([a], [b]) => rank(a) - rank(b)).flatMap(([name, v]) => {
    const text = typeof v === "string" ? v : JSON.stringify(v) ?? "";
    const value = plain(text.slice(0, FIELD_CHARS), FIELD_CHARS);
    const f = { name: plain(name, 40), value, ...(text.length > FIELD_CHARS ? { more: text.length - FIELD_CHARS } : {}) };
    return /^\s*https?:/i.test(text) && URL.canParse(text) ? [{ name: "host", value: new URL(text).host }, f] : [f];
  });
}

/** Where a person changes what an agent may do; the end of every refusal. */
export const SETTINGS_PATH = "Settings ▸ Artificial intelligence ▸ MCP server";

/** A protocol error: the request itself was refused. */
export class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/** A tool that failed: the client gets a result with isError, so the model can correct itself. */
export class ToolError extends Error {
  /** @param {{ code?: string, hint?: string, [k: string]: any }} [more] structured part of the result */
  constructor(message, more = null) {
    super(message);
    if (more) this.more = more;
  }
}

/** A finished CallToolResult: a provider that ran another tool returns it unchanged. */
export class Handled {
  constructor(result) {
    this.result = result;
  }
}

export const randomId = () => {
  const b = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
};

/** Maps a tool result (a value, or text and image blocks) onto an MCP CallToolResult. */
export function toContent(out) {
  if (Array.isArray(out) && out.length && out.every((c) => isObj(c) && typeof c.type === "string")) {
    return { content: out.map((c) => (c.type === "image" ? { type: "image", mimeType: c.mime || c.mimeType || "image/png", data: c.data } : c.type === "text" ? { type: "text", text: String(c.text) } : { type: "text", text: JSON.stringify(c) })) };
  }
  const value = out === undefined ? { ok: true } : out;
  return { content: [{ type: "text", text: JSON.stringify(value) }], ...(isObj(value) ? { structuredContent: value } : {}) };
}

/** `scheme://<document>/<path>` → { doc, path }, or null. */
export function splitUri(uri, scheme) {
  const m = new RegExp(`^${scheme}://([^/?#]+)/([^?#]*)$`).exec(String(uri || ""));
  if (!m) return null;
  try {
    return { doc: decodeURIComponent(m[1]), path: m[2] };
  } catch {
    return null;
  }
}

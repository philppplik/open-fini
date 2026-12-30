// Shared helpers for the AI runtime: errors, SSE parsing, lenient JSON, base64, abort handling.
// Pure ES module: no DOM, no storage, no globals other than standard JS/Web APIs.

/**
 * Error thrown by providers for HTTP and protocol failures.
 * @property {number} status HTTP status (0 for network errors)
 * @property {string} code provider error code/type, or a synthetic one ('network_error', 'stream_truncated', ...)
 * @property {boolean} retryable whether the agent layer should retry
 * @property {number} [retryAfterMs] server-suggested delay
 * @property {ErrorCategory} category normalized category (see classifyProviderError)
 * @property {boolean} fallbackWorthy whether another target could plausibly succeed (model routing)
 */
export class ProviderError extends Error {
  /**
   * @param {string} message
   * @param {{status?:number, code?:string, retryable?:boolean, retryAfterMs?:number, provider?:string, body?:any}} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = "ProviderError";
    this.status = info.status ?? 0;
    this.code = info.code ?? (info.status ? String(info.status) : "error");
    this.retryable = !!info.retryable;
    const cls = classifyProviderError({ status: this.status, code: this.code, message, retryable: this.retryable });
    this.category = info.category ?? cls.category;
    this.fallbackWorthy = info.fallbackWorthy ?? cls.fallbackWorthy;
    if (info.retryAfterMs != null) this.retryAfterMs = info.retryAfterMs;
    if (info.provider) this.provider = info.provider;
    if (info.body !== undefined) this.body = info.body;
  }
}

/** @typedef {'rate_limit'|'overloaded'|'timeout'|'network'|'auth'|'invalid_request'|'context_length'|'model_unavailable'|'content_filter'|'unknown'} ErrorCategory */

/**
 * Normalizes a provider failure (HTTP status + provider code + message) into a category and flags.
 * `retryable`: the same request may succeed shortly. `fallbackWorthy`: another target may succeed (auth and
 * invalid-request errors are not: they would fail the same way or hide a user mistake).
 * @param {{status?:number, code?:string, message?:string, retryable?:boolean}} e
 * @returns {{category:ErrorCategory, retryable:boolean, fallbackWorthy:boolean}}
 */
export function classifyProviderError(e = {}) {
  const status = e.status || 0;
  const code = String(e.code ?? "");
  const text = `${code} ${e.message || ""}`;
  const out = (category, retryable, fallbackWorthy) => ({ category, retryable, fallbackWorthy });
  if (/context[_ ]length|context[_ ]window|maximum context|prompt is too long|too many tokens|exceeds the (maximum|model)|request too large/i.test(text) || status === 413) return out("context_length", false, true);
  if (/content[_ ]filter|content_policy|safety|moderation|flagged/i.test(text)) return out("content_filter", false, true);
  if (status === 401 || status === 403 || /invalid[_ ]api[_ ]key|authentication|unauthori[sz]ed|permission_denied|permission_error|incorrect api key/i.test(text)) return out("auth", false, false);
  if (/insufficient[_ ]quota|insufficient (credits|quota)|billing|credit balance|FreeUsageLimit|usage limit|quota/i.test(text) || status === 402) return out("rate_limit", false, true);
  if (status === 429 || /rate[_ ]?limit|too many requests/i.test(text)) return out("rate_limit", true, true);
  if (status === 529 || status === 503 || /overloaded/i.test(text)) return out("overloaded", true, true);
  if (status === 408 || status === 504 || /timeout|timed out/i.test(text)) return out("timeout", true, true);
  if (status === 0 && /network|stream_truncated|stream ended|failed to fetch|econn|enotfound|socket/i.test(text)) return out("network", true, true);
  if (status === 404 || /model[_ ]not[_ ]found|model .*(not found|does not exist|not available|unavailable|deprecated|decommissioned)|no such model|not_found/i.test(text)) return out("model_unavailable", false, true);
  if (status === 400 || status === 422 || /invalid[_ ]request|bad request|unsupported/i.test(text)) return out("invalid_request", false, false);
  if (status >= 500) return out("unknown", true, true);
  return out("unknown", !!e.retryable, true);
}

/** Creates an AbortError (or returns the signal's own Error reason). @param {AbortSignal} [signal] */
export function abortError(signal) {
  const r = signal && signal.reason;
  if (r instanceof Error && r.name === "AbortError") return r;
  const e = new Error("The operation was aborted.");
  e.name = "AbortError";
  return e;
}

/** True for AbortError-like values. @param {any} e */
export function isAbortError(e) {
  return !!e && (e.name === "AbortError" || e.code === "ABORT_ERR");
}

/** Throws an AbortError when the signal is already aborted. @param {AbortSignal} [signal] */
export function throwIfAborted(signal) {
  if (signal && signal.aborted) throw abortError(signal);
}

/**
 * Combines several signals into one.
 * @param {(AbortSignal|undefined|null)[]} signals
 * @returns {{signal: AbortSignal, dispose: () => void}}
 */
export function combineSignals(signals) {
  const list = signals.filter(Boolean);
  const ctl = new AbortController();
  const offs = [];
  const fire = (s) => {
    if (!ctl.signal.aborted) ctl.abort(s.reason);
  };
  for (const s of list) {
    if (s.aborted) {
      fire(s);
      break;
    }
    const h = () => fire(s);
    s.addEventListener("abort", h, { once: true });
    offs.push(() => s.removeEventListener("abort", h));
  }
  return { signal: ctl.signal, dispose: () => offs.forEach((f) => f()) };
}

/**
 * Sleeps for `ms`, rejecting early on abort.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(abortError(signal));
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError(signal));
    };
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

let idCounter = 0;
/** Short unique-ish id for generated tool calls. @param {string} [prefix] */
export function makeId(prefix = "id") {
  idCounter = (idCounter + 1) % 1e9;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${(globalThis.crypto?.getRandomValues?.(new Uint32Array(1))[0] ?? 0).toString(36).slice(-6)}`;
}

/** Normalizes message content to a block array. @param {string|object[]} content */
export function toBlocks(content) {
  if (content == null) return [];
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  return Array.isArray(content) ? content : [];
}

/** Concatenates the text of text blocks. @param {string|object[]} content */
export function textOf(content) {
  if (typeof content === "string") return content;
  return toBlocks(content)
    .filter((b) => b && b.type === "text")
    .map((b) => b.text)
    .join("");
}

// ---------------------------------------------------------------- base64

/** @param {Uint8Array} bytes */
export function bytesToBase64(bytes) {
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}

/** @param {string} b64 @returns {Uint8Array} */
export function base64ToBytes(b64) {
  const bin = atob(String(b64).replace(/[\r\n\s]/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** @param {Uint8Array} bytes */
export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Detects an image MIME type from magic bytes. @param {Uint8Array} b */
export function sniffImageMime(b) {
  if (b.length > 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length > 11 && b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45) return "image/webp";
  if (b.length > 3 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  return "image/png";
}

/** Parses a `data:` URL into {mime,data(base64)} or null. @param {string} url */
export function parseDataUrl(url) {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),(.*)$/s.exec(String(url || ""));
  if (!m) return null;
  const isB64 = /;base64/i.test(m[2]);
  const mime = m[1] || "text/plain";
  if (isB64) return { mime, data: m[3] };
  const bytes = new TextEncoder().encode(decodeURIComponent(m[3]));
  return { mime, data: bytesToBase64(bytes) };
}

// ---------------------------------------------------------------- SSE

/**
 * Yields decoded text chunks from a fetch Response, ReadableStream, async iterable or plain text response.
 * Honors `signal` even when the underlying stream never produces data.
 * @param {any} source
 * @param {AbortSignal} [signal]
 * @returns {AsyncGenerator<string>}
 */
export async function* readTextChunks(source, signal) {
  const body = source && typeof source === "object" && "body" in source ? source.body : source;
  const decoder = new TextDecoder("utf-8");
  const decode = (c) => (typeof c === "string" ? c : decoder.decode(c, { stream: true }));
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    let abortP = null;
    let onAbort = null;
    if (signal) {
      abortP = new Promise((_, rej) => {
        onAbort = () => rej(abortError(signal));
        if (signal.aborted) onAbort();
        else signal.addEventListener("abort", onAbort, { once: true });
      });
      abortP.catch(() => {});
    }
    let finished = false;
    try {
      for (;;) {
        const r = await (abortP ? Promise.race([reader.read(), abortP]) : reader.read());
        if (r.done) {
          finished = true;
          break;
        }
        const t = decode(r.value);
        if (t) yield t;
      }
      const tail = decoder.decode();
      if (tail) yield tail;
    } finally {
      if (signal && onAbort) signal.removeEventListener("abort", onAbort);
      if (!finished) {
        try {
          reader.cancel().catch(() => {});
        } catch {
          /* ignore */
        }
      }
    }
    return;
  }
  if (body && typeof body[Symbol.asyncIterator] === "function") {
    for await (const c of body) {
      throwIfAborted(signal);
      const t = decode(c);
      if (t) yield t;
    }
    const tail = decoder.decode();
    if (tail) yield tail;
    return;
  }
  if (source && typeof source.text === "function") {
    const t = await source.text();
    if (t) yield t;
  }
}

/**
 * Incremental Server-Sent-Events parser. Robust against chunks split anywhere,
 * CRLF/CR/LF line endings, comments, keep-alives and a missing final blank line.
 * @returns {{push:(text:string)=>{event:string,data:string,id?:string}[], flush:()=>{event:string,data:string,id?:string}[]}}
 */
export function createSseParser() {
  let buf = "";
  let started = false;
  let event = "";
  let id;
  let data = [];
  const out = [];
  const dispatch = () => {
    if (data.length) out.push({ event: event || "message", data: data.join("\n"), ...(id !== undefined ? { id } : {}) });
    event = "";
    data = [];
  };
  const line = (l) => {
    if (l === "") return dispatch();
    if (l.charCodeAt(0) === 58) return; // ':' comment
    const i = l.indexOf(":");
    let field = l;
    let value = "";
    if (i >= 0) {
      field = l.slice(0, i);
      value = l.slice(i + 1);
      if (value.charCodeAt(0) === 32) value = value.slice(1);
    }
    if (field === "data") data.push(value);
    else if (field === "event") event = value;
    else if (field === "id") id = value;
  };
  const drain = (final) => {
    const re = /\r\n|\n|\r/g;
    let start = 0;
    let m;
    while ((m = re.exec(buf))) {
      if (!final && m[0] === "\r" && m.index + 1 === buf.length) break; // maybe half of a CRLF
      line(buf.slice(start, m.index));
      start = m.index + m[0].length;
    }
    buf = buf.slice(start);
  };
  return {
    push(text) {
      if (!started && text) {
        started = true;
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      }
      buf += text;
      drain(false);
      return out.splice(0);
    },
    flush() {
      drain(true);
      if (buf) {
        line(buf);
        buf = "";
      }
      dispatch();
      return out.splice(0);
    },
  };
}

/**
 * Parses an SSE response body into events.
 * @param {any} source Response | ReadableStream | async iterable
 * @param {AbortSignal} [signal]
 * @returns {AsyncGenerator<{event:string,data:string,id?:string}>}
 */
export async function* parseSse(source, signal) {
  const p = createSseParser();
  for await (const chunk of readTextChunks(source, signal)) {
    for (const ev of p.push(chunk)) yield ev;
  }
  for (const ev of p.flush()) yield ev;
}

// ---------------------------------------------------------------- JSON

/**
 * Parses JSON, repairing common truncation (unterminated strings/brackets, dangling commas/keys)
 * and stripping Markdown code fences. Empty input parses to `{}`.
 * @param {string} text
 * @returns {{ok:boolean, value:any, repaired:boolean, error?:string}}
 */
export function parseJsonLenient(text) {
  let s = String(text ?? "").trim();
  if (s === "") return { ok: true, value: {}, repaired: false };
  const tryParse = (t) => {
    try {
      return { v: JSON.parse(t) };
    } catch {
      return null;
    }
  };
  let r = tryParse(s);
  if (r) return { ok: true, value: r.v, repaired: false };
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*(?:```)?$/i.exec(s);
  if (fence) {
    s = fence[1];
    r = tryParse(s);
    if (r) return { ok: true, value: r.v, repaired: true };
  }
  const stack = [];
  const commas = [];
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") stack.push("}");
    else if (c === "[") stack.push("]");
    else if (c === "}" || c === "]") stack.pop();
    else if (c === "," && stack.length) commas.push({ pos: i, closers: stack.slice().reverse().join("") });
  }
  let head = s;
  if (inStr) {
    if (esc) head = head.slice(0, -1);
    head += '"';
  }
  head = head.trimEnd();
  if (head.endsWith(",")) head = head.slice(0, -1);
  else if (head.endsWith(":")) head += "null";
  const closers = stack.slice().reverse().join("");
  r = tryParse(head + closers);
  if (r) return { ok: true, value: r.v, repaired: true };
  for (let i = commas.length - 1; i >= 0; i--) {
    r = tryParse(s.slice(0, commas[i].pos) + commas[i].closers);
    if (r) return { ok: true, value: r.v, repaired: true };
  }
  return { ok: false, value: {}, repaired: false, error: "Invalid JSON" };
}

// ---------------------------------------------------------------- HTTP errors

/** Parses Retry-After style headers into milliseconds. @param {any} headers */
export function retryAfterMs(headers) {
  if (!headers || typeof headers.get !== "function") return undefined;
  const ms = headers.get("retry-after-ms");
  if (ms != null && !isNaN(+ms)) return Math.max(0, Math.round(+ms));
  const ra = headers.get("retry-after");
  if (ra == null) return undefined;
  if (!isNaN(+ra)) return Math.max(0, Math.round(+ra * 1000));
  const t = Date.parse(ra);
  return isNaN(t) ? undefined : Math.max(0, t - Date.now());
}

/** The moment a limit ends, as OpenRouter gives it (X-RateLimit-Reset, ms or s since 1970), as a delay. */
function resetMs(get) {
  const v = Number(get("X-RateLimit-Reset"));
  if (!(v > 1e9)) return undefined;
  const ms = (v > 1e12 ? v : v * 1000) - Date.now();
  return ms > 0 && ms < 48 * 3_600_000 ? Math.round(ms) : undefined;
}

/**
 * Builds a ProviderError from a failed HTTP response (OpenAI / OpenRouter / DeepSeek / Anthropic bodies).
 * @param {Response} res
 * @param {string} [provider]
 * @returns {Promise<ProviderError>}
 */
export async function errorFromResponse(res, provider) {
  let raw = "";
  try {
    raw = await res.text();
  } catch {
    /* ignore */
  }
  let body;
  try {
    body = raw ? JSON.parse(raw) : undefined;
  } catch {
    body = undefined;
  }
  return errorFromBody(body, raw, res.status, retryAfterMs(res.headers) ?? (res.status === 429 ? resetMs((k) => res.headers?.get?.(k)) : undefined), provider);
}

/**
 * Normalizes an error payload into a ProviderError.
 * @param {any} body parsed JSON (may be undefined)
 * @param {string} raw raw body text
 * @param {number} status
 * @param {number} [retryAfter]
 * @param {string} [provider]
 */
export function errorFromBody(body, raw, status, retryAfter, provider) {
  let message = "";
  let code;
  const e = body && typeof body === "object" ? (body.error ?? body) : undefined;
  if (typeof e === "string") message = e;
  else if (e && typeof e === "object") {
    message = e.message || e.detail || e.msg || "";
    code = e.code ?? e.type;
    const meta = e.metadata;
    if (meta && meta.raw) {
      const rawMsg = typeof meta.raw === "string" ? meta.raw : JSON.stringify(meta.raw);
      const extra = `${meta.provider_name ? meta.provider_name + ": " : ""}${rawMsg.slice(0, 300)}`;
      message = message ? `${message} (${extra})` : extra;
    }
  }
  const reasons = e && typeof e === "object" && Array.isArray(e.metadata?.reasons) ? e.metadata.reasons.filter((r) => typeof r === "string").slice(0, 5) : [];
  if (reasons.length && !message.includes(reasons[0])) message = `${message ? `${message} ` : ""}(flagged: ${reasons.join(", ")})`;
  if (!message || /^<(!doctype|html)/i.test(message)) message = /^\s*</.test(raw || "") ? "" : (raw || "").slice(0, 300).trim();
  if (code == null) code = status ? String(status) : "error";
  let st = status;
  if ((!st || st === 200) && typeof code === "number") st = code; // OpenRouter mid-stream errors
  // OpenRouter repeats what the service behind it said about waiting inside the body
  const meta = st === 429 && retryAfter == null && e && typeof e === "object" ? e.metadata : null;
  if (meta && typeof meta === "object") retryAfter = Number(meta.retry_after_seconds) > 0 ? Math.round(meta.retry_after_seconds * 1000) : resetMs((k) => meta.headers?.[k]);
  const hint = errorHint(st, `${code} ${message}`);
  message = message ? (hint ? `${message} ${hint}` : message) : `HTTP ${st || status}${hint ? `: ${hint}` : ""}`;
  const c = String(code);
  let retryable = st === 408 || st === 409 || st === 425 || st === 429 || st === 529 || (st >= 500 && st !== 501 && st !== 505);
  if (/overloaded|rate_limit|api_error|server_error|timeout/i.test(c)) retryable = true;
  if (/insufficient_quota|FreeUsageLimit|billing|credit|invalid_api_key|authentication|permission|not_found|invalid_request/i.test(c)) retryable = false;
  if (/insufficient (credits|quota)|billing/i.test(message)) retryable = false;
  return new ProviderError(message, { status: st, code: c, retryable, retryAfterMs: retryAfter, provider, body });
}

/** True for a server address the app can call (http or https). */
export const isHttpUrl = (url) => /^https?:\/\/[^/\s]/i.test(String(url || "").trim());

/** Message for a server address that is not a web address (a folder, file:// or a bare host). */
export function badBaseUrlMessage(url) {
  const shown = String(url || "").replace(/^file:\/+/i, "").slice(0, 120);
  return `“${shown}” is not a server address. Enter the address starting with http:// or https:// (Ollama: http://localhost:11434/v1). A model folder on disk cannot be used directly.`;
}

/**
 * Plain-language next step for HTTP failures whose provider text alone does not say what to do (OpenRouter answers 403
 * for moderation and key restrictions and 422 for parameters the routed model cannot take). "" when none applies.
 * @param {number} status @param {string} text provider code + message
 */
export function errorHint(status, text = "") {
  if (status === 403 && /moderation|flagged/i.test(text)) return "The provider's moderation flagged the request. Rephrase it or pick another model.";
  if (status === 403) return "The provider refused access (HTTP 403). Check that the API key is enabled, within its spending limit and allowed to use this model (and in your region), or pick another model.";
  if (status === 422) return "The provider could not process the request (HTTP 422). This model may not support a setting that was sent (tools, images, reasoning or response format). Pick another model or turn that option off.";
  return "";
}

const LOCAL_BACKOFF_MS = 2000;
const LOCAL_BACKOFF_MAX_MS = 30_000;
/** origin of an unreachable local server → { until, delay, message } */
const localDown = new Map();

/** Origin of a loopback URL (localhost, 127.x, [::1]), else "". */
function localOrigin(url) {
  try {
    const u = new URL(url);
    return /^(localhost|127(\.\d+){3}|\[::1\])$/i.test(u.hostname) ? u.origin : "";
  } catch {
    return "";
  }
}

function localDownError(origin, message, provider) {
  const hint = /:11434$/.test(origin) ? " Is Ollama running? Start the Ollama app or run “ollama serve”." : /:1234$/.test(origin) ? " Is LM Studio's server running? Start it in LM Studio (Developer tab)." : " Is the local server running?";
  return new ProviderError(`${message} (${origin}).${hint}`, { status: 0, code: "network_error", retryable: true, provider });
}

/** Forgets remembered failures of local servers (tests; a user who just started the server can also retry). */
export function resetLocalBackoff() {
  localDown.clear();
}

/**
 * Performs fetch and converts network failures / non-2xx responses into ProviderError.
 * AbortError is rethrown untouched.
 * @param {typeof fetch} fetchFn
 * @param {string} url
 * @param {RequestInit} init
 * @param {string} [provider]
 * @returns {Promise<Response>}
 */
export async function doFetch(fetchFn, url, init, provider) {
  if (typeof fetchFn !== "function") throw new ProviderError("No fetch implementation available", { code: "no_fetch", provider });
  // a folder pasted as the server address (e.g. ~/.ollama/models) becomes a file:// request that the CSP blocks
  if (!/^https?:\/\//i.test(String(url))) throw new ProviderError(badBaseUrlMessage(url), { status: 0, code: "bad_base_url", retryable: false, category: "invalid_request", fallbackWorthy: true, provider });
  // A local server that is not running (Ollama, LM Studio) is asked again only after a growing pause: model lists and
  // health checks would otherwise repeat the same failing request on every menu open and route attempt.
  const local = localOrigin(url);
  const isGet = !init?.method || String(init.method).toUpperCase() === "GET";
  const down = local && isGet ? localDown.get(local) : null;
  if (down && down.until > Date.now()) throw localDownError(local, down.message, provider);
  let res;
  try {
    res = await fetchFn(url, init);
  } catch (e) {
    if (isAbortError(e) || (init && init.signal && init.signal.aborted)) throw isAbortError(e) ? e : abortError(init.signal);
    const message = `Network error: ${e && e.message ? e.message : e}`;
    if (local) {
      const delay = Math.min(LOCAL_BACKOFF_MAX_MS, (localDown.get(local)?.delay || LOCAL_BACKOFF_MS / 2) * 2);
      localDown.set(local, { until: Date.now() + delay, delay, message });
      throw localDownError(local, message, provider);
    }
    throw new ProviderError(message, { status: 0, code: "network_error", retryable: true, provider });
  }
  if (local) localDown.delete(local);
  if (!res.ok) throw await errorFromResponse(res, provider);
  return res;
}

/** Joins a base URL and a path without doubling slashes. @param {string} base @param {string} path */
export function joinUrl(base, path) {
  return String(base || "").replace(/\/+$/, "") + "/" + String(path || "").replace(/^\/+/, "");
}

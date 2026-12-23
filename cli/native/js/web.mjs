// Web platform globals that the engine modules use and QuickJS does not have.
import { N, toBytes } from "./native.mjs";
import { base64Encode, base64Decode } from "./buffer.mjs";
import { pending, onEvent } from "./events.mjs";

export class TextEncoder {
  encoding = "utf-8";
  encode(s = "") {
    return new Uint8Array(N.utf8Encode(String(s)));
  }
  encodeInto(s, target) {
    const b = this.encode(s);
    let n = Math.min(b.length, target.length);
    while (n > 0 && n < b.length && (b[n] & 0xc0) === 0x80) n--;
    target.set(b.subarray(0, n));
    return { read: N.utf8Decode(b.subarray(0, n), false).length, written: n };
  }
}

export class TextDecoder {
  #rest = new Uint8Array(0);
  #bomSeen = false;
  constructor(label = "utf-8", { fatal = false, ignoreBOM = false } = {}) {
    const l = String(label).trim().toLowerCase();
    this.encoding = { utf8: "utf-8", "utf-16": "utf-16le", latin1: "windows-1252", "iso-8859-1": "windows-1252", ascii: "windows-1252", "us-ascii": "windows-1252" }[l] || l;
    if (!["utf-8", "utf-16le", "utf-16be", "windows-1252"].includes(this.encoding)) throw new RangeError(`The encoding “${label}” is not supported.`);
    this.fatal = fatal;
    this.ignoreBOM = ignoreBOM;
  }
  decode(input, { stream = false } = {}) {
    let b = input === undefined ? new Uint8Array(0) : toBytes(input);
    if (this.#rest.length) {
      const all = new Uint8Array(this.#rest.length + b.length);
      all.set(this.#rest);
      all.set(b, this.#rest.length);
      b = all;
      this.#rest = new Uint8Array(0);
    }
    if (stream) {
      const keep = this.#incomplete(b);
      this.#rest = b.slice(b.length - keep);
      b = b.subarray(0, b.length - keep);
    }
    let s = this.#text(b);
    if (!this.#bomSeen && s) {
      if (!this.ignoreBOM && s.charCodeAt(0) === 0xfeff) s = s.slice(1);
      this.#bomSeen = true;
    }
    if (!stream) this.#bomSeen = false;
    return s;
  }
  /** How many bytes at the end start a character that the next chunk completes. */
  #incomplete(b) {
    if (this.encoding.startsWith("utf-16")) return b.length % 2;
    if (this.encoding !== "utf-8") return 0;
    for (let i = 1; i <= Math.min(3, b.length); i++) {
      const c = b[b.length - i];
      if ((c & 0xc0) === 0x80) continue;
      const need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
      return need > i ? i : 0;
    }
    return 0;
  }
  #text(b) {
    if (this.encoding === "utf-8") return N.utf8Decode(b, this.fatal);
    let s = "";
    if (this.encoding === "windows-1252") {
      const high = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ";
      for (const x of b) s += x >= 0x80 && x < 0xa0 ? high[x - 0x80] : String.fromCharCode(x);
      return s;
    }
    const le = this.encoding === "utf-16le" ? 1 : 0;
    for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i + le] << 8) | b[i + 1 - le]);
    if (b.length % 2) {
      if (this.fatal) throw new TypeError("The encoded data was not valid.");
      s += "\ufffd";
    }
    return s.toWellFormed();
  }
}

export class DOMException extends Error {
  constructor(message = "", name = "Error") {
    super(message);
    Object.defineProperty(this, "name", { value: name });
  }
}

export const atob = (s) => {
  const t = String(s).replace(/[\t\n\f\r ]+/g, "");
  if (/[^A-Za-z0-9+/=]/.test(t) || t.replace(/=+$/, "").length % 4 === 1) throw new DOMException("The string to be decoded is not correctly encoded.", "InvalidCharacterError");
  const b = base64Decode(t);
  let out = "";
  for (let i = 0; i < b.length; i += 4096) out += String.fromCharCode(...b.subarray(i, i + 4096));
  return out;
};
export const btoa = (s) => {
  s = String(s);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 255) throw new DOMException("The string to be encoded contains characters outside of the Latin1 range.", "InvalidCharacterError");
    b[i] = c;
  }
  return base64Encode(b);
};

export function structuredClone(value) {
  const seen = new Map();
  const copy = (v) => {
    if (typeof v === "function" || typeof v === "symbol") throw new DOMException(`${String(v)} could not be cloned.`, "DataCloneError");
    if (v === null || typeof v !== "object") return v;
    if (seen.has(v)) return seen.get(v);
    const put = (o) => (seen.set(v, o), o);
    if (Array.isArray(v)) {
      const o = put(new Array(v.length));
      for (const k of Object.keys(v)) o[k] = copy(v[k]);
      return o;
    }
    if (v instanceof Date) return put(new Date(v.getTime()));
    if (v instanceof RegExp) return put(new RegExp(v.source, v.flags));
    if (v instanceof ArrayBuffer) return put(v.slice(0));
    if (v instanceof DataView) return put(new DataView(copy(v.buffer), v.byteOffset, v.byteLength));
    if (ArrayBuffer.isView(v)) {
      // a Buffer clones to a plain Uint8Array, as in Node
      const C = v instanceof Uint8Array ? Uint8Array : v.constructor;
      return put(new C(copy(v.buffer), v.byteOffset, v.length));
    }
    if (v instanceof Map) {
      const o = put(new Map());
      for (const [k, x] of v) o.set(copy(k), copy(x));
      return o;
    }
    if (v instanceof Set) {
      const o = put(new Set());
      for (const x of v) o.add(copy(x));
      return o;
    }
    if (v instanceof Error) {
      const C = { EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError }[v.name] || Error;
      const o = put(new C(v.message));
      o.stack = v.stack;
      return o;
    }
    const o = put({});
    for (const k of Object.keys(v)) o[k] = copy(v[k]);
    return o;
  };
  return copy(value);
}

export class Event {
  constructor(type, init = {}) {
    this.type = type;
    this.cancelable = !!init.cancelable;
    this.defaultPrevented = false;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
}
export class CustomEvent extends Event {
  constructor(type, init = {}) {
    super(type, init);
    this.detail = init.detail ?? null;
  }
}
export class EventTarget {
  #on = new Map();
  addEventListener(type, fn, o) {
    if (!fn) return;
    const list = this.#on.get(type) || [];
    if (!list.some((x) => x.fn === fn)) this.#on.set(type, [...list, { fn, once: !!o?.once }]);
  }
  removeEventListener(type, fn) {
    this.#on.set(type, (this.#on.get(type) || []).filter((x) => x.fn !== fn));
  }
  dispatchEvent(e) {
    e.target = this;
    for (const x of this.#on.get(e.type) || []) {
      if (x.once) this.removeEventListener(e.type, x.fn);
      if (typeof x.fn === "function") x.fn.call(this, e);
      else x.fn.handleEvent(e);
    }
    this[`on${e.type}`]?.(e);
    return !e.defaultPrevented;
  }
}

export class AbortSignal extends EventTarget {
  aborted = false;
  reason = undefined;
  throwIfAborted() {
    if (this.aborted) throw this.reason;
  }
}
export class AbortController {
  signal = new AbortSignal();
  abort(reason = new DOMException("This operation was aborted", "AbortError")) {
    if (this.signal.aborted) return;
    this.signal.aborted = true;
    this.signal.reason = reason;
    this.signal.dispatchEvent(new Event("abort"));
  }
}

export class Blob {
  #bytes;
  constructor(parts = [], { type = "" } = {}) {
    const list = parts.map((p) => (p instanceof Blob ? p.#bytes : toBytes(p)));
    this.#bytes = new Uint8Array(list.reduce((s, b) => s + b.length, 0));
    let at = 0;
    for (const b of list) {
      this.#bytes.set(b, at);
      at += b.length;
    }
    this.type = String(type).toLowerCase();
  }
  get size() {
    return this.#bytes.length;
  }
  slice(a, b, type = "") {
    return new Blob([this.#bytes.slice(a, b)], { type });
  }
  async arrayBuffer() {
    return this.#bytes.slice().buffer;
  }
  async bytes() {
    return this.#bytes.slice();
  }
  async text() {
    return N.utf8Decode(this.#bytes, false);
  }
}
export class File extends Blob {
  constructor(parts, name, o = {}) {
    super(parts, o);
    this.name = name;
    this.lastModified = o.lastModified ?? Date.now();
  }
}

export const crypto = {
  getRandomValues(a) {
    new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(new Uint8Array(N.random(a.byteLength)));
    return a;
  },
  randomUUID() {
    const b = new Uint8Array(N.random(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  },
  subtle: {
    async digest(alg, data) {
      const name = String(alg?.name || alg).toUpperCase();
      if (name !== "SHA-256") throw new DOMException(`${name} is not supported by this program.`, "NotSupportedError");
      return N.sha256(toBytes(data));
    },
  },
};

// ---- URL: http, https and other addresses with a host; relative references; the query

const DEFAULT_PORTS = { "http:": "80", "https:": "443", "ws:": "80", "wss:": "443", "ftp:": "21" };
const escapeWith = (re) => (s) => s.replace(re, (c) => (c.charCodeAt(0) < 128 ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}` : encodeURIComponent(c.toWellFormed())));
const encPath = escapeWith(/[\ud800-\udbff][\udc00-\udfff]|[^!$&'()*+,\-./0-9:;=@A-Z[\\\]_a-z|~%]/g);
const encQuery = escapeWith(/[\ud800-\udbff][\udc00-\udfff]|[^!$%&()*+,\-./0-9:;=?@A-Z[\\\]^_`a-z{|}~]/g);
const encHash = escapeWith(/[\ud800-\udbff][\udc00-\udfff]|[^!#$%&'()*+,\-./0-9:;=?@A-Z[\\\]^_a-z{|}~]/g);

export class URLSearchParams {
  #list = [];
  #changed;
  constructor(init = "", changed = null) {
    this.#changed = changed;
    if (typeof init === "string") this.#parse(init);
    else this.#list = [...(init?.[Symbol.iterator] ? init : Object.entries(init || {}))].map(([k, v]) => [String(k), String(v)]);
  }
  #parse(s) {
    const dec = (x) => {
      const t = x.replace(/\+/g, " ");
      try {
        return decodeURIComponent(t);
      } catch {
        return t;
      }
    };
    for (const part of s.replace(/^\?/, "").split("&")) {
      if (!part) continue;
      const i = part.indexOf("=");
      this.#list.push(i < 0 ? [dec(part), ""] : [dec(part.slice(0, i)), dec(part.slice(i + 1))]);
    }
  }
  #touch() {
    this.#changed?.(this.toString());
  }
  get size() {
    return this.#list.length;
  }
  get(k) {
    return this.#list.find((x) => x[0] === k)?.[1] ?? null;
  }
  getAll(k) {
    return this.#list.filter((x) => x[0] === k).map((x) => x[1]);
  }
  has(k) {
    return this.#list.some((x) => x[0] === k);
  }
  append(k, v) {
    this.#list.push([String(k), String(v)]);
    this.#touch();
  }
  set(k, v) {
    const i = this.#list.findIndex((x) => x[0] === k);
    if (i < 0) this.#list.push([String(k), String(v)]);
    else this.#list = this.#list.filter((x, j) => j <= i || x[0] !== k).with(i, [String(k), String(v)]);
    this.#touch();
  }
  delete(k) {
    this.#list = this.#list.filter((x) => x[0] !== k);
    this.#touch();
  }
  forEach(fn) {
    for (const [k, v] of this.#list) fn(v, k, this);
  }
  keys() {
    return this.#list.map((x) => x[0]).values();
  }
  values() {
    return this.#list.map((x) => x[1]).values();
  }
  entries() {
    return this.#list.map((x) => [...x]).values();
  }
  [Symbol.iterator]() {
    return this.entries();
  }
  toString() {
    const enc = (s) => encodeURIComponent(s).replace(/%20/g, "+").replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return this.#list.map(([k, v]) => `${enc(k)}=${enc(v)}`).join("&");
  }
}

export class URL {
  constructor(input, base) {
    const s = String(input).trim();
    const m = /^([A-Za-z][A-Za-z0-9+.-]*:)(.*)$/s.exec(s);
    const b = base === undefined ? null : new URL(base);
    const fail = () => {
      throw Object.assign(new TypeError("Invalid URL"), { code: "ERR_INVALID_URL", input: s });
    };
    this.username = this.password = this.port = "";
    let rest;
    if (m) {
      this.protocol = m[1].toLowerCase();
      rest = m[2];
    } else if (b) {
      this.protocol = b.protocol;
      rest = s;
    } else fail();
    const special = this.protocol in DEFAULT_PORTS || this.protocol === "file:";
    if (special) rest = rest.replace(/^[^?#]*/, (x) => x.replace(/\\/g, "/"));
    const [, beforeHash, hash] = /^([^#]*)(#.*)?$/s.exec(rest);
    const [, before, query] = /^([^?]*)(\?.*)?$/s.exec(beforeHash);
    this.hash = hash && hash.length > 1 ? encHash(hash) : "";
    let search = query && query.length > 1 ? encQuery(query) : "";
    let path;
    const auth = /^\/\/([^/]*)(.*)$/s.exec(before);
    if (auth) {
      const h = /^(?:([^:@]*)(?::([^@]*))?@)?(\[[0-9A-Fa-f:.]+\]|[^:]*)(?::(\d*))?$/.exec(auth[1]);
      if (!h || (special && this.protocol !== "file:" && !h[3]) || /[\s<>^|%]/.test(h[3])) fail();
      [this.username, this.password] = [h[1] || "", h[2] || ""];
      this.hostname = special ? h[3].toLowerCase() : h[3];
      if (Number(h[4]) > 65535) fail();
      this.port = h[4] && h[4] !== DEFAULT_PORTS[this.protocol] ? String(Number(h[4])) : "";
      path = auth[2];
    } else if (m && !(b && special && b.protocol === this.protocol)) {
      if (special && this.protocol !== "file:") fail();
      this.hostname = "";
      path = before;
      if (!special && !path.startsWith("/")) {
        // mailto:, data:, blob:, about: … an opaque path
        this.pathname = path;
        this.#finish(search);
        return;
      }
    } else {
      Object.assign(this, { hostname: b.hostname, port: b.port, username: b.username, password: b.password });
      if (!before) {
        path = b.pathname;
        if (!query) search = b.search;
      } else path = before.startsWith("/") ? before : b.pathname.replace(/[^/]*$/, "") + before;
    }
    const out = [];
    const segs = path.replace(/^\//, "").split("/");
    segs.forEach((seg, i) => {
      const dot = seg.replace(/%2e/gi, ".");
      const last = i === segs.length - 1;
      if (dot === "..") {
        out.pop();
        if (last) out.push("");
      } else if (dot === ".") {
        if (last) out.push("");
      } else out.push(encPath(seg));
    });
    this.pathname = special || path ? `/${out.join("/")}` : "";
    this.#finish(search);
  }
  #finish(search) {
    this.search = search;
    this.searchParams = new URLSearchParams(search, (s) => {
      this.search = s ? `?${s}` : "";
    });
  }
  get host() {
    return this.hostname + (this.port ? `:${this.port}` : "");
  }
  get origin() {
    return this.protocol in DEFAULT_PORTS ? `${this.protocol}//${this.host}` : "null";
  }
  get href() {
    const auth = this.username || this.password ? `${this.username}${this.password ? `:${this.password}` : ""}@` : "";
    const slashes = this.hostname || this.protocol === "file:" ? "//" : "";
    return `${this.protocol}${slashes}${auth}${this.host}${this.pathname}${this.search}${this.hash}`;
  }
  toString() {
    return this.href;
  }
  toJSON() {
    return this.href;
  }
  static canParse(u, b) {
    try {
      return !!new URL(u, b);
    } catch {
      return false;
    }
  }
}

// ---- fetch: plain HTTP to this computer, for the relay to the desktop app (`ofini mcp`)

export class Headers {
  #map = new Map();
  constructor(init = []) {
    for (const [k, v] of init?.[Symbol.iterator] ? init : Object.entries(init)) this.#map.set(String(k).toLowerCase(), String(v));
  }
  get(k) {
    return this.#map.get(String(k).toLowerCase()) ?? null;
  }
  has(k) {
    return this.#map.has(String(k).toLowerCase());
  }
  set(k, v) {
    this.#map.set(String(k).toLowerCase(), String(v));
  }
  [Symbol.iterator]() {
    return this.#map.entries();
  }
}

let nextFetch = 1;
const requests = new Map();

class Response {
  constructor(status, headers) {
    this.status = status;
    this.ok = status >= 200 && status < 300;
    this.headers = new Headers(headers);
    const queue = [];
    let wake = null;
    let ended = false;
    let error = null;
    this._push = (chunk) => (queue.push(chunk), wake?.());
    this._end = (e) => ((ended = true), (error = e), wake?.());
    this.body = {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          while (queue.length) yield queue.shift();
          if (error) throw error;
          if (ended) return;
          await new Promise((r) => (wake = r));
          wake = null;
        }
      },
    };
  }
  async arrayBuffer() {
    const list = [];
    for await (const c of this.body) list.push(c);
    return (await new Blob(list).arrayBuffer());
  }
  async text() {
    return new TextDecoder().decode(await this.arrayBuffer());
  }
  async json() {
    return JSON.parse(await this.text());
  }
}

const netError = (code) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error(code), { code }) });

export function fetch(input, { method = "GET", headers = {}, body = null } = {}) {
  return new Promise((ok, fail) => {
    const u = new URL(input);
    if (u.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) return fail(netError("ofini connects to this computer only"));
    const id = nextFetch++;
    requests.set(id, { ok, fail, res: null });
    pending.add(`fetch${id}`);
    N.fetch(id, Number(u.port || 80), [method, u.hostname.replace(/^\[|\]$/g, ""), `${u.pathname}${u.search}`], [["host", u.host], ...new Headers(headers)].map(([k, v]) => `${k}: ${String(v).replace(/[\r\n]/g, "")}`), body === null ? new Uint8Array(0) : toBytes(body));
  });
}

onEvent("http-head", (id, data) => {
  const r = requests.get(id);
  const [status, ...lines] = N.utf8Decode(new Uint8Array(data), false).split("\n");
  r.res = new Response(Number(status), lines.filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]));
  r.ok(r.res);
});
onEvent("http-data", (id, data) => requests.get(id).res._push(new Uint8Array(data)));
const finish = (id, error) => {
  const r = requests.get(id);
  requests.delete(id);
  pending.delete(`fetch${id}`);
  if (r.res) r.res._end(error);
  else r.fail(error || netError("ECONNRESET"));
};
onEvent("http-end", (id) => finish(id, null));
onEvent("http-error", (id, data) => finish(id, netError(N.utf8Decode(new Uint8Array(data), false))));

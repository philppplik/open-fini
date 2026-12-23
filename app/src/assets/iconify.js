// Iconify (https://iconify.design) as an asset source: open icon sets behind one public API. Endpoints used, checked
// against https://iconify.design/docs/api/ in December 2026 (CORS: any origin; no key; no fixed limits published, the
// public server asks for moderate use):
//   GET /search?query=…&limit=…            ids and, per set, name, author and license (limit 32 to 999)
//   GET /collections?prefixes=…            the same facts for one set
//   GET /{prefix}.json?icons=a,b           the shapes of several icons of a set in one request
// Sent: the search words and the names of the icons that come into view. No cookies, no referrer, no redirects.
// Everything received is untrusted: names are checked here, shapes go through cleanSvg (svg.js).
import { t } from "../i18n/index.js";
import { isLoopbackUrl } from "../core/network.js";
import { allowedBy } from "./credits.js";
import { AssetError } from "./svg.js";

export const ICONIFY_URL = "https://api.iconify.design";
const DAY = 86_400_000;
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_REPLY = 4 * 1024 * 1024;
const MAX_IDS = 400; // characters of icon names per request, so addresses stay short

/** A server address in its stored form: https (or this computer), no query, no credentials. Throws a readable error. */
export function normalizeServer(input) {
  let u;
  try {
    u = new URL(String(input || "").trim());
  } catch {
    throw new AssetError(t("Enter a full address, such as {example}.", { example: ICONIFY_URL }), "address");
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopbackUrl(u.href))) throw new AssetError(t("The address has to start with https:// (http:// works for this computer only)."), "address");
  if (u.username || u.password || u.search || u.hash) throw new AssetError(t("Enter only the address of the server, without a password or parameters."), "address");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/**
 * @param {{ cache: object, url: () => string, network?: object, fetch?: typeof fetch, timeout?: number }} o
 */
export function iconifySource({ cache, url, network = null, fetch: send = (...a) => fetch(...a), timeout = 15_000 }) {
  const sets = new Map(); // `${server} ${prefix}` → { name, author, license …, palette }
  const waiting = new Map(); // `${server} ${prefix}` → Map(icon → [{ resolve, reject }]) of the batch being collected
  let timer = 0;

  async function request(path, { ttl, signal } = {}) {
    const address = `${normalizeServer(url())}${path}`;
    const hit = await cache.get(address);
    if (hit !== undefined) return hit;
    network?.assert("assets", address);
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const limit = setTimeout(() => ctl.abort("timeout"), timeout);
    let res;
    let body;
    try {
      signal?.throwIfAborted?.();
      res = await send(address, { credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: ctl.signal });
      if (res.ok) body = await readLimited(res);
    } catch (err) {
      if (signal?.aborted || err instanceof AssetError) throw err;
      if (ctl.signal.aborted) throw new AssetError(t("The icon server took too long to answer. Try again."), "timeout");
      throw new AssetError(t("The icon server cannot be reached. Check your connection or the address of the source."), "network");
    } finally {
      clearTimeout(limit);
      signal?.removeEventListener("abort", stop);
    }
    if (res.status === 429 || res.status === 503) throw new AssetError(t("The icon server is busy. Wait a moment and try again."), "busy");
    if (res.status === 404) return null;
    if (!res.ok) throw new AssetError(t("The icon server answered with an error ({status}).", { status: res.status }), "server");
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      throw new AssetError(t("This address does not answer like an Iconify server."), "format");
    }
    if (data && typeof data === "object" && ttl) await cache.set(address, data, { ttl });
    return data;
  }

  function learn(collections) {
    if (!collections || typeof collections !== "object") return;
    for (const [prefix, c] of Object.entries(collections)) {
      if (!NAME.test(prefix) || !c || typeof c !== "object") continue;
      sets.set(`${url()} ${prefix}`, {
        palette: c.palette === true,
        credit: { set: str(c.name) || prefix, author: str(c.author?.name), license: str(c.license?.spdx), licenseName: str(c.license?.title), licenseUrl: str(c.license?.url), url: str(c.author?.url) },
      });
    }
  }
  const toItem = (prefix, name) => {
    const set = sets.get(`${url()} ${prefix}`);
    return set ? { ref: `${prefix}:${name}`, credit: { ...set.credit, name } } : null;
  };

  /** One request per set for everything asked for within a few milliseconds. */
  function icon(prefix, name, signal) {
    const key = `${url()} ${prefix}`;
    if (!waiting.has(key)) waiting.set(key, new Map());
    const batch = waiting.get(key);
    if (!batch.has(name)) batch.set(name, []);
    if (!timer) timer = setTimeout(flush, 40);
    return new Promise((resolve, reject) => {
      batch.get(name).push({ resolve, reject });
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  }
  async function flush() {
    timer = 0;
    const jobs = [];
    for (const [key, batch] of waiting) {
      const prefix = key.slice(key.lastIndexOf(" ") + 1);
      let names = [];
      const push = () => names.length && jobs.push({ prefix, batch, names: names.sort() });
      for (const n of batch.keys()) {
        if (names.join(",").length + n.length > MAX_IDS) push(), (names = []);
        names.push(n);
      }
      push();
    }
    waiting.clear();
    const run = async () => {
      for (let j = jobs.shift(); j; j = jobs.shift()) {
        const { prefix, batch, names } = j;
        try {
          const data = await request(`/${prefix}.json?icons=${names.join(",")}`, { ttl: 30 * DAY });
          for (const n of names) for (const w of batch.get(n)) w.resolve(iconSvg(data, n));
        } catch (err) {
          for (const n of names) for (const w of batch.get(n)) w.reject(err);
        }
      }
    };
    await Promise.all([run(), run(), run(), run()]); // four requests at a time
  }

  const split = (ref) => {
    const [prefix, name, rest] = String(ref).split(":");
    if (rest !== undefined || !NAME.test(prefix || "") || !NAME.test(name || "")) throw new AssetError(t("“{name}” is not the name of an icon.", { name: String(ref).slice(0, 80) }), "not-found");
    return [prefix, name];
  };

  return {
    id: "iconify",
    name: "Iconify",
    online: true,
    defaultUrl: ICONIFY_URL,
    normalizeUrl: normalizeServer,
    get terms() {
      return {
        summary: t("More than 200,000 icons from open icon sets. Each set has its own license, which you see before you place an icon."),
        sends: t("OpenFini sends your search words and the names of the icons you see, and nothing from your document."),
        url: "https://iconify.design/",
      };
    },
    async search({ query, filter, limit, signal }) {
      if (query.length < 2) return { items: [], more: false };
      // the license is filtered here, so a filter looks through more results
      const ask = Math.min(999, Math.max(32, filter === "all" ? limit : limit * 3));
      const data = await request(`/search?query=${encodeURIComponent(query.toLowerCase())}&limit=${ask}`, { ttl: DAY, signal });
      if (!data || !Array.isArray(data.icons)) throw new AssetError(t("This server cannot search for icons."), "format");
      learn(data.collections);
      const items = [];
      for (const id of data.icons) {
        const [prefix, name, rest] = String(id).split(":");
        const item = rest === undefined && NAME.test(prefix) && NAME.test(name || "") ? toItem(prefix, name) : null;
        if (item && allowedBy(filter, item.credit.license)) items.push(item);
      }
      return { items: items.slice(0, limit), more: items.length > limit || (data.icons.length >= ask && ask < 999) };
    },
    async find(ref, { signal } = {}) {
      const [prefix, name] = split(ref);
      if (!sets.has(`${url()} ${prefix}`)) learn(await request(`/collections?prefixes=${prefix}`, { ttl: 7 * DAY, signal }));
      return toItem(prefix, name);
    },
    async load(item, { signal } = {}) {
      const [prefix, name] = split(item.ref);
      const svg = await icon(prefix, name, signal);
      if (!svg) throw new AssetError(t("The icon “{name}” is not on this server any more.", { name }), "not-found");
      return { svg, mono: sets.get(`${url()} ${prefix}`)?.palette !== true };
    },
  };
}

const str = (v) => (typeof v === "string" ? v : "");

/** Reads a reply up to the size limit; a server cannot fill the memory. */
async function readLimited(res) {
  const tooBig = () => new AssetError(t("The answer of the icon server is too large."), "too-large");
  if (+res.headers?.get?.("content-length") > MAX_REPLY) throw tooBig();
  const reader = res.body?.getReader?.();
  if (!reader) return res.text();
  const dec = new TextDecoder();
  let out = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return out + dec.decode();
    size += value.length;
    if (size > MAX_REPLY) {
      reader.cancel().catch(() => {});
      throw tooBig();
    }
    out += dec.decode(value, { stream: true });
  }
}

/** The SVG text of one icon from an IconifyJSON answer (aliases, sizes, flips and quarter turns), or null. */
export function iconSvg(data, name) {
  if (!data || typeof data !== "object") return null;
  const own = (o, k) => (o && Object.hasOwn(o, k) && typeof o[k] === "object" ? o[k] : null);
  const chain = [];
  for (let n = name; typeof n === "string" && chain.length < 8; ) {
    const def = own(data.icons, n) || own(data.aliases, n);
    if (!def) return null;
    chain.push(def);
    if (typeof def.body === "string") break;
    n = def.parent;
  }
  const base = chain[chain.length - 1];
  if (typeof base?.body !== "string") return null;
  const pick = (k, d) => {
    const v = chain.map((c) => c[k]).find((x) => x !== undefined) ?? data[k];
    return Number.isFinite(v) && Math.abs(v) <= 1e5 ? v : d;
  };
  let [w, h] = [pick("width", 16), pick("height", 16)];
  const [l, tp] = [pick("left", 0), pick("top", 0)];
  if (!(w > 0 && h > 0)) return null;
  const flip = (k) => chain.filter((c) => c[k] === true).length % 2 === 1;
  const turns = (((chain.reduce((a, c) => a + (Number.isInteger(c.rotate) ? c.rotate : 0), 0) + (flip("hFlip") && flip("vFlip") ? 2 : 0)) % 4) + 4) % 4;
  const only = flip("hFlip") !== flip("vFlip");
  // around the middle of the box, then moved so that the turned box starts at 0, 0
  const steps = [];
  const [cx, cy] = [l + w / 2, tp + h / 2];
  if (turns % 2) [w, h] = [h, w];
  steps.push(`translate(${w / 2} ${h / 2})`);
  if (turns) steps.push(`rotate(${turns * 90})`);
  if (only) steps.push(flip("hFlip") ? "scale(-1 1)" : "scale(1 -1)");
  steps.push(`translate(${-cx} ${-cy})`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><g transform="${steps.join(" ")}">${base.body}</g></svg>`;
}

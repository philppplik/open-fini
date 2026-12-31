// What a model cannot take: pictures, or more than so many tools in one request. Services answer such requests with an error,
// and because the chat keeps its pictures, every later message would fail the same way. Pure (no DOM, no storage).
//
//   const limits = new ModelLimits(saved, { now, onChange })   learned facts, kept for a week; what a model list says is not saved
//   withLimits(provider, limits, id) → the same provider        its stream() fits every request to the model, its listModels()
//                                                              feeds the limits, and sees(model) → true | false | undefined
//
// The stream yields one more event, for the person: { type:"model_limit", what:"images"|"refused"|"tools", model, n }
//   images   the model cannot see pictures: they were replaced by a text      refused   the service refused these pictures only
//   tools    only the first n tools were listed; the list starts with the important ones (vibe/session.js)
//
// Pictures are the usual reason why a request fails, stays without an answer or gets an empty one, and few services say so.
// A request with pictures that fails is therefore tried once without them. When that works, these pictures are left out for
// some minutes; when it fails as well, the first error counts and nothing is learned.
// `silence`: ms without any event after which a request counts as lost (error "timeout"). 0 for programs on this computer.
//
// Invariants: only the REQUEST changes, the messages of the chat are never touched. A failed request is repeated once per
// limit, and only when no word of the answer was shown yet.
import { ProviderError, abortError, combineSignals, isAbortError, toBlocks } from "./util.js";

const WEEK = 7 * 24 * 3600 * 1000;
const KEEP = 6; // pictures of earlier messages that are sent again and again; dropped in threes, so that prompt caches stay valid
const DROP = 3;
const SOON = 10 * 60 * 1000; // how long a guess is believed: a model that changes with every request, pictures that made trouble
export const SILENCE = 5 * 60 * 1000; // large models may think for minutes without a word
const SILENCE_IMAGES = 2 * 60 * 1000; // with pictures, for a model that never answered to one
const STOPPED = 40 * 1000; // stopped by the person after this long without a word: the next try goes without the pictures

/** Names that stand for a changing choice of models: what one request could do says nothing about the next. */
export const isRouter = (model) => /^~|(^|[/~-])(auto|router|free|latest)(:[\w-]+)?$/i.test(String(model || ""));

export class ModelLimits {
  constructor(saved = {}, { now = () => Date.now(), onChange = () => {} } = {}) {
    this.now = now;
    this.onChange = onChange;
    this.learned = saved && typeof saved === "object" ? { ...saved } : {}; // key -> { blind?: time, tools?: [n, time] }
    this.listed = new Map(); // key -> vision, from a model list
    this.guessed = new Map(); // key -> time: blind for the moment only
    this.saw = new Set(); // keys that answered to a request with pictures
    this.trouble = new Map(); // key + picture -> { n, at }: failures that may have to do with it
  }
  #fresh = (at) => Number.isFinite(at) && this.now() - at < WEEK;
  sees(key) {
    if (this.now() - this.guessed.get(key) < SOON) return false;
    const listed = this.listed.get(key);
    return this.#fresh(this.learned[key]?.blind) && listed !== true ? false : listed;
  }
  /** Blind for a week, or only for some minutes when the name stands for many models or the service itself says that it can see. */
  blind(key, model) {
    if (isRouter(model) || this.listed.get(key) === true) this.guessed.set(key, this.now());
    else this.learn(key, { blind: true });
  }
  /** Notes `n` failures against these pictures; 2 are enough to leave them out. */
  blame(key, ids, n = 1) {
    for (const id of ids) this.trouble.set(`${key} ${id}`, { n: (this.bad(key, id) || 0) + n, at: this.now() });
    if (this.trouble.size > 400) this.trouble.delete(this.trouble.keys().next().value);
  }
  bad(key, id) {
    const x = this.trouble.get(`${key} ${id}`);
    return x && this.now() - x.at < SOON ? x.n : 0;
  }
  clear(key, ids) {
    for (const id of ids) this.trouble.delete(`${key} ${id}`);
  }
  maxTools(key) {
    const x = this.learned[key]?.tools;
    return x && this.#fresh(x[1]) ? x[0] : Infinity;
  }
  learn(key, fact) {
    const e = (this.learned[key] ||= {});
    if (fact.blind) e.blind = this.now();
    if (fact.tools) e.tools = [fact.tools, this.now()];
    this.onChange(this.learned);
  }
}

// ------------------------------------------------------------------ what an error says

const CANNOT_SEE = /(support|accept|allow|unknown|invalid|unexpected|only)[^.]{0,80}(image|vision|multi-?modal)|(image|vision|multi-?modal)[^.]{0,80}(not|n't|un|only)\s?(be )?support/i;
const THIS_PICTURE = /too (large|big|many|small)|exceed|\bsize\b|dimension|corrupt|decod|could not (process|load|download)|unable to process|(image|media)[ _](format|type)|\bmime\b|base64/i;
const ASKED = new Set([0, 400, 404, 413, 415, 422]);

/** "blind": this model takes no pictures; "refused": the service did not like these ones; "" something else. */
export function aboutImages(err) {
  const text = String(err?.message || "");
  if (!ASKED.has(err?.status || 0) || !/image|vision|multi-?modal/i.test(text)) return "";
  if (THIS_PICTURE.test(text)) return "refused";
  return CANNOT_SEE.test(text) ? "blind" : err.status ? "refused" : "";
}

/** An error that does not name the pictures, but that they often cause: worth one try without them. */
function maybeImages(err) {
  if (err?.category === "auth" || err?.category === "rate_limit" || err?.category === "overloaded") return false;
  return [400, 413, 415, 422, 500, 502, 504].includes(err?.status) || ["stream_truncated", "empty_response", "silent"].includes(err?.code);
}

/** The number in "At most 64 tools are supported per request", or 0. */
export function toolLimit(err) {
  const text = String(err?.message || "");
  if (![0, 400, 413, 422].includes(err?.status || 0) || !/\b(tools|functions)\b/i.test(text)) return 0;
  const m = /(?:at most|maximum(?: (?:number|length|of|is|allowed))*|max(?:imum)?\.?(?: of)?|up to|limit(?: (?:of|is))*|no more than|more than)\D{0,40}?(\d{1,4})/i.exec(text) || /(\d{1,4})\s+(?:tools|functions)\b[^.]{0,40}(?:max|limit|allowed|supported)/i.exec(text);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 2000 ? n : 0;
}

// ------------------------------------------------------------------ pictures as text

/** Width and height of a PNG or JPEG in base64, or null. */
export function imageSize(data) {
  try {
    const s = atob(String(data).slice(0, 65536));
    const at = (i) => s.charCodeAt(i);
    const u16 = (i) => at(i) * 256 + at(i + 1);
    if (s.startsWith("\x89PNG")) return { w: u16(18), h: u16(22) };
    if (at(0) === 0xff && at(1) === 0xd8) {
      for (let i = 2; i + 9 < s.length && at(i) === 0xff; i += 2 + u16(i + 2)) if (at(i + 1) >= 0xc0 && at(i + 1) <= 0xc3) return { w: u16(i + 7), h: u16(i + 5) };
    }
  } catch {
    /* not base64 */
  }
  return null;
}

const LOOK = /^(describe_page|describe_selection|(scene|proto|world|slides|sheet|board)_describe|office_read_document|check_app|read_file)$/;

const words = (text) => ({ type: "text", text });
const isImage = (b) => b?.type === "image";
const hasImage = (b) => isImage(b) || (b?.type === "tool_result" && Array.isArray(b.content) && b.content.some(isImage));
const count = (content) => (Array.isArray(content) ? content.reduce((n, b) => n + (isImage(b) ? 1 : b?.type === "tool_result" && Array.isArray(b.content) ? b.content.filter(isImage).length : 0), 0) : 0);
export const countImages = (messages) => (messages || []).reduce((n, m) => n + count(m.content), 0);

/** Copies the messages; `swap(image, inTool, message)` returns what stands in for a picture. */
function mapImages(messages, swap) {
  return messages.map((m, i) => {
    if (!Array.isArray(m.content) || !m.content.some(hasImage)) return m;
    const one = (b, inTool) => (isImage(b) ? swap(b, inTool, i) : b);
    return { ...m, content: m.content.map((b) => (b.type === "tool_result" && hasImage(b) ? { ...b, content: b.content.map((x) => one(x, true)) } : one(b, false))) };
  });
}

/** What tells one picture from another, without keeping it. */
const idOf = (b) => `${b.data?.length}:${String(b.data).slice(0, 40)}:${String(b.data).slice(-40)}`;
function pictures(messages) {
  const out = new Set();
  const add = (b) => (isImage(b) ? out.add(idOf(b)) : b?.type === "tool_result" && Array.isArray(b.content) && b.content.forEach(add));
  for (const m of messages || []) if (Array.isArray(m.content)) m.content.forEach(add);
  return [...out];
}
const swapImages = (messages, bad) => mapImages(messages, (b, inTool) => bad(b) ? words(`[A picture was here, but the AI service did not take it.${inTool ? "" : " Do not guess what it shows; when it matters, ask the user."}]`) : b);

/** Pictures no service takes: another format than these four, no data, more than about 15 MB. Old chats can hold some. */
const FORMATS = /^image\/(png|jpe?g|webp|gif)$/i;
const unusable = (b) => !FORMATS.test(b.mime || "image/png") || !b.data || b.data.length > 20_000_000;

/** Every picture as a sentence with what is known about it. */
export function withoutImages(messages, tools = []) {
  const look = tools.map((x) => x.name).filter((n) => LOOK.test(n)).slice(0, 4);
  return mapImages(messages, (b, inTool) => {
    const size = imageSize(b.data);
    const facts = [size ? `${size.w}×${size.h} px` : "", b.mime || "", b.data ? `${Math.max(1, Math.round((b.data.length * 3) / 4096))} KB` : ""].filter(Boolean).join(", ");
    const help = inTool ? `Read the document with ${look.length ? look.join(" or ") : "a describe or read tool"} instead, and take no more screenshots.` : "Do not guess what it shows; when it matters, ask the user to describe it.";
    return words(`[A picture is here${facts ? ` (${facts})` : ""}, but you cannot see pictures. ${help}]`);
  });
}

/** Leaves out old pictures. Those of the newest message with pictures always stay. */
export function recentImages(messages, keep = KEEP) {
  const total = countImages(messages);
  if (total <= keep) return messages;
  let drop = Math.ceil((total - keep) / DROP) * DROP;
  const last = messages.findLastIndex((m) => count(m.content));
  return mapImages(messages, (b, inTool, i) => (i !== last && drop-- > 0 ? words(`[An earlier picture was left out.${inTool ? " Look again when you need it." : ""}]`) : b));
}

// ------------------------------------------------------------------ the provider

/** The events of `make(signal)`; after `ms` without one the request is given up as lost. */
async function* watched(make, outer, ms) {
  if (!ms) return yield* make(outer);
  const ctl = new AbortController();
  const both = combineSignals([outer, ctl.signal]);
  const it = make(both.signal)[Symbol.asyncIterator]();
  let timer;
  let ended = false;
  try {
    for (;;) {
      const quiet = new Promise((_, no) => {
        timer = setTimeout(() => no(new ProviderError(`No sign of life for ${Math.round(ms / 1000)} seconds.`, { code: "silent", retryable: true, category: "timeout", fallbackWorthy: true })), ms);
      });
      const next = it.next();
      next.catch(() => {}); // when the clock wins, nobody else listens
      const r = await Promise.race([next, quiet]).finally(() => clearTimeout(timer));
      if (r.done) return void (ended = true);
      yield r.value;
    }
  } finally {
    if (!ended) ctl.abort();
    both.dispose();
  }
}

const saysNothing = (ev) => ev.type === "done" && ev.stopReason !== "max_tokens" && !toBlocks(ev.message?.content).some((b) => b.type === "tool_use" || (b.type === "text" && b.text?.trim()));

export function withLimits(provider, limits, id, { silence = SILENCE, silenceImages = Math.min(silence, SILENCE_IMAGES) } = {}) {
  const key = (model) => `${id}/${model}`;
  const stream = provider.stream.bind(provider);
  const list = provider.listModels?.bind(provider);
  if (list) {
    provider.listModels = async (o) => {
      const models = await list(o);
      for (const m of models || []) if (typeof m?.vision === "boolean") limits.listed.set(key(m.id), m.vision);
      return models;
    };
  }
  provider.sees = (model) => limits.sees(key(model));
  provider.stream = async function* (request, o = {}) {
    const k = key(request.model);
    const all = countImages(request.messages);
    const usable = all ? swapImages(request.messages, unusable) : request.messages;
    const kept = all ? recentImages(swapImages(usable, (b) => limits.bad(k, idOf(b)) > 1)) : request.messages;
    const ids = pictures(kept); // what this request really shows
    let strip = countImages(usable) && limits.sees(k) === false ? "images" : "";
    let tell = strip || (all && countImages(recentImages(request.messages)) > countImages(kept) ? "refused" : "");
    let max = limits.maxTools(k);
    let first = null; // the error of the try with pictures, while the one without them runs
    for (let tries = 0; ; tries++) {
      const messages = strip === "images" ? withoutImages(usable, request.tools) : strip ? swapImages(usable, () => true) : kept;
      const req = { ...request, messages };
      const withPictures = !strip && ids.length > 0;
      const known = limits.saw.has(k);
      if (request.tools?.length > max) req.tools = request.tools.slice(0, max);
      let shown = false;
      const t0 = Date.now();
      try {
        if (tell) yield { type: "model_limit", what: tell, model: request.model, n: all };
        tell = "";
        if (req.tools !== request.tools) yield { type: "model_limit", what: "tools", model: request.model, n: max };
        for await (const ev of watched((signal) => stream(req, { ...o, signal }), o.signal, withPictures && !known ? silenceImages : silence)) {
          if (withPictures && !known && saysNothing(ev)) throw new ProviderError("The model sent an empty answer.", { code: "empty_response", retryable: true, category: "empty", fallbackWorthy: true });
          if (["text", "tool_call", "tool_call_start"].includes(ev.type)) shown = true;
          if (ev.type === "done" && !saysNothing(ev)) {
            if (withPictures) limits.saw.add(k), limits.clear(k, ids);
            else if (first) limits.blame(k, ids, 2); // without the pictures it works
          }
          yield ev;
        }
        return;
      } catch (err) {
        if (isAbortError(err) || o.signal?.aborted) {
          // the person gave up waiting: Continue must not end in the same silence
          if (withPictures && !shown && Date.now() - t0 > STOPPED) limits.blame(k, ids, 2);
          throw isAbortError(err) ? err : abortError(o.signal);
        }
        if (shown || tries >= 3) {
          if (withPictures && !known && maybeImages(err)) limits.blame(k, ids); // broke off twice: the next try goes without them
          throw err;
        }
        const m = toolLimit(err);
        if (m && m < (req.tools?.length || 0)) {
          limits.learn(k, { tools: m });
          max = m;
          continue;
        }
        if (!withPictures) {
          if (!strip || first) limits.clear(k, pictures(usable)); // it was not the pictures
          if (!first) throw err;
          throw err.retryable ? err : first;
        }
        const why = aboutImages(err);
        if (!why && !maybeImages(err)) throw err;
        if (!why && err.status >= 500) {
          // a service that stumbles is asked again with the pictures first (ai/agent.js)
          limits.blame(k, ids);
          if (limits.bad(k, ids[0]) < 2) throw err;
        }
        if (why === "blind") limits.blind(k, request.model);
        else first = err;
        strip = tell = why === "blind" ? "images" : "refused";
      }
    }
  };
  return provider;
}

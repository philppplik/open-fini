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
//   thinking the model did not take the thinking setting, so the request went without it
//
// `reasoning: { perModel: true }` in a request stands for what the person chose for the model that answers (vibe/thinking.js):
// a fallback model gets its own setting, never that of another one.
//
// Invariants: only the REQUEST changes, the messages of the chat are never touched. A failed request is repeated once per
// limit, and only when nothing of the answer was shown yet.
import { toBlocks } from "./util.js";

const WEEK = 7 * 24 * 3600 * 1000;
const KEEP = 6; // pictures of earlier messages that are sent again and again; dropped in threes, so that prompt caches stay valid
const DROP = 3;

export class ModelLimits {
  constructor(saved = {}, { now = () => Date.now(), onChange = () => {} } = {}) {
    this.now = now;
    this.onChange = onChange;
    this.learned = saved && typeof saved === "object" ? { ...saved } : {}; // key -> { blind?: time, tools?: [n, time] }
    this.listed = new Map(); // key -> vision, from a model list
    this.refused = new Set(); // "key effort" that a service did not take, until the app is closed
  }
  #fresh = (at) => Number.isFinite(at) && this.now() - at < WEEK;
  sees(key) {
    return this.#fresh(this.learned[key]?.blind) ? false : this.listed.get(key);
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

/** The number in "At most 64 tools are supported per request", or 0. */
export function toolLimit(err) {
  const text = String(err?.message || "");
  if (![0, 400, 413, 422].includes(err?.status || 0) || !/\b(tools|functions)\b/i.test(text)) return 0;
  const m = /(?:at most|maximum(?: (?:number|length|of|is|allowed))*|max(?:imum)?\.?(?: of)?|up to|limit(?: (?:of|is))*|no more than|more than)\D{0,40}?(\d{1,4})/i.exec(text) || /(\d{1,4})\s+(?:tools|functions)\b[^.]{0,40}(?:max|limit|allowed|supported)/i.exec(text);
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 2000 ? n : 0;
}

/** The service refused the thinking setting, not the request. */
export const aboutThinking = (err) => [400, 422].includes(err?.status || 0) && /reasoning|thinking|\beffort\b/i.test(String(err?.message || "")) && !/signature|prefix|thinking block/i.test(String(err?.message || ""));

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

export function withLimits(provider, limits, id, { effortFor = () => undefined, onList = () => {} } = {}) {
  const key = (model) => `${id}/${model}`;
  const stream = provider.stream.bind(provider);
  const list = provider.listModels?.bind(provider);
  if (list) {
    provider.listModels = async (o) => {
      const models = await list(o);
      for (const m of models || []) if (typeof m?.vision === "boolean") limits.listed.set(key(m.id), m.vision);
      onList(models || []);
      return models;
    };
  }
  provider.sees = (model) => limits.sees(key(model));
  provider.stream = async function* (request, o) {
    const k = key(request.model);
    const images = countImages(request.messages);
    let strip = images > 0 && limits.sees(k) === false ? "images" : "";
    let max = limits.maxTools(k);
    let reasoning = request.reasoning?.perModel ? await effortFor(request.model) : request.reasoning;
    const setting = `${k} ${reasoning?.effort}`;
    if (limits.refused.has(setting)) reasoning = undefined;
    for (let tries = 0; ; tries++) {
      const req = { ...request, reasoning };
      if (images) req.messages = strip ? withoutImages(request.messages, request.tools) : recentImages(request.messages);
      if (request.tools?.length > max) req.tools = request.tools.slice(0, max);
      let shown = false;
      try {
        if (strip) yield { type: "model_limit", what: strip, model: request.model, n: images };
        if (req.tools !== request.tools) yield { type: "model_limit", what: "tools", model: request.model, n: max };
        for await (const ev of stream(req, o)) {
          shown = true;
          yield ev;
        }
        return;
      } catch (err) {
        if (shown || tries >= 3) throw err;
        const n = toolLimit(err);
        if (n && n < (req.tools?.length || 0)) {
          limits.learn(k, { tools: n });
          max = n;
          continue;
        }
        if (reasoning && aboutThinking(err)) {
          reasoning = undefined;
          limits.refused.add(setting);
          yield { type: "model_limit", what: "thinking", model: request.model };
          continue;
        }
        const why = images && !strip ? aboutImages(err) : "";
        if (!why) throw err;
        if (why === "blind") limits.learn(k, { blind: true });
        strip = why === "blind" ? "images" : "refused";
      }
    }
  };
  return provider;
}

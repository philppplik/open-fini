// What a person can set about the thinking of a model. Pure (no DOM, no storage).
//
//   facts = { levels, off, standard } or null (nothing can be set)
//     levels    values the model accepts, weakest first; ["on"] when there is only a switch
//     off       true when thinking can be turned off
//     standard  what happens when nothing is sent: "off", or "auto" (the model decides)
//
//   knownThinking({ preset, kind, baseUrl }, model)   from tables; undefined = ask the service
//   reportedThinking(entry)                           from an entry of a model list (OpenRouter); undefined = it says nothing
//   thinkingOptions(facts), thinkingChoice(facts, saved, old), thinkingEffort(facts, value)
//
// What is not known is not offered: a wrong value makes a service refuse the whole request.

export const LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];
const LMH = ["low", "medium", "high"];
const facts = (levels, { off = false, standard = "auto" } = {}) => ({ levels, off, standard });
const base = (model) => String(model || "").toLowerCase().split("/").pop();

/**
 * How the Messages API wants thinking for a Claude model; null = it has none.
 * style: "adaptive" (effort) or "budget" (tokens); stop: the `thinking.type` that turns it off, "" = leave it out, null = always on.
 * @returns {{style:"adaptive"|"budget", stop:string|null, levels:string[], temperature:boolean}|null}
 */
export function claudeThinking(model) {
  const id = base(model);
  if (/claude-3-7-sonnet/.test(id)) return { style: "budget", stop: "", levels: LMH, temperature: true };
  const m = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:[-.](\d{1,2}))?(?!\d)/.exec(id);
  if (!m) return null;
  const family = m[1];
  const v = Number(m[2]) * 100 + Number(m[3] || 0); // 4.6 -> 406
  if (v < 400) return null;
  if (family !== "fable" && family !== "mythos" && v < 406) return { style: "budget", stop: "", levels: LMH, temperature: true };
  if (v < 407) return { style: "adaptive", stop: "", levels: [...LMH, "max"], temperature: true };
  const stop = { opus: v < 500 ? "" : v === 500 ? "disabled" : null, sonnet: v === 500 ? "disabled" : v === 505 ? "between_tools" : null, haiku: v === 505 ? "disabled" : null }[family] ?? null;
  return { style: "adaptive", stop, levels: [...LMH, "xhigh", "max"], temperature: false };
}

function claudeFacts(model) {
  const c = claudeThinking(model);
  return c && facts(c.levels, { off: c.stop !== null, standard: c.stop === "" ? "off" : "auto" });
}

function openAIFacts(model) {
  const id = base(model).replace(/-\d{4}-\d{2}-\d{2}$/, "");
  if (/chat|-pro|audio|realtime|image|search|transcribe|tts|research/.test(id)) return null;
  if (/^(o1|o3|o3-mini|o4-mini)$/.test(id)) return facts(LMH);
  if (/^gpt-5(-mini|-nano)?$/.test(id)) return facts(["minimal", ...LMH]);
  if (/^gpt-5(\.\d+)?-codex/.test(id)) return facts(LMH);
  if (/^gpt-5\.[124](-mini|-nano)?$/.test(id)) return facts(LMH, { off: true, standard: "off" });
  if (/^gpt-5\.5(-mini|-nano)?$/.test(id)) return facts(LMH, { off: true });
  if (/^gpt-(5\.[6-9]|6)/.test(id)) return facts(LMH);
  return null;
}

function geminiFacts(model) {
  const id = base(model);
  if (/image|tts|live|audio|embedding/.test(id)) return null;
  if (/^gemini-2\.5-flash/.test(id)) return facts(LMH, { off: true });
  return /^gemini-(2\.5-pro|3(\.\d+)?-flash)/.test(id) ? facts(LMH) : null;
}

/** Thinking of a model of a known service. `undefined`: this service can be asked. */
export function knownThinking({ preset, kind, baseUrl = "" } = {}, model) {
  let host = "";
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    /* no address: the presets below know */
  }
  const at = (h) => host === h || host.endsWith(`.${h}`);
  if (preset === "openfini-local") return /^(qwen3|gemma-4)/.test(base(model)) ? facts(["on"], { off: true, standard: "off" }) : null;
  if (kind === "anthropic") return claudeFacts(model);
  if (kind === "openai-responses" || at("api.openai.com")) return openAIFacts(model);
  if (kind === "opencode-server" || kind === "mock") return null;
  if (at("generativelanguage.googleapis.com")) return geminiFacts(model);
  if (at("x.ai")) return /^grok-3-mini/.test(base(model)) ? facts(["low", "high"]) : null;
  if (at("groq.com") || at("together.xyz") || at("together.ai")) return /^gpt-oss-\d+b$/.test(base(model)) ? facts(LMH) : null;
  if (at("deepseek.com") || at("mistral.ai")) return null;
  return undefined;
}

/** What a model list says (OpenRouter: `reasoning` and `supported_parameters`). */
export function reportedThinking(m) {
  const r = m?.reasoning;
  if (r && typeof r === "object") {
    const off = r.mandatory !== true;
    const all = r.supported_efforts === null ? LEVELS : Array.isArray(r.supported_efforts) ? LEVELS.filter((x) => r.supported_efforts.includes(x)) : off ? ["on"] : [];
    return all.length ? facts(all, { off, standard: off && r.default_enabled === false ? "off" : "auto" }) : null;
  }
  if (Array.isArray(m?.supported_parameters)) return m.supported_parameters.includes("reasoning") ? facts(LMH) : null;
  return undefined;
}

/** Ollama: `thinking.values` of /api/show, or only the capability. */
export function ollamaThinking(show, model = "") {
  const v = show?.thinking?.values;
  if (Array.isArray(v)) {
    const levels = LEVELS.filter((x) => v.includes(x));
    const all = levels.length ? levels : v.includes(true) && v.includes(false) ? ["on"] : [];
    return all.length ? facts(all, { off: v.includes(false), standard: show.thinking.default === false ? "off" : "auto" }) : null;
  }
  return /gpt-oss/i.test(model) ? facts(LMH) : facts(["on"], { off: true });
}

// ------------------------------------------------------------------ the choice

/** What a menu offers, the standard first. */
export const thinkingOptions = (f) => (f ? [f.standard, ...(f.off && f.standard !== "off" ? ["off"] : []), ...f.levels] : []);

/** The value that counts: the one saved for this model, else the setting of earlier versions, else the standard. */
export function thinkingChoice(f, saved, old) {
  if (!f) return null;
  const options = thinkingOptions(f);
  if (options.includes(saved)) return saved;
  if (LMH.includes(old)) return options.includes(old) ? old : options.includes("on") ? "on" : f.standard;
  return f.standard;
}

/** What goes into the request: undefined = nothing. */
export const thinkingEffort = (f, value) => (f && value && value !== f.standard && thinkingOptions(f).includes(value) ? { effort: value } : undefined);

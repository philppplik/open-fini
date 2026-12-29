// What a refusal of an AI service means, and how fast the models answered on this device. No DOM.
//   limitOf(error) → "day" | "minute" | "busy"       which limit an HTTP 429 speaks about
//   isFree(model)                                    a free variant of a hosted model ("name:free")
//   noteSpeed(providerId, model, timing)             after every request (event "timing" of ai/agent.js)
//   speedOf(providerId, model) → { seconds, limited } | null     limited: refused within the last ten minutes
//   sameModel(a, b)                                  the same model under the names of two services
// Only names, times and counts are kept, in this browser.
const KEY = "openfini.vibe.speed";
const MAX = 40;
const RECENT = 10 * 60_000;

export const isFree = (model) => /:free$/i.test(String(model || ""));

export function limitOf(error) {
  const s = String(error || "");
  if (/per[-_ ]?day|daily|requests? (for )?today/i.test(s)) return "day";
  if (/per[-_ ]?min/i.test(s)) return "minute";
  return "busy";
}

const bare = (id) => String(id || "").toLowerCase().replace(/:[\w.-]+$/, "").split("/").pop();
export const sameModel = (a, b) => !!bare(a) && bare(a) === bare(b);

const keyOf = (providerId, model) => `${providerId || ""} ${model}`;
const read = () => {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(KEY) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
};

export function noteSpeed(providerId, model, { first = 0, rest = 0, limited = 0, ok = true }, at = Date.now()) {
  const all = read();
  const key = keyOf(providerId, model);
  const old = all[key] || {};
  const ms = first + rest;
  all[key] = { ms: ok ? Math.round(old.ms ? old.ms * 0.7 + ms * 0.3 : ms) : old.ms || 0, at, limitedAt: limited ? at : old.limitedAt || 0 };
  const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, MAX);
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* no storage: then there is no suggestion */
  }
}

export function speedOf(providerId, model, at = Date.now()) {
  const x = read()[keyOf(providerId, model)];
  return x?.ms > 0 ? { seconds: Math.max(1, Math.round(x.ms / 1000)), limited: at - (x.limitedAt || 0) < RECENT } : null;
}

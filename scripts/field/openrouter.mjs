// Free models of OpenRouter with a key made only for the field research. Before every run: every price in the model list is
// zero, and enough of the day's requests is left for the person's own use. Sources: openrouter.ai/docs ▸ Limits, API keys.
import { execFileSync } from "node:child_process";

export const OPENROUTER = "https://openrouter.ai/api/v1";
export const KEY_NAME = "OPENROUTER_FIELD_KEY";
export const KEEP = 0.3; // share of the day's requests that stays for the person
const RUN = 12; // requests a run needs at least to say something

/** Stops the whole round, not one run: tomorrow, another model, another key. */
export class Stop extends Error {}

/** The key from the environment, on Windows also from the variable of the user when this terminal is older. Never printed. */
export function takeKey(name = KEY_NAME) {
  let key = process.env[name]?.trim() || "";
  delete process.env[name]; // the browser and the document servers that we start must not inherit it
  if (!key && process.platform === "win32" && /^\w+$/.test(name)) key = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Environment]::GetEnvironmentVariable('${name}','User')`], { encoding: "utf8", windowsHide: true }).trim();
  if (!key) throw new Stop(`There is no key in the environment variable ${name}.`);
  return key;
}

/** Throws unless every price of the model is zero. `list`: the model list of the server. */
export function mustBeFree(list, id) {
  const m = (list?.data || []).find((x) => x.id === id);
  if (!m) throw new Stop(`“${id}” is not in the model list of the server.`);
  const prices = Object.entries(m.pricing || {}).flatMap(([k, v]) => (v && typeof v === "object" ? Object.entries(v).map(([a, b]) => [`${k}.${a}`, b]) : [[k, v]]));
  const known = ["prompt", "completion"].every((k) => m.pricing?.[k] != null);
  const paid = prices.filter(([, v]) => v != null && !(Number(v) === 0));
  if (!known || paid.length) throw new Stop(`“${id}” is not free: ${paid.map(([k, v]) => `${k} ${v}`).join(", ") || "its price is not stated"}. Nothing was sent.`);
  if (m.supported_parameters && !m.supported_parameters.includes("tools")) throw new Stop(`“${id}” cannot call tools. Nothing was sent.`);
  return { id: m.id, version: m.canonical_slug || m.id, context: m.context_length ?? null, prices: Object.fromEntries(prices) };
}

/** How many requests of today we may still use: { left, limit, used }. */
export function allowance(info, keep = KEEP) {
  const d = info?.data?.free_model_daily_requests;
  if (!Number.isFinite(d?.limit) || !Number.isFinite(d?.remaining)) throw new Stop("The server does not say how many free requests are left today. Nothing was sent.");
  return { left: Math.floor(d.remaining - d.limit * keep), limit: d.limit, used: d.used ?? d.limit - d.remaining };
}

/** Watches one round: prices and what is left of the day. */
export function freeOnly({ base = OPENROUTER, key, model, keep = KEEP }) {
  const get = async (path) => {
    const res = await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${key}` }, redirect: "error", signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Stop(`${path} answered ${res.status}. Nothing was sent to a model.`);
    return res.json();
  };
  let left = 0;
  return {
    model: null,
    /** Before a run. */
    async start() {
      this.model = mustBeFree(await get("/models"), model);
      const a = allowance(await get("/key"), keep);
      left = a.left;
      if (left < RUN) throw new Stop(`Enough for today: ${a.used} of ${a.limit} free requests are used, and ${Math.round(keep * 100)} % stay for you. The day starts again at midnight UTC.`);
      return a;
    },
    /** Before each request; every fifth time it asks again, because the person uses the same daily requests. */
    async next(n) {
      if (n && n % 5 === 0) left = allowance(await get("/key"), keep).left;
      if (left-- <= 0) throw new Stop("The share of today's free requests is used up.");
    },
    /** After each answer. */
    paid(usage) {
      if (Number(usage?.cost) > 0) throw new Stop(`The server charged ${usage.cost}. The round was stopped at once.`);
    },
  };
}

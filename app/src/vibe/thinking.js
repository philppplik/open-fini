// The thinking setting of each model: whether there is one (ai/thinking.js), what was chosen, and what a request carries.
// Known services are answered from tables. Others (OpenRouter, Ollama, own addresses) are asked once a week, the first time a
// model is used; until then nothing is shown and nothing is sent. Emits "change" on the hub's `thinking` when an answer is in.
import { Emitter } from "../core/util.js";
import { kvGet, kvSet } from "../core/storage.js";
import { vibeStore } from "./store.js";
import { knownThinking, thinkingChoice, thinkingEffort } from "../ai/thinking.js";

const KEY = "vibe.modelThinking"; // "<provider id>/<model>" -> [facts or null, time]
const WEEK = 7 * 24 * 3600 * 1000;
const AGAIN = 60 * 1000; // after a failure
const KEEP = 60; // models that are remembered

export class Thinking extends Emitter {
  constructor(hub) {
    super();
    this.hub = hub;
    this.asked = {};
    this.lists = new Map(); // what the model lists of this session said
    this.tried = new Map(); // key -> time of the last question
    this.ready = kvGet(KEY).catch(() => null).then((saved) => {
      this.asked = { ...(saved && typeof saved === "object" ? saved : {}), ...this.asked };
      this.emit("change");
    });
  }

  /** What can be set: facts, null (nothing), or undefined while nobody knows. Never waits; asks the service when `ask` is set. */
  facts(id, model, { ask = false } = {}) {
    const rec = id && id !== "demo" ? vibeStore.provider(id) : null;
    if (!rec || !model) return null;
    const known = knownThinking(rec, model);
    if (known !== undefined) return known;
    const key = `${id}/${model}`;
    if (this.lists.has(key)) return this.lists.get(key);
    const e = this.asked[key];
    if (ask && !(e && Date.now() - e[1] < WEEK)) void this.#ask(id, model, key);
    return e?.[0];
  }

  /** The value that counts for a model: "auto", "off", "on" or a level; null when there is nothing to set. */
  choice(id, model) {
    const s = vibeStore.settings;
    return thinkingChoice(this.facts(id, model), s.thinking?.[`${id}/${model}`], s.reasoning);
  }
  choose(id, model, value) {
    return vibeStore.saveSettings({ thinking: { ...vibeStore.settings.thinking, [`${id}/${model}`]: value } });
  }
  async effortFor(id, model) {
    await this.ready;
    return thinkingEffort(this.facts(id, model), this.choice(id, model));
  }

  /** A model list came in, for whatever reason. */
  listed(id, models) {
    for (const m of models) if (m.think !== undefined) this.lists.set(`${id}/${m.id}`, m.think);
  }

  async #ask(id, model, key) {
    if (Date.now() - (this.tried.get(key) || 0) < AGAIN || !this.hub.app.prefs.aiEnabled) return;
    this.tried.set(key, Date.now());
    try {
      const provider = await this.hub.providerFor(id);
      let think;
      if (provider.capabilitiesOf) {
        const caps = await provider.capabilitiesOf(model);
        if (caps.thinking === undefined) return; // Ollama did not answer
        think = caps.think;
      } else think = (await provider.listModels()).find((m) => m.id === model)?.think;
      this.asked[key] = [think ?? null, Date.now()];
      const all = Object.entries(this.asked).sort((a, b) => b[1][1] - a[1][1]).slice(0, KEEP);
      this.asked = Object.fromEntries(all);
      await kvSet(KEY, this.asked);
    } catch {
      return; // offline, locked or no model list: the next time asks again
    }
    this.emit("change");
  }
}

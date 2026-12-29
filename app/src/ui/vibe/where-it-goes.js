// Where the words of a chat go, in one short sentence: under the message box and in the status bar. It follows the model
// that is chosen, because "stays on this device" is only true without a service (docs/vibe-studio.md).
//
//   whereItGoes(session) → string
import { t } from "../../i18n/index.js";
import { resolveRoute } from "../../ai/index.js";
import { vibeStore } from "../../vibe/store.js";

const HERE = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])([:/]|$)/i;
/** Local programs can pass on to a service: Ollama marks such models with "cloud". */
const PASSED_ON = /[:-]cloud$/i;

export function whereItGoes(session) {
  const s = session?.settings ? session.settings() : vibeStore.settings;
  const own = session?.overrides || {};
  const route = resolveRoute(s, { useFallback: own.fallback !== false, primary: own.model ? { providerId: own.activeProvider ?? null, model: own.model } : undefined });
  const services = new Set();
  const programs = new Set();
  for (const { providerId, model } of route.targets) {
    if (!providerId || providerId === "demo") continue;
    const p = vibeStore.provider(providerId);
    const name = t(p?.label || "Provider");
    if (p?.preset === "openfini-local") continue;
    if (HERE.test(p?.baseUrl || "") && !PASSED_ON.test(model || "")) programs.add(name);
    else services.add(name);
  }
  if (services.size) return t("What you send goes to {provider}.", { provider: [...services].slice(0, 3).join(", ") });
  if (programs.size) return t("What you send goes to {provider} on this device.", { provider: [...programs].join(", ") });
  return t("What you send stays on this device.");
}

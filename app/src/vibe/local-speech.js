// Speech recognition on this device: the model OpenFini downloads and runs itself (src-tauri/src/inference/speech.rs,
// docs/local-models.md). Desktop app only; loaded on demand.
//
//   localSpeech({ fresh }) → Promise<{ model, engine, installed, partial, need } | null>   null: not possible on this computer.
//                            Also adds the engine to the registry (platform/engines.js) or takes it out again.
//   prepare()              starts the engine, so that the first sentence does not wait for it
//   transcribe(pcm, { lang, signal }) → Promise<{ text }>    16 kHz mono; "" when nobody spoke
//   speechError(raw) → Error with `code` (the codes of localError in ai/local.js)
//   toPcm16(samples) → Uint8Array      (pure)
import { t } from "../i18n/index.js";
import { engines } from "../platform/engines.js";
import { bytesToBase64 } from "../platform/native-net.js";
import { localError } from "../ai/local.js";

export const ENGINE_ID = "device";
const core = () => globalThis.window?.__TAURI__?.core;
let known = null;
let off = null;

export function toPcm16(samples) {
  const out = new DataView(new ArrayBuffer(samples.length * 2));
  samples.forEach((v, i) => out.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true));
  return new Uint8Array(out.buffer);
}

export function speechError(raw) {
  const { code, message } = localError(raw);
  if (code === "NOT_INSTALLED") known = null; // deleted meanwhile
  return Object.assign(new Error(message), { code });
}

async function look() {
  if (!core()?.invoke) return null;
  let s;
  try {
    s = await core().invoke("local_ai_state");
  } catch {
    return null;
  }
  const model = s.speech?.models?.[0];
  if (!model || !s.engine) return null;
  const here = model.installed && s.engine.installed;
  return { model, engine: s.engine, installed: here, partial: model.partial, need: (s.engine.installed ? 0 : s.engine.size) + model.size - (model.partial || 0) };
}

export async function localSpeech({ fresh = false } = {}) {
  if (fresh) known = null;
  const mine = (known ||= look());
  const s = await mine;
  if (s?.installed && !off) off = engines.register("stt", { id: ENGINE_ID, label: s.model.name, local: true, prepare, transcribe });
  else if (!s?.installed && off) off = void off();
  return s;
}

async function hear(pcm, lang, signal) {
  const s = await localSpeech();
  if (!s?.installed) throw speechError("NOT_INSTALLED");
  const code = String(lang || document.documentElement.lang || "en").toLowerCase().split(/[-_]/)[0];
  if (!s.model.languages.includes(code)) throw Object.assign(new Error(t("Speech recognition on this device understands German and English.")), { code: "language-not-supported" });
  signal?.throwIfAborted();
  const job = `hear-${crypto.randomUUID()}`;
  const cancel = () => core().invoke("net_cancel", { job }).catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await core().invoke("local_ai_hear", { modelId: s.model.id, lang: code, pcm, job });
  } catch (e) {
    throw speechError(e);
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export const prepare = ({ lang, signal } = {}) => hear("", lang, signal);
export const transcribe = async (pcm, { lang, signal } = {}) => ({ text: await hear(bytesToBase64(toPcm16(pcm)), lang, signal) });

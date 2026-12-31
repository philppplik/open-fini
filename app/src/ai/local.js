// "Private AI on this device": the models OpenFini downloads and runs itself with llama.cpp (docs/local-models.md,
// src-tauri/src/inference.rs). Loaded on demand. Works in the desktop app only.
//
//   createLocalProvider({ core, onStart })     a normal provider: chat, tools, streaming; contextOf(model) in tokens
//   planFor(tools, context, tokens, groups, extra)    which tools and how much history fit into a small context
//   verdict(model, device), recommend(state)   what fits this computer
//   keepGraphics(graphics, processor)          which of two measured speeds wins
//   localError(raw)                            codes of the native side as sentences
import { createOpenAIProvider } from "./providers/openai.js";
import { nativeFetch, tauriCore } from "./ollama-transport.js";
import { advertisedTools } from "../vibe/script-lib.js";
import { t } from "../i18n/index.js";

export const LOCAL_PRESET = "openfini-local";
/** Only marks the connection as "on this device"; requests go through the app, never to this address. */
export const LOCAL_BASE = "http://127.0.0.1/openfini";
const MARGIN = 600 * 2 ** 20;
const USEFUL_CONTEXT = 8192;

export const gb = (n) => (n / 1e9).toLocaleString(globalThis.document?.documentElement?.lang || undefined, { maximumFractionDigits: n < 1e9 ? 2 : 1 });

/** Memory a model needs with the smallest useful context. */
export const memoryNeed = (m) => m.size + m.kvFixedBytes + m.kvBytesPerToken * USEFUL_CONTEXT + MARGIN;

const cardMemory = (d) => Math.max(0, ...(d.gpus || []).map((g) => g.memory || 0));

/** "good", "tight" or "no": by the memory of the computer, not by what is free at the moment. */
export function verdict(m, device, { processor = false } = {}) {
  const need = memoryNeed(m);
  if (!processor && need <= cardMemory(device) * 0.9) return "good";
  if (need <= device.memory * 0.45) return "good";
  return need <= device.memory * 0.75 ? "tight" : "no";
}

/** The chat model to offer first: the largest that fits well with a fast graphics chip, else the small one. */
export function recommend({ models, device, processor }) {
  const chat = models.filter((m) => m.purpose !== "code");
  const fast = !processor && (device.unified || cardMemory(device) >= 4e9);
  const good = chat.filter((m) => verdict(m, device, { processor }) === "good").sort((a, b) => b.size - a.size);
  if (fast && good.length) return good[0].id;
  const small = chat.find((m) => m.purpose === "small");
  if (small && verdict(small, device, { processor }) !== "no") return small.id;
  return chat.filter((m) => verdict(m, device, { processor }) !== "no").sort((a, b) => b.size - a.size)[0]?.id || null;
}

/** Turns an error of the native side into { code, message }. */
export function localError(raw) {
  const text = String(raw?.message ?? raw ?? "");
  const [code, a, b] = text.split(":");
  const say = {
    CANCELLED: () => t("Canceled."),
    CONNECTION_LOST: () => t("The connection was lost. Try again: the download continues where it stopped."),
    CHECKSUM: () => t("The downloaded file was not the expected one, so OpenFini deleted it. Try again later."),
    DISK_FULL: () => t("Not enough space on this drive: {need} GB are needed, {free} GB are free. Free some space or choose another folder.", { need: gb(+a), free: gb(+b) }),
    NO_ENGINE: () => t("There is no engine for this kind of computer yet."),
    NOT_INSTALLED: () => t("This model is not on this device. Download it under Settings ▸ Artificial intelligence ▸ Models."),
    LOW_MEMORY: () => t("Not enough free memory for this model: it needs {need} GB, {free} GB are free. Close other programs or pick a smaller model.", { need: gb(+a), free: gb(+b) }),
    ENGINE_MEMORY: () => t("The model did not fit into the memory. Close other programs or pick a smaller model."),
    ENGINE_START: () => t("The model could not be started ({reason}).", { reason: text.slice(13) }),
    ENGINE_BUSY: () => t("Another local model is still answering. Wait until it is done or stop it."),
    ENGINE_ENDED: () => t("The local model stopped unexpectedly. Try again, or pick a smaller model."),
  }[code];
  return { code: say ? code : "ERROR", message: say ? say() : text || t("Unknown error") };
}

const tooLong = () => t("This task is too large for the model on this device. Start a new chat, ask for a smaller step, or pick a larger model.");
/** An answer the provider reports as is and does not repeat. */
const refusal = (message, code) => new Response(JSON.stringify({ error: { message, code, type: "invalid_request_error" } }), { status: 400, headers: { "content-type": "application/json" } });

/** The request as the engine takes it: no pictures (the models see text only), thinking only when it is switched on. */
export function localBody(text) {
  const b = JSON.parse(text);
  for (const m of b.messages || []) {
    if (Array.isArray(m.content)) m.content = m.content.map((p) => (p.type === "image_url" ? { type: "text", text: "(An image is attached. You cannot see images.)" } : p));
  }
  b.chat_template_kwargs = { ...b.chat_template_kwargs, enable_thinking: !!b.reasoning_effort && b.reasoning_effort !== "none" };
  delete b.reasoning_effort;
  return JSON.stringify(b);
}

/** Seconds of starting after which the person is told that it can take longer. */
const SLOW = 8;
export const slowStart = () => t("Still starting. The first start takes longest, sometimes a minute or two; later ones are faster.");

/**
 * A graphics chip that shares the memory with the processor starts slower, so it has to be clearly faster to be kept.
 * @returns {boolean} keep the graphics chip
 */
export const keepGraphics = (graphics, processor) => graphics > processor * 1.2;

/**
 * @param {{core?:object, onStart?:(slow:boolean)=>void, slow?:number}} [o] `onStart(true)` follows when the start takes long;
 *   `core` and `slow` (seconds) are for tests
 */
export function createLocalProvider({ core = tauriCore(), onStart, slow = SLOW } = {}) {
  if (!core) throw new Error(t("Models on this device need the OpenFini desktop app."));
  let starting = false;
  const send = async (_url, init = {}) => {
    const modelId = JSON.parse(init.body).model;
    const body = localBody(init.body);
    let res;
    let timer;
    const event = (m) => {
      clearTimeout(timer);
      starting = m.type === "starting";
      if (!starting || !onStart) return;
      onStart(false);
      timer = setTimeout(() => onStart(true), slow * 1000);
    };
    try {
      res = await nativeFetch(core, init.signal, (job, onEvent) => core.invoke("local_ai_chat", { modelId, body, job, onEvent }).catch((e) => Promise.reject(localError(e))), event);
    } catch (e) {
      if (e.name === "AbortError" || init.signal?.aborted) throw e;
      return refusal(e.message, "local_model");
    } finally {
      clearTimeout(timer);
      starting = false;
    }
    if (res.ok) return res;
    const text = await res.text();
    if (/exceed_context_size|exceeds the available context/.test(text)) return refusal(tooLong(), "context_length_exceeded");
    return new Response(text, { status: res.status, headers: { "content-type": "application/json" } });
  };
  const state = () => core.invoke("local_ai_state");
  const p = createOpenAIProvider({ baseUrl: LOCAL_BASE, name: "local", fetch: send });
  return Object.assign(p, {
    capabilities: { embeddings: false, images: false },
    generateImage: undefined,
    embed: undefined,
    listModels: async () => (await state()).models.filter((m) => m.installed).map((m) => ({ id: m.id, name: m.name, context: m.context || undefined, vision: false })),
    contextOf: async (id) => (await state()).models.find((m) => m.id === id)?.context || USEFUL_CONTEXT,
    /** The engine says that it starts a model only after a request has come. */
    isLoaded: () => new Promise((r) => setTimeout(() => r(!starting), 1000)),
    /** Writes a fixed number of tokens; resolves with the speed in tokens per second, as the engine measured it. */
    async trial(model, { signal } = {}) {
      const ask = async (n) => {
        const res = await send("", { signal, body: JSON.stringify({ model, stream: false, max_tokens: n, ignore_eos: true, messages: [{ role: "user", content: "Write a few sentences about colors." }] }) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error?.message || `HTTP ${res.status}`);
        return j.timings?.predicted_per_second || 0;
      };
      await ask(4); // the first answer also prepares the device
      return ask(64);
    },
  });
}

// ------------------------------------------------------------------ what fits into a small context

/** Listed first, in this order; the rest of what belongs to the open studio follows while there is room. */
const FIRST = ["find_tools", "call_tool", "get_document_info", "new_document", "ask_user"];
const STUDIO_FIRST = {
  vector: ["list_layers", "add_shape", "add_text", "set_style", "transform_layers", "delete_layers", "align_layers", "describe_page"],
  pixel: ["list_layers", "apply_adjustment", "remove_background", "crop_image", "resize_image", "add_text", "set_style"],
  code: ["list_files", "read_file", "write_file", "edit_file", "create_website", "check_problems"],
  app: ["propose_plan", "create_app", "read_file", "write_file", "edit_file", "check_app", "list_files"],
  document: ["office_read_document", "office_insert_blocks", "office_replace_text", "office_new", "office_find"],
  sheet: ["sheet_describe", "sheet_read_range", "sheet_write_range", "sheet_set_formula", "sheet_format", "sheet_add_chart"],
  slides: ["slides_describe", "slides_add_slide", "slides_set_text", "slides_add_shape", "slides_apply_design"],
  board: ["board_describe", "board_add_shape", "board_add_sticky", "board_add_connector", "board_add_diagram"],
  scene: ["scene_describe", "scene_title", "scene_add_layer", "scene_trim_clip", "scene_delete_clips"],
  proto: ["proto_describe", "proto_create", "proto_write_html", "proto_update", "proto_delete"],
  world: ["world_describe", "world_create", "world_edit", "world_material", "world_light", "world_camera"],
};
STUDIO_FIRST.layout = STUDIO_FIRST.vector;

/**
 * `extra`: characters of instructions besides the short ones, such as those for building an app.
 * @param {{name:string, description?:string, inputSchema?:object}[]} tools
 * @returns {{names:Set<string>, history:number, result:number}} listed tools, tokens for the conversation, characters per tool result
 */
export function planFor(tools, context, tokens, groups, extra = 0) {
  const room = tokens * 0.3 * 3.5; // tool descriptions take about 3.5 characters per token
  const byName = new Map(tools.map((x) => [x.name, x]));
  const names = new Set();
  let used = 0;
  for (const n of new Set([...FIRST, ...(STUDIO_FIRST[context] || STUDIO_FIRST.vector), ...advertisedTools(groups, context)])) {
    const x = byName.get(n);
    if (!x) continue;
    const size = JSON.stringify([x.name, x.description, x.inputSchema]).length + 40;
    if (used + size > room) continue;
    used += size;
    names.add(n);
  }
  // the rest: short instructions, the tools, and a quarter for the answer
  const history = Math.max(1000, Math.floor(tokens * 0.75 - (used + extra) / 3.5 - 900));
  return { names, history, result: Math.max(2000, Math.floor(history * 1.2)) };
}

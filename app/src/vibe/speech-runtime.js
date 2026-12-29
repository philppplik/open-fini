// Speech in the browser and the desktop web view: expressive playback with the Web Speech API (on-device voices by
// default), the system speech recognizer, and recognizers on this device (local-speech.js, or an `stt` engine of an
// extension). Pure parts: speech.js. docs/vibe-voice.md.
import { planSpeech, pickVoice, languageOf, OLD_SPEECH_MODELS, normalizeVoice } from "./speech.js";

const DIR = "speech-models";
const START_MS = 10_000; // a voice that has not begun by then will not begin
let playing = null; // { stop }

// ------------------------------------------------------------------ text-to-speech

export const ttsAvailable = () => !!globalThis.speechSynthesis && !!globalThis.SpeechSynthesisUtterance;

/** Voices once the browser has loaded them (Chrome loads them asynchronously). */
export function voices() {
  if (!ttsAvailable()) return Promise.resolve([]);
  const now = speechSynthesis.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, 1500);
  });
}

/** Stops the current reading. */
export function stopSpeaking() {
  playing?.stop();
  playing = null;
}

export const isSpeaking = () => !!playing;

/**
 * Reads markdown aloud sentence by sentence with the prosody from planSpeech. Resolves when finished or stopped.
 * The voice follows the language of the text; `lang` counts when that is not clear. Rejects with a sentence for the person
 * when nothing can be heard.
 * @param {string} markdown @param {object} settings vibe voice settings @param {string} lang UI language
 */
export async function speak(markdown, settings, lang = "en", { onState } = {}) {
  stopSpeaking();
  if (!ttsAvailable()) throw new Error("Speech output is not available here.");
  const s = normalizeVoice(settings);
  lang = languageOf(markdown, lang);
  const voice = pickVoice(await voices(), { voice: s.voice, lang, localVoicesOnly: s.localVoicesOnly });
  if (!voice && lang.startsWith("de")) throw new Error("Your computer has no German voice, so German text cannot be read aloud. Install one in the language settings of your system.");
  if (!voice) throw new Error(s.localVoicesOnly ? "No on-device voice for this language. Install one in your operating system, or allow online voices in Settings ▸ Artificial intelligence ▸ Voice." : "No voice for this language is installed.");
  const plan = planSpeech(markdown, { expressive: s.expressive, lang });
  let stopped = false;
  let timer = 0;
  let wake = null;
  const ctl = {
    stop() {
      stopped = true;
      clearTimeout(timer);
      speechSynthesis.cancel();
      wake?.(); // some systems send no event after cancel()
    },
  };
  playing = ctl;
  onState?.(true);
  try {
    for (const seg of plan) {
      if (stopped) break;
      await new Promise((resolve, reject) => {
        wake = resolve;
        const u = new SpeechSynthesisUtterance(seg.text);
        u.voice = voice;
        u.lang = voice.lang;
        u.rate = Math.min(2, Math.max(0.5, s.rate * seg.rate));
        u.pitch = Math.min(2, Math.max(0, s.pitch * seg.pitch));
        u.volume = seg.volume;
        const fail = (why) => reject(new Error(why === "network" ? "The online voice did not answer. Check the connection, or choose a voice that runs on this device." : "The voice of your system did not start. Choose another voice in the voice settings."));
        u.onstart = () => clearTimeout(timer);
        u.onend = () => (clearTimeout(timer), resolve());
        u.onerror = (e) => (clearTimeout(timer), stopped || ["canceled", "interrupted"].includes(e.error) ? resolve() : fail(e.error));
        timer = setTimeout(() => (speechSynthesis.cancel(), fail("silent")), START_MS);
        speechSynthesis.speak(u);
      });
      if (!stopped && seg.pauseMs) await new Promise((r) => (timer = setTimeout((wake = r), seg.pauseMs)));
    }
  } finally {
    if (playing === ctl) playing = null;
    onState?.(false);
  }
}

// ------------------------------------------------------------------ speech-to-text (system recognizer)

export const systemSttAvailable = () => !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);

/**
 * Starts the browser's or operating system's recognizer. Chromium-based browsers send the audio to an online service;
 * the Voice settings say so before this engine can be chosen.
 * `onText(text, final)` gets everything heard so far, `onResult({ text, final, index })` each utterance on its own; the
 * error of `onError` carries the recognizer's `code`. `onDevice`: only when systemSttOnDevice() said yes.
 * @returns {{stop:()=>void}}
 */
export function listen({ lang = "en-US", continuous = true, onDevice = false, onText, onResult, onEnd, onError }) {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (!SR) throw new Error("Speech input is not available here.");
  const rec = new SR();
  rec.lang = lang;
  rec.interimResults = true;
  rec.continuous = continuous; // false: ends after one utterance (voice chat)
  if (onDevice) rec.processLocally = true;
  rec.onresult = (e) => {
    const all = [...e.results];
    onText?.(all.map((r) => r[0].transcript).join(""), all.every((r) => r.isFinal));
    if (onResult) for (let i = e.resultIndex || 0; i < all.length; i++) onResult({ text: all[i][0].transcript, final: all[i].isFinal, index: i });
  };
  rec.onend = () => onEnd?.();
  rec.onerror = (e) => {
    onError?.(Object.assign(new Error(e.error === "not-allowed" ? "Microphone access was denied." : `Speech input failed (${e.error}).`), { code: e.error }));
    rec.stop();
  };
  rec.start();
  return { stop: () => rec.stop() };
}

/** True when the browser says it recognizes this language on the device (newer Chromium with the language installed). */
export async function systemSttOnDevice(lang) {
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  try {
    return (await SR?.available?.({ langs: [lang], processLocally: true })) === "available";
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ Whisper files of earlier versions

const oldFiles = async () => (await navigator.storage?.getDirectory?.())?.getDirectoryHandle(DIR);

/** Downloads of earlier versions that nothing here can run: [{ id, label, size }]. */
export async function oldModels() {
  const dir = await oldFiles().catch(() => null);
  const out = [];
  for (const m of dir ? OLD_SPEECH_MODELS : []) if (await dir.getFileHandle(m.file).catch(() => null)) out.push(m);
  return out;
}

export async function deleteOldModels() {
  await (await navigator.storage.getDirectory()).removeEntry(DIR, { recursive: true });
}

// ------------------------------------------------------------------ recognizers on this device

/** What OpenFini can run itself (local-speech.js): null in the browser and where there is no engine for the computer. */
export const deviceSpeech = async (o) => (globalThis.window?.__TAURI__?.core ? (await import("./local-speech.js")).localSpeech(o) : null);

async function localEngine() {
  const { ensureBuiltinEngines } = await import("../platform/builtin-engines.js");
  await deviceSpeech();
  return ensureBuiltinEngines().pick("stt", { local: true });
}

/**
 * Who turns speech into text with this setting: "local", "system", "off", "setup" (possible after a download) or "none".
 * An engine of an extension is used only by those who chose "local".
 */
export async function speechInput(stt) {
  if (stt === "off") return "off";
  const mine = await deviceSpeech();
  if (stt !== "online" && (mine?.installed || (stt === "local" && (await localEngine())))) return "local";
  if (stt !== "local" && systemSttAvailable()) return "system";
  return mine ? "setup" : "none";
}

/**
 * Recognizes speech with the first local engine. Streaming engines (`listen`) are used directly; batch engines
 * (`transcribe`) get utterances recorded from the microphone (speech-capture.js), also at a pause: the text so far is shown,
 * and when `complete(text)` says that it is a whole command, nobody has to wait for the end of the pause.
 * Same callbacks as listen(); returns { stop, finish }: `stop` drops what was not recognized yet, `finish` still uses it.
 */
export async function listenLocal({ lang = "en-US", continuous = true, complete, onText, onResult, onEnd, onError }) {
  const engine = await localEngine();
  if (!engine) throw new Error("No local speech recognizer is installed.");
  if (engine.listen) {
    let n = 0;
    const heard = (text, final) => (onText?.(text, final), onResult?.({ text, final, index: final ? n++ : n }));
    return engine.listen({ lang, continuous, onText: heard, onEnd, onError });
  }
  const ctl = new AbortController();
  const done = new AbortController();
  const { recordUtterances, CAPTURE } = await import("./speech-capture.js");
  let index = 0;
  let before = "";
  let early = null; // the text at the last pause: { samples, text }
  let error = null;
  const fail = (err) => {
    if (error || ctl.signal.aborted) return;
    error = err instanceof Error ? err : new Error(String(err));
    ctl.abort();
  };
  const say = (text, final) => {
    if (!text || ctl.signal.aborted) return;
    onText?.(`${before} ${text}`.trim(), final);
    onResult?.({ text, final, index });
  };
  const ask = async (pcm) => String((await engine.transcribe(pcm, { lang, sampleRate: CAPTURE.rate, signal: ctl.signal }))?.text ?? "").trim();
  // one after the other; while a person speaks the engine starts already
  let queue = Promise.resolve(engine.prepare?.({ lang, signal: ctl.signal })).catch(fail);
  const next = (fn) => {
    const p = queue.then(() => (ctl.signal.aborted ? undefined : fn()));
    queue = p.catch(fail);
    return p;
  };
  const run = async () => {
    try {
      await recordUtterances({
        signal: ctl.signal, finish: done.signal, once: !continuous,
        onPause: (pcm) => next(async () => {
          const text = await ask(pcm);
          early = { samples: pcm.length, text, whole: !!text && !!complete?.(text) };
          say(text, false);
          return early.whole;
        }),
        onUtterance: (pcm) => next(async () => {
          // ended at the pause it was asked about: the text is there already
          const text = early?.whole && pcm.length - early.samples < CAPTURE.rate ? early.text : await ask(pcm);
          early = null;
          say(text, true);
          if (text) (before = `${before} ${text}`.trim()), index++;
        }),
      });
      await queue;
    } catch (err) {
      fail(err);
    }
    if (error) onError?.(error);
    onEnd?.();
  };
  run();
  return { stop: () => ctl.abort(), finish: () => done.abort() };
}

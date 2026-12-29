// Speech for Vibe (pure, no DOM): settings and expressive text-to-speech planning (sentences with prosody).
// The browser side (playback, microphone) is speech-runtime.js. docs/vibe-voice.md.

export const DEFAULT_VOICE = () => ({
  tts: false, // speak Vibe's replies
  voice: "", // SpeechSynthesisVoice.voiceURI ("" = the first on-device voice for the UI language)
  localVoicesOnly: true, // only voices that run on this device (voice.localService)
  rate: 1,
  pitch: 1,
  expressive: true, // vary pitch, rate and pauses by sentence type
  stt: "auto", // off | auto (on this device when it is set up, else the system's recognizer) | online (always the system's recognizer) | local (only on this device)
  voiceMode: false, // voice chat: speak replies and send dictated messages when you stop talking
  lang: "", // the language spoken to the voice bar ("" = the language of the interface)
  answers: true, // the voice bar reads short answers aloud
  told: false, // the person has read where speech becomes text and started listening
});
/** Settings with every field. "system" is what older versions stored for everybody who had not chosen anything. */
export function normalizeVoice(v) {
  const { sttModel: _old, ...s } = { ...DEFAULT_VOICE(), ...(v || {}) };
  return { ...s, stt: ["off", "online", "local"].includes(s.stt) ? s.stt : "auto" };
}

/** Whisper files that earlier versions offered and could not run. Only listed so that people can delete them. */
export const OLD_SPEECH_MODELS = [
  { id: "whisper-tiny-q5_1", label: "Whisper tiny", file: "ggml-tiny-q5_1.bin", size: 32152673 },
  { id: "whisper-tiny.en-q5_1", label: "Whisper tiny (English)", file: "ggml-tiny.en-q5_1.bin", size: 32166155 },
  { id: "whisper-base-q5_1", label: "Whisper base", file: "ggml-base-q5_1.bin", size: 59707625 },
  { id: "whisper-small-q5_1", label: "Whisper small", file: "ggml-small-q5_1.bin", size: 190085487 },
];

// ------------------------------------------------------------------ expressive text-to-speech

const SAID = { en: { code: "(code omitted)", link: "a link" }, de: { code: "(Code ausgelassen)", link: "ein Link" } };
const COMMON = {
  de: new Set("der die das und ist nicht ein eine einen ich du sie wir es mit auf für von zu den dem im wird sind hast habe kann auch noch oder jetzt dein deine wie was".split(" ")),
  en: new Set("the and is are not a an you i we it with on for of to in this that your can will have has or now how what be was done".split(" ")),
};

/** The language a text is written in, "de" or "en", by its common words; `fallback` when that is not clear. */
export function languageOf(text, fallback = "en") {
  const words = String(text || "").toLowerCase().match(/\p{L}+/gu) || [];
  let de = 0;
  let en = 0;
  for (const w of words.slice(0, 400)) {
    if (COMMON.de.has(w) || /[äöüß]/.test(w)) de++;
    if (COMMON.en.has(w)) en++;
  }
  const lang = de >= 2 && de > en * 2 ? "de" : en >= 2 && en > de * 2 ? "en" : "";
  return !lang || String(fallback).toLowerCase().split(/[-_]/)[0] === lang ? fallback : lang;
}

/** Text that should be read aloud: no code, links reduced to their label, no markdown symbols. */
export function speakableText(markdown, lang = "en") {
  const said = SAID[String(lang).split("-")[0]] || SAID.en;
  return String(markdown || "")
    .replace(/```[\s\S]*?(```|$)/g, ` ${said.code} `)
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, said.link)
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\|/g, ", ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

const SHORT = /(?:^|[\s(„“"])(?:\p{L}|\d{1,2}|bzw|ca|vgl|evtl|ggf|inkl|usw|Nr|Dr|Prof|Mr|Mrs|Ms|St|vs|etc|approx|Str|Abs|Abb|max|min)\.$/iu; // "z. B.", "3. Mai", "Dr. Kim"
const LONG = 220; // some online voices stop in the middle of longer pieces

/** Sentences of one paragraph. A period inside "1.4.0" or "openfini.app", or after an abbreviation, ends nothing. */
function sentences(para) {
  const out = [];
  let open = "";
  for (const piece of para.split(/(?<=[.!?…]["”’)]*)\s+/)) {
    open = open ? `${open} ${piece}` : piece;
    if (SHORT.test(open)) continue;
    out.push(open);
    open = "";
  }
  if (open) out.push(open);
  return out.flatMap((s) => {
    const parts = [];
    while (s.length > LONG) {
      const cut = Math.max(...[", ", "; ", ": ", " – "].map((x) => s.lastIndexOf(x, LONG)));
      const at = cut > 40 ? cut + 1 : s.lastIndexOf(" ", LONG);
      if (at <= 0) break;
      parts.push(s.slice(0, at).trim());
      s = s.slice(at).trim();
    }
    return [...parts, s];
  });
}

/**
 * Sentences with prosody for an expressive reading: questions rise, exclamations are brighter and a little faster,
 * trailing ellipses slow down, paragraph ends pause longer. Values are multipliers of the user's rate and pitch.
 * @returns {{text:string, rate:number, pitch:number, volume:number, pauseMs:number}[]}
 */
export function planSpeech(markdown, { expressive = true, lang = "en" } = {}) {
  const text = speakableText(markdown, lang);
  if (!text) return [];
  const out = [];
  for (const para of text.split(/\n{2,}/)) {
    const parts = sentences(para.replace(/\n/g, " "));
    parts.forEach((raw, i) => {
      const s = raw.trim();
      if (!s || !/[\p{L}\p{N}]/u.test(s)) return;
      const seg = { text: s, rate: 1, pitch: 1, volume: 1, pauseMs: i === parts.length - 1 ? 450 : 150 };
      if (expressive) {
        if (/\?["”’)]*$/.test(s)) Object.assign(seg, { pitch: 1.12, rate: 0.98 });
        else if (/!["”’)]*$/.test(s)) Object.assign(seg, { pitch: 1.15, rate: 1.06, volume: 1 });
        else if (/(\.\.\.|…)["”’)]*$/.test(s)) Object.assign(seg, { rate: 0.9, pitch: 0.97, pauseMs: seg.pauseMs + 250 });
        else if (s.length > 160) seg.rate = 1.04; // long explanations a touch quicker
        if (/^(note|warning|careful|important)\b/i.test(s)) Object.assign(seg, { rate: 0.94, pitch: 0.95 });
      }
      out.push(seg);
    });
  }
  return out;
}

/**
 * Picks a voice that speaks the language of the text: the chosen one, else a natural one, the default, the first. A voice
 * for another language is never used, an English voice reads German beyond recognition.
 */
export function pickVoice(voices, { voice = "", lang = "en", localVoicesOnly = true } = {}) {
  const pool = (voices || []).filter((v) => !localVoicesOnly || v.localService);
  const base = String(lang).split("-")[0].toLowerCase();
  const same = pool.filter((v) => String(v.lang).toLowerCase().split(/[-_]/)[0] === base);
  const natural = (v) => /natural|neural|premium|enhanced|siri/i.test(`${v.name} ${v.voiceURI}`);
  return same.find((v) => v.voiceURI === voice) || same.find(natural) || same.find((v) => v.default) || same[0] || null;
}

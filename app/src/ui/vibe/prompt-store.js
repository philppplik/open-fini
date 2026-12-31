// Recent and saved prompts of the Vibe composer. They live with the chats (vibe/store.js: this device only, encrypted
// while the app lock is on, removed by "Delete AI data"). A message that holds a key or a password is not kept.
//   recentPrompts() → [text]      rememberPrompt(text)      clearRecentPrompts()
//   savedPrompts() → [{ name, text }]      savePrompt(name, text)      deleteSavedPrompts()
import { redact } from "../../core/log.js";
import { vibeStore } from "../../vibe/store.js";

const MAX_RECENT = 30;
const MAX_SAVED = 50;
// up to 1.4.0-beta.5 both lists were in localStorage, which the app lock does not cover
const OLD = { recent: "of-vibe-recent-prompts", saved: "of-vibe-saved-prompts" };
const SAID = /(?:\b(?:password|passphrase|passcode|passwort|kennwort|pin|secret|api[ -]?key)|schlüssel)\s*(?:is|ist|lautet|[:=])\s*\S/iu;

/** Whether a text seems to hold a key, a token or a password (also in an address such as https://name:word@host). */
export const holdsSecret = (text) => SAID.test(text) || redact(text).includes("[redacted");

const texts = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === "string" && !holdsSecret(x)) : []);
const named = (list) => (Array.isArray(list) ? list.filter((x) => typeof x?.name === "string" && typeof x.text === "string") : []);

/** Takes the lists over from localStorage, once, and removes them there. */
export async function migratePrompts() {
  await vibeStore.load();
  let old;
  try {
    old = Object.fromEntries(Object.entries(OLD).map(([k, key]) => [k, localStorage.getItem(key)]));
    if (old.recent === null && old.saved === null) return;
    const { recent, saved } = vibeStore.prompts;
    const read = (s) => {
      try {
        return JSON.parse(s);
      } catch {
        return null; // damaged: nothing to take over
      }
    };
    await vibeStore.savePrompts({ recent: [...new Set([...recent, ...texts(read(old.recent))])].slice(0, MAX_RECENT), saved: [...saved, ...named(read(old.saved)).filter((x) => !saved.some((y) => y.name === x.name))].slice(0, MAX_SAVED) });
    for (const key of Object.values(OLD)) localStorage.removeItem(key);
  } catch {
    /* storage blocked */
  }
}

export const recentPrompts = () => (vibeStore.settings.recentPrompts === false ? [] : vibeStore.prompts.recent);
export function rememberPrompt(text) {
  const s = String(text || "").trim();
  if (s.length < 4 || vibeStore.settings.recentPrompts === false || holdsSecret(s)) return;
  vibeStore.savePrompts({ recent: [s, ...vibeStore.prompts.recent.filter((x) => x !== s)].slice(0, MAX_RECENT) });
}
export const clearRecentPrompts = () => vibeStore.savePrompts({ recent: [] });
/** Switches the list on or off; off also empties it. */
export async function keepRecentPrompts(on) {
  if (!on) await clearRecentPrompts();
  await vibeStore.saveSettings({ recentPrompts: on });
}

export const savedPrompts = () => vibeStore.prompts.saved;
export const savePrompt = (name, text) => vibeStore.savePrompts({ saved: [{ name, text }, ...vibeStore.prompts.saved.filter((x) => x.name !== name)].slice(0, MAX_SAVED) });
export const deleteSavedPrompts = () => vibeStore.savePrompts({ saved: [] });

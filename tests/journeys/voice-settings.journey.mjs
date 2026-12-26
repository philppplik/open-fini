// The Voice page of the settings opens and shows all its cards, also in chrome-headless-shell (scripts/lib/cdp.mjs).
import { installState } from "./lib.mjs";

export const journeys = [{
  name: "voice-settings",
  options: { studio: "vector" },
  async run(j) {
    await installState(j);
    await j.eval(async () => (await import("/src/ui/vibe/settings-ai.js")).openAiSettings(window.openfini, "voice"));
    const cards = ["Spoken replies", "Voice control", "Speech input", "Voice chat"];
    await j.until((names) => {
      const shown = [...document.querySelectorAll("sl-dialog[open] .of-vcard > strong")].map((e) => e.textContent);
      return names.every((n) => shown.includes(n));
    }, "the four cards of the Voice page", 8000, cards);
    await j.shot("voice-settings");
  },
}];

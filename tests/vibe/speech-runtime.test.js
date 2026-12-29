// Reading aloud with a stand-in for the speech engine of the system: what is said, and what happens when it fails.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { speak, stopSpeaking, isSpeaking } from "../../app/src/vibe/speech-runtime.js";

let said;
let answer; // what the engine does with an utterance
beforeEach(() => {
  said = [];
  answer = (u) => (u.onstart?.(), u.onend?.());
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) {
      this.text = text;
    }
  };
  globalThis.speechSynthesis = {
    getVoices: () => [{ voiceURI: "de", name: "Katja", lang: "de-DE", localService: true }, { voiceURI: "en", name: "David", lang: "en-US", localService: true, default: true }],
    speak: (u) => (said.push([u.voice.voiceURI, u.text]), setTimeout(() => answer(u))),
    cancel() {},
  };
});

test("every text gets a voice of its language, whatever the interface speaks", async () => {
  await speak("Ich habe die Farbe geändert.", {}, "en");
  await speak("I made the headline bigger and it is blue.", { voice: "de" }, "de-DE");
  assert.deepEqual(said, [["de", "Ich habe die Farbe geändert."], ["en", "I made the headline bigger and it is blue."]]);
});

test("a voice that fails says why; without a German voice German is not read", async () => {
  answer = (u) => u.onerror({ error: "network" });
  await assert.rejects(speak("Hello there.", {}, "en"), /online voice did not answer/);
  answer = (u) => u.onerror({ error: "synthesis-failed" });
  await assert.rejects(speak("Hello there.", {}, "en"), /did not start/);
  assert.equal(isSpeaking(), false);
  const all = speechSynthesis.getVoices();
  speechSynthesis.getVoices = () => all.slice(1);
  await assert.rejects(speak("Ich habe die Farbe geändert.", {}, "en"), /no German voice/);
});

test("stop ends the reading, also when the engine sends no event", async () => {
  answer = () => {};
  const p = speak("One. Two. Three.", {}, "en");
  await new Promise((r) => setTimeout(r, 20));
  stopSpeaking();
  await p;
  assert.equal(said.length, 1);
});

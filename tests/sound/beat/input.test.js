// Typing keys and MIDI for the pads.
import test from "node:test";
import assert from "node:assert/strict";
import { PAD_KEYS, connectMidi } from "../../../app/src/sound/beat/input.js";
import { noteName, padNotes } from "../../../app/src/sound/beat/names.js";

test("the keys form the same square as the pads", () => {
  assert.equal(new Set(PAD_KEYS).size, 16);
  assert.deepEqual([PAD_KEYS[0], PAD_KEYS[3], PAD_KEYS[12], PAD_KEYS[15]], ["KeyZ", "KeyV", "Digit1", "Digit4"]);
});

test("without a kit the pads play the notes of the key", () => {
  assert.deepEqual(padNotes({ root: "A", scale: "minor" }).slice(0, 8).map(noteName), ["A2", "B2", "C3", "D3", "E3", "F3", "G3", "A3"]);
  assert.equal(noteName(padNotes({ root: "Bb", scale: "major" })[0]), "A#2");
  assert.ok(Math.max(...padNotes({ root: "B", scale: "minor-pentatonic" }, 3)) <= 127);
});

test("MIDI: hits with their loudness, held notes end, and everything is let go at the end", async (t) => {
  const input = { id: "a", name: "Pads", state: "connected" };
  const access = { inputs: new Map([["a", input]]) };
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => Object.defineProperty(globalThis, "navigator", old));
  const set = (value) => Object.defineProperty(globalThis, "navigator", { value, configurable: true });
  const log = [];
  const beat = { hit: (note, velocity) => (log.push([note, velocity]), () => log.push(`off ${note}`)) };

  set({});
  await assert.rejects(connectMidi(beat), /cannot reach MIDI/);
  set({ requestMIDIAccess: async () => Promise.reject(new Error("denied")) });
  await assert.rejects(connectMidi(beat), /may not use MIDI/);

  set({ requestMIDIAccess: async () => access });
  const midi = await connectMidi(beat);
  assert.deepEqual(midi.names(), ["Pads"]);
  const send = (...data) => input.onmidimessage({ data, timeStamp: 1 });
  send(0x99, 36, 100);
  send(0x89, 36, 0);
  send(0x99, 38, 64);
  send(0x99, 38, 0); // a hit with loudness 0 is a release
  send(0xb9, 7, 100); // controllers are not notes
  send(0x99, 42, 90);
  midi.close();
  assert.deepEqual(log, [[36, 100], "off 36", [38, 64], "off 38", [42, 90], "off 42"]);
  assert.equal(input.onmidimessage, null);
});

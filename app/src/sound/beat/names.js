// Names of notes and rows, and the notes a pad plays when the track has no drum kit.
//
//   noteName(60) → "C4"      rowName(instrument, note)      padNotes(key, bank) → 16 notes of the song's key
import { t } from "../../i18n/index.js";

const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = { Db: "C#", Eb: "D#", Gb: "F#", Ab: "G#", Bb: "A#" };
const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], locrian: [0, 1, 3, 5, 6, 8, 10], "harmonic-minor": [0, 2, 3, 5, 7, 8, 11], "melodic-minor": [0, 2, 3, 5, 7, 9, 11], "major-pentatonic": [0, 2, 4, 7, 9], "minor-pentatonic": [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };

export const noteName = (note) => `${NAMES[note % 12]}${Math.floor(note / 12) - 1}`;
export const rowName = (inst, note) => inst?.pads?.[note]?.name || (inst?.type === "drums" ? t("Sound {n}", { n: note }) : noteName(note));

export function padNotes(key, bank = 0) {
  const steps = SCALES[key?.scale] || SCALES.chromatic;
  const root = 36 + Math.max(0, NAMES.indexOf(FLATS[key?.root] || key?.root || "C"));
  return Array.from({ length: 16 }, (_, i) => {
    const n = bank * 16 + i;
    return Math.min(127, root + Math.floor(n / steps.length) * 12 + steps[n % steps.length]);
  });
}

// The waveforms of the recordings in a song. They are made when a clip is first drawn, one file after the other, and
// stay in memory as long as the file does; they are never saved.
//
//   waves(ws, onReady) → { of(source) → peaks | null }       null: not there yet, missing, or too long to draw
import { buildPeaks } from "../../engine/sound/peaks.js";
import { decodeFile } from "../../platform/sound/feeder.js";

const LONGEST = 100e6; // samples of all channels; above that, decoding for a picture needs too much memory
const made = new WeakMap(); // file → peaks, or null when it cannot be read

export function waves(ws, onReady) {
  const waiting = new Set();
  let queue = Promise.resolve();
  return {
    of(id) {
      const m = ws.model();
      const s = m.sources[id];
      const file = m.media[s?.media];
      if (!file) return null;
      if (made.has(file)) return made.get(file);
      if (waiting.has(file) || s.frames * s.channels > LONGEST) return null;
      waiting.add(file);
      queue = queue.then(async () => {
        try {
          const audio = await decodeFile(file, s);
          made.set(file, buildPeaks(audio));
        } catch {
          made.set(file, null); // playing reports the file
        }
        waiting.delete(file);
        onReady();
      });
      return null;
    },
  };
}

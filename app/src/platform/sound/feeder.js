// Reads the files of a song and hands the engine the pieces that sound soon.
import { CHUNK, neededChunks, planarChunk, toStereo } from "./chunks.js";
import { hashId } from "./wasm.js";

const BEHIND = 0.5;
const AHEAD = 8; // seconds; a hidden page wakes up only once a second

/** The decoder of the browser; keeps the file in its own rate, the engine changes it. */
export async function decodeFile(file, source) {
  const ctx = new OfflineAudioContext(1, 1, source.rate);
  // decodeAudioData() takes the bytes away
  const audio = await ctx.decodeAudioData(file.bytes.slice().buffer);
  return toStereo(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)));
}

/**
 * `files(id)` gives the file of a source, `decode(file, source)` its channels or { read(index) → piece } for files that
 * are read bit by bit, `missing(id, message)` hears once about each that cannot be played.
 */
export function createFeeder({ post, files, decode, missing }) {
  let plan = null;
  const open = new Map(); // id/rate/frames → promise of read(index) or null
  const sent = new Map(); // "index/id" → { id, index, there: promise, kept once the piece is on its way }
  const name = (s) => `${s.id}/${s.rate}/${s.frames}`;

  function reader(s) {
    const key = name(s);
    if (!open.has(key))
      open.set(
        key,
        (async () => {
          try {
            const file = await files(s.id);
            if (!file?.bytes?.length) return missing(s.id, "The file of a recording is missing."), null;
            const got = await decode(file, s);
            if (got.read) return (i) => got.read(i);
            return (i) => planarChunk(s, got, i);
          } catch (err) {
            return missing(s.id, `A recording cannot be read: ${err.message}`), null;
          }
        })(),
      );
    return open.get(key);
  }

  return {
    setPlan(next) {
      const now = new Map(next.sources.map((s) => [name(s), s]));
      const before = new Map((plan?.sources || []).map((s) => [s.id, name(s)]));
      for (const key of [...open.keys()]) if (!now.has(key)) open.delete(key);
      // the engine forgets a source that is gone or changed
      for (const [key, c] of sent) if (!now.has(before.get(c.id))) sent.delete(key);
      plan = next;
    },
    /** After the engine lost everything. */
    forget: () => sent.clear(),
    has: (id) => plan.sources.some((s) => s.id === id && open.has(name(s))),
    /** Sends what is needed around a position; done when all of it is on its way. */
    async update(position, loop = null) {
      const p = plan;
      const to = position + AHEAD * p.rate;
      const need = neededChunks(p, position - BEHIND * p.rate, loop ? Math.min(to, Math.max(loop[1], position)) : to);
      if (loop && to > loop[1]) neededChunks(p, loop[0], Math.min(loop[1], loop[0] + to - loop[1]), need);
      const wanted = new Map([...need.values()].map((c) => [`${c.index}/${p.sources[c.source].id}`, c]));
      for (const [key, c] of sent) if (!wanted.has(key)) sent.delete(key), post({ t: "drop", source: hashId(c.id), index: c.index });
      await Promise.all(
        [...wanted].map(([key, c]) => {
          // a piece somebody else asked for may still be read: wait for it as well
          if (sent.has(key)) return sent.get(key).there;
          const s = p.sources[c.source];
          const piece = { id: s.id, index: c.index };
          sent.set(key, piece);
          return (piece.there = (async () => {
            const read = await reader(s);
            const data = read && (await read(c.index));
            // meanwhile the song may have changed
            if (data && sent.get(key) === piece) post({ t: "chunk", source: hashId(s.id), index: c.index, data }, [data.buffer]);
          })());
        }),
      );
    },
    /** One piece for an export. */
    async read(id, index) {
      const read = await reader(plan.sources.find((s) => s.id === id));
      return read && index * CHUNK >= 0 ? read(index) : null;
    },
  };
}

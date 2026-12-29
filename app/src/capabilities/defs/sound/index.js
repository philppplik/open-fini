// The capabilities of the Sound Studio: what the assistant, MCP and `ofini sound` can do with a song (docs/sound-studio.md
// ▸ The assistant). Eight tools. This file holds the definitions only; the logic beside it (read, edit, play) and the
// sound model load with the first call.
//
// Every edit plans its operations on a copy (`prepare`) and commits them as one undo step (`run`), or changes nothing.
const S = (description, more = {}) => ({ type: "string", description, ...more });
const N = (description, minimum, maximum, more = {}) => ({ type: "number", description, minimum, maximum, ...more });
const B = (description, more = {}) => ({ type: "boolean", description, ...more });
const E = (list, description, more = {}) => ({ type: "string", enum: list, description, ...more });
const REFS = (description) => ({ anyOf: [{ type: "string" }, { type: "array", items: { type: "string" }, minItems: 1 }], description });
const schema = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const out = (properties) => ({ type: "object", properties });
const TEXT = { type: "string" };
const TEXTS = { type: "array", items: TEXT };

const TRACKS = REFS("Track id or name, master, \"all\", \"selection\", or a list");
const CLIPS = REFS("Clip id or name, a track (all its clips), \"selection\", or a list");
const BAR = (description, more) => N(description, 1, 100000, more);
const BARS = (description) => N(description, 0.0625, 100000);
const VOLUME = N("Volume in dB; 0 is unchanged, -6 half as loud", -60, 12);
const LOOK = { name: S("Name", { minLength: 1, maxLength: 120 }), volume: VOLUME, pan: N("-1 left to 1 right", -1, 1), mute: B("Silent") };
const KIT = S("Drum kit, such as studio or club (sound_describe library kits)");
const RHYTHM = S("Built-in rhythm for drums, such as house/warm-up (sound_describe library patterns)");

/** An edit: `name` of edit.js works out { plan, result, select? }, the step commits it. */
const change = (name) => ({
  access: "write",
  undo: "step",
  async prepare(ctx, input) {
    const [logic, song] = await Promise.all([import("./edit.js"), import("./song.js")]);
    return { ...logic[name](song.songOf(ctx), input), commit: song.commit };
  },
  run(ctx, _input, r) {
    r.commit(ctx, r.plan, { select: r.select });
    return r.result;
  },
});
const TRACK = { tool: "sound_track", toolTitle: "Change tracks", toolSummary: "Adds, changes and deletes tracks of the song." };
const CLIP = { tool: "sound_clip", toolTitle: "Change clips", toolSummary: "Places patterns on the timeline. Bars count from 1; 2.5 is the middle of bar 2." };

export default [
  {
    id: "sound.song.get",
    label: "Read the Song",
    summary: "Reads the open song: tempo, key, sections, loop, tracks, clips and the notes of every pattern. Call it first. With library it lists the drum kits or rhythms instead.",
    keywords: ["song", "music", "beat", "tracks", "notes", "outline"],
    input: schema({ track: S("Only this track"), library: E(["kits", "patterns"], "List these instead"), max: { type: "integer", minimum: 4, maximum: 2000, default: 48, description: "Most clips per track and notes per pattern" } }),
    output: out({ text: TEXT }),
    access: "read",
    surfaces: { tool: "sound_describe", toolTitle: "Read the song" },
    examples: [{ says: "What is in this song?", input: {} }, { says: "Which drum kits are there?", input: { library: "kits" } }],
    run: async (ctx, a) => (await import("./read.js")).describe(ctx, a),
  },
  {
    id: "sound.song.create",
    label: "New Song",
    summary: "Opens a new song: empty, a beat, or a short song with drums, bass, chords and melody. Use it when no song is open.",
    keywords: ["music", "beat", "new", "track"],
    input: schema({ title: S("Name", { minLength: 1, maxLength: 120 }), start: E(["empty", "beat", "song"], "What it begins with", { default: "empty" }), tempo: N("Beats per minute", 20, 400) }, ["title"]),
    access: "write",
    undo: "none",
    undoReason: "A new song can be closed",
    needsDoc: false,
    headless: false,
    headlessReason: "without a window use “ofini new sound”",
    surfaces: { tool: "sound_new", toolTitle: "New song" },
    examples: [{ says: "Make a calm lofi beat", input: { title: "Rainy evening", tempo: 78 } }],
    run: async (ctx, a) => (await import("./play.js")).create(ctx, a),
  },
  {
    id: "sound.song.update",
    label: "Change the Song",
    summary: "Changes tempo, meter, key, swing, title or the sections of the song. The list of sections replaces the old one; clips stay where they are.",
    keywords: ["tempo", "bpm", "faster", "slower", "key", "verse", "chorus", "structure"],
    input: schema({
      tempo: N("Beats per minute", 20, 400),
      meter: S("Such as 4/4 or 6/8"),
      key: S("Such as A minor or F# dorian"),
      swing: N("0.5 straight to 0.75", 0.5, 0.75),
      title: S("Name of the song", { maxLength: 120 }),
      sections: { type: "array", maxItems: 100, description: "Parts such as verse and chorus, one after the other", items: schema({ name: S("Name"), bars: BARS("Length"), bar: BAR("Start; default: after the one before"), color: S("Like #3366ff") }, ["name", "bars"]) },
    }),
    surfaces: { tool: "sound_song", toolTitle: "Change the song" },
    examples: [{ says: "Slower, and in D minor", input: { tempo: 84, key: "D minor" } }, { says: "Mark verse and chorus", input: { sections: [{ name: "Intro", bars: 2 }, { name: "Chorus", bars: 4, color: "#3366ff" }] } }],
    ...change("song"),
  },
  {
    id: "sound.track.create",
    label: "Add a Track",
    summary: "Adds a track. Its notes come with sound_clip and sound_notes.",
    keywords: ["instrument", "drums", "bass", "melody", "synth"],
    input: schema({ type: E(["drums", "synth", "audio", "bus"], "synth: melodies, bass and chords; audio: recordings", { default: "synth" }), ...LOOK, kit: KIT }),
    output: out({ track: TEXT }),
    surfaces: TRACK,
    examples: [{ says: "Add drums", input: { type: "drums", name: "Beat", kit: "club" } }],
    ...change("trackCreate"),
  },
  {
    id: "sound.track.update",
    label: "Change Tracks",
    summary: "Changes volume, pan, mute, name or drum kit.",
    keywords: ["louder", "quieter", "mix", "mute", "balance"],
    input: schema({ tracks: TRACKS, ...LOOK, kit: KIT }, ["tracks"]),
    output: out({ tracks: TEXTS }),
    surfaces: TRACK,
    examples: [{ says: "Drums a bit quieter", input: { tracks: "Drums", volume: -3 } }],
    ...change("trackUpdate"),
  },
  {
    id: "sound.track.delete",
    label: "Delete Tracks",
    summary: "Deletes tracks with their clips.",
    keywords: ["remove"],
    input: schema({ tracks: TRACKS }, ["tracks"]),
    output: out({ deleted: { type: "integer" } }),
    surfaces: TRACK,
    examples: [{ says: "Remove the melody", input: { tracks: "Melody" } }],
    ...change("trackDelete"),
  },
  {
    id: "sound.clip.create",
    label: "Add a Clip",
    summary: "Places a pattern on a track; a longer clip repeats it. Without pattern or rhythm it makes a new, empty pattern of one bar for sound_notes.",
    keywords: ["pattern", "place", "timeline"],
    input: schema({ track: S("Track id or name"), bar: BAR("Start", { default: 1 }), bars: BARS("Length; default: the pattern once"), pattern: S("Existing pattern, id or name"), rhythm: RHYTHM, name: S("Name", { maxLength: 120 }) }, ["track"]),
    output: out({ clips: TEXTS, pattern: TEXT }),
    surfaces: CLIP,
    examples: [{ says: "New drum part at bar 9", input: { track: "Drums", bar: 9, bars: 4 } }],
    ...change("clipCreate"),
  },
  {
    id: "sound.clip.update",
    label: "Change Clips",
    summary: "Moves clips (the first one starts at bar), or changes track, length, volume, transpose, mute or name.",
    keywords: ["move", "trim", "length", "transpose", "pitch"],
    input: schema({ clips: CLIPS, bar: BAR("New start"), bars: BARS("New length"), track: S("Move to this track"), volume: VOLUME, transpose: { type: "integer", minimum: -48, maximum: 48, description: "Semitones" }, mute: B("Silent"), name: S("Name", { maxLength: 120 }) }, ["clips"]),
    output: out({ clips: TEXTS }),
    surfaces: CLIP,
    examples: [{ says: "The melody starts at bar 5", input: { clips: "Melody", bar: 5 } }],
    ...change("clipUpdate"),
  },
  {
    id: "sound.clip.duplicate",
    label: "Repeat Clips",
    summary: "Copies clips together, right after them or to bar.",
    keywords: ["copy", "again", "longer"],
    input: schema({ clips: CLIPS, bar: BAR("Start of the first copy"), count: { type: "integer", minimum: 1, maximum: 200, default: 1, description: "How many copies" } }, ["clips"]),
    output: out({ clips: TEXTS }),
    surfaces: CLIP,
    examples: [{ says: "Play the bass once more", input: { clips: "Bass" } }],
    ...change("clipDuplicate"),
  },
  {
    id: "sound.clip.delete",
    label: "Delete Clips",
    summary: "Deletes clips.",
    keywords: ["remove"],
    input: schema({ clips: CLIPS }, ["clips"]),
    output: out({ deleted: { type: "integer" } }),
    surfaces: CLIP,
    examples: [{ says: "Empty the melody track", input: { clips: "Melody" } }],
    ...change("clipDelete"),
  },
  {
    id: "sound.pattern.update",
    label: "Write Notes",
    summary: "Writes the notes of a pattern. Drums: steps, one text per sound, such as {\"Kick\":\"x...x...\"}: X loud, x normal, o soft, 2 3 4 rolls, . silence; sixteen steps are a bar, a short text repeats, other sounds stay. Melody, bass, chords: notes as [note, beat, beats, velocity], such as [\"A3\",1,0.5,90]; beats count from 1, C4 is middle C. notes replaces all notes unless add is true.",
    keywords: ["drums", "melody", "chords", "bass", "rhythm", "beat", "compose"],
    input: schema({
      pattern: S("Pattern id or name, or a track that plays only one"),
      steps: { type: "object", description: "Sound of the kit → steps", additionalProperties: TEXT },
      notes: { type: "array", maxItems: 5000, description: "[note, beat, beats, velocity]", items: { type: "array", minItems: 2, maxItems: 4 } },
      add: B("Keep the notes that are there"),
      clear: B("Empty the pattern first"),
      beats: N("Length of the pattern in beats", 0.25, 4096),
      grid: { type: "integer", enum: [8, 12, 16, 24, 32], description: "Steps per 4 beats; default 16" },
      rhythm: RHYTHM,
    }, ["pattern"]),
    output: out({ pattern: TEXT }),
    surfaces: { tool: "sound_notes", toolTitle: "Write notes" },
    examples: [
      { says: "A simple beat", input: { pattern: "Drums", steps: { Kick: "X...x...X...x...", Snare: "....X.......X..." } } },
      { says: "A short bass line", input: { pattern: "Bass", notes: [["A1", 1, 1.5], ["A1", 2.5, 0.5, 80], ["E1", 3, 2]], beats: 4 } },
    ],
    ...change("notes"),
  },
  {
    id: "sound.playback.update",
    label: "Play and Loop",
    summary: "Starts or stops the song for the person to hear, and sets what repeats without end: the whole song, or part from bar for bars. The loop is saved with the song.",
    keywords: ["play", "stop", "listen", "repeat", "endless"],
    input: schema({ playback: E(["start", "stop"], "Leave out to only set the loop"), loop: E(["off", "song", "part"], "What repeats"), bar: BAR("Where playing and the part begin", { default: 1 }), bars: BARS("Length of the part") }),
    output: out({ state: TEXT }),
    access: "write",
    undo: "none",
    undoReason: "The loop is a setting for listening, like volume; set it to off again",
    surfaces: { tool: "sound_play", toolTitle: "Play and loop" },
    examples: [{ says: "Repeat bars 5 to 8", input: { loop: "part", bar: 5, bars: 4 } }],
    run: async (ctx, a) => (await import("./play.js")).play(ctx, a),
  },
  {
    id: "sound.song.export",
    label: "Export the Song",
    summary: "Saves the song as a WAV file; the person chooses the place. loop: exactly its bars, to repeat it elsewhere.",
    keywords: ["save", "wav", "audio file", "render", "mixdown"],
    input: schema({ loop: B("Exact bars instead of a last sound that fades out", { default: false }), bits: { type: "integer", enum: [16, 24], default: 16, description: "Quality" } }),
    access: "external",
    undo: "external",
    headless: false,
    headlessReason: "without a window use “ofini sound export”",
    surfaces: { tool: "sound_export", toolTitle: "Export the song" },
    examples: [{ says: "Save it as a sound file", input: {} }],
    run: async (ctx, a) => (await import("./play.js")).save(ctx, a),
  },
];

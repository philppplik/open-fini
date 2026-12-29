// `ofini sound …`: songs of the Sound Studio in the terminal (docs/cli.md ▸ Sound). The commands that change
// a song come from the capability registry (app/src/capabilities/defs/sound/, cli/lib/capability-cli.mjs).
import { Doc } from "../../app/src/core/doc.js";
import { OfficeProject } from "../../app/src/core/office.js";
import { countNotes, emptyModel, STARTS, starterModel, trackClips, trackList } from "../../app/src/engine/sound/model.js";
import { errorText, openModel } from "../../app/src/engine/sound/validate.js";
import { compilePlan, songLength } from "../../app/src/engine/sound/plan.js";
import { encodePlan } from "../../app/src/engine/sound/plan-bin.js";
import { formatClock } from "../../app/src/engine/sound/time.js";
import { CliError, EXIT, projectKind, readOfini } from "./project.mjs";
import { UsageError } from "./args.mjs";
import { needArgs, plural, readInput, withoutExt, writeOutput } from "./io.mjs";

export const SOUND_SUMMARY = "Songs of the Sound Studio (preview): read, change, check, export as WAV";
export const SOUND_TEMPLATES = [{ id: "blank", label: "Empty song" }, ...STARTS.map((id) => ({ id, label: { song: "Song: drums, bass, chords, melody", beat: "Beat: one drum pattern", speech: "Speech: one voice track", effect: "Effect: one sound" }[id] }))];

/** A new document for `ofini new sound`. The seed is fixed, so the same command writes the same song. */
export function newSoundDoc(template, title) {
  const doc = new Doc({ name: title, studio: "sound", width: 1920, height: 1080, pages: 1 });
  doc.office = new OfficeProject(template === "blank" ? emptyModel({ title }) : starterModel(template, { title }), "sound");
  return doc;
}

function open(ctx, path) {
  const file = readInput(ctx, path);
  const { doc } = readOfini(file.bytes, file.name);
  if (projectKind(doc) !== "sound") throw new CliError(`${path} is a ${projectKind(doc)} file; “ofini sound” works on songs of the Sound Studio.`, EXIT.UNSUPPORTED);
  return { title: doc.name, ...openModel(doc.office.model) };
}
/** The model for commands that need a sound song. */
function sound(ctx, path) {
  const o = open(ctx, path);
  if (o.readOnly) throw new CliError(`${path}: ${errorText(o.problems[0])}${o.newer ? "" : ". “ofini sound validate” lists every problem."}`, o.newer ? EXIT.UNSUPPORTED : EXIT.PROBLEMS);
  return o;
}

async function describe(flags, args, ctx) {
  needArgs(args, 1, "file");
  const { model: m, title } = sound(ctx, args[0]);
  const length = songLength(m);
  const tracks = trackList(m).map((t) => ({ id: t.id, name: t.name, type: t.type, gain: t.gain, pan: t.pan, mute: t.mute, clips: trackClips(m, t.id).length, effects: t.fx.length }));
  const data = { title: m.title || title, start: m.start, seconds: length / m.rate, rate: m.rate, tempo: m.tempo, meter: m.meter, key: m.key, tracks, sections: Object.keys(m.sections).length, clips: Object.keys(m.clips).length, notes: countNotes(m), sources: Object.keys(m.sources).length };
  if (ctx.out.json) return ctx.out.data(data), EXIT.OK;
  ctx.out.result(`${data.title}: ${formatClock(length, m.rate)}, ${m.tempo[0].bpm} BPM${m.key ? `, ${m.key.root} ${m.key.scale}` : ""}, ${plural(tracks.length, "track")}, ${plural(data.clips, "clip")}, ${plural(data.notes, "note")}`);
  for (const t of tracks) ctx.out.result(`  ${ctx.out.c.dim(t.id)} ${t.name} (${t.type}, ${plural(t.clips, "clip")}, ${t.gain} dB${t.mute ? ", muted" : ""})`);
  return EXIT.OK;
}

async function validate(flags, args, ctx) {
  needArgs(args, 1, "file");
  const { problems, readOnly } = open(ctx, args[0]);
  if (ctx.out.json) ctx.out.data({ ok: !readOnly, problems });
  else if (!problems.length) ctx.out.result("No problems.");
  else for (const p of problems) ctx.out.result(`${p.severity}  ${ctx.out.c.dim(p.code)}  ${errorText(p)}`);
  return readOnly ? EXIT.PROBLEMS : EXIT.OK;
}

const TAIL = 8; // seconds for the last sounds and echoes, like the studio's export

async function exportWav(flags, args, ctx) {
  needArgs(args, 1, "file");
  const bits = flags.bits === undefined ? 16 : Number(flags.bits);
  if (bits !== 16 && bits !== 24) throw new UsageError("--bits needs 16 or 24.");
  const m = sound(ctx, args[0]).model;
  const p = compilePlan(m, { onWarning: (w) => ctx.out.warn(errorText(w)) });
  if (!p.notes.length && !p.clips.length) throw new CliError(`${args[0]}: there is nothing to hear in this song yet.`, EXIT.PROBLEMS);
  const [{ renderPlan }, { createFeeder }, { decodeWav, encodeWav, foldLoop, trimEnd }, { engineCode }, { toStereo }] = await Promise.all([import("../../app/src/platform/sound/render.js"), import("../../app/src/platform/sound/feeder.js"), import("../../app/src/engine/sound/files/wav.js"), import("./sound-engine.mjs"), import("../../app/src/platform/sound/chunks.js")]);
  const silent = [];
  const feeder = createFeeder({
    post() {},
    files: (id) => m.media[m.sources[id]?.media] || null,
    decode: (file) => toStereo(decodeWav(file.bytes).channels),
    missing: (id, why) => silent.push(`${m.sources[id]?.name || id}: ${why}`),
  });
  feeder.setPlan(p);
  const heard = await renderPlan(engineCode(), p, { from: 0, to: p.length + TAIL * p.rate, pcm: (id, index) => feeder.read(id, index) });
  // a file without its recordings would look finished and be wrong
  if (silent.length) throw new CliError(`${silent.join("\n")}\nThe terminal reads recordings in WAV files only. Export this song in the Sound Studio.`, EXIT.UNSUPPORTED);
  const wav = encodeWav(flags.loop ? foldLoop(heard, p.length) : trimEnd(heard, p.length), { bits });
  const written = writeOutput(ctx, flags.out || `${withoutExt(args[0] === "-" ? "song" : args[0])}.wav`, wav, { force: !!flags.force });
  const seconds = (wav.length - 44) / ((bits / 8) * 2 * p.rate);
  if (ctx.out.json) ctx.out.data({ written, seconds, rate: p.rate, bits });
  else if (written !== "-") ctx.out.result(`Wrote ${written}: ${formatClock(Math.round(seconds * p.rate), p.rate)}, ${bits} bits.`);
  return EXIT.OK;
}

async function plan(flags, args, ctx) {
  needArgs(args, 1, "file");
  const p = compilePlan(sound(ctx, args[0]).model, { onWarning: (w) => ctx.out.warn(errorText(w)) });
  if (ctx.out.json) return ctx.out.data(p), EXIT.OK;
  const out = flags.out || `${withoutExt(args[0] === "-" ? "song" : args[0])}.ofsp`;
  const written = writeOutput(ctx, out, encodePlan(p), { force: !!flags.force });
  if (written !== "-") ctx.out.result(`Wrote ${written}: ${plural(p.nodes.length, "node")}, ${plural(p.notes.length, "note")}, ${plural(p.clips.length, "clip")}.`);
  return EXIT.OK;
}

export const SOUND_COMMANDS = {
  describe: { summary: "Show tracks, tempo, key and length of a song", usage: "ofini sound describe <file.ofini>", flags: {}, run: describe, examples: ["ofini sound describe jingle.ofini --json"] },
  validate: { summary: "Check a song; exit code 1 on errors", usage: "ofini sound validate <file.ofini>", flags: {}, run: validate, examples: ["ofini sound validate jingle.ofini"] },
  export: {
    summary: "Write the song as a WAV file",
    usage: "ofini sound export <file.ofini> [--out <file.wav>] [--loop] [--bits 16|24]",
    flags: { out: { type: "string", short: "o", desc: "The WAV file (default: the name of the song file)" }, loop: { type: "bool", desc: "Exactly the bars of the song, to repeat it without a gap" }, bits: { type: "string", desc: "16 (default) or 24" }, force: { type: "bool", short: "f", desc: "Overwrite existing files" } },
    run: exportWav,
    examples: ["ofini sound export jingle.ofini --out jingle.wav"],
  },
  plan: { summary: "Write the sound plan the engine plays (OFSP), or print it with --json", usage: "ofini sound plan <file.ofini> [--out <file.ofsp>]", flags: { out: { type: "string", short: "o", desc: "Output file (default: <name>.ofsp)" }, force: { type: "bool", short: "f", desc: "Overwrite an existing file" } }, run: plan, examples: ["ofini sound plan jingle.ofini -o jingle.ofsp"] },
};

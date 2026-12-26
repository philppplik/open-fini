// From a loop to a song (*Make a song from this*). Pure: returns operations, so it is one undo step and everything it
// builds is ordinary clips, patterns and sections.
//
//   songFrom(model, track, { seed, names }) → { ops, bars }
//        intro 4 · verse 8 · chorus 8 · verse 8 · chorus 8 · end 4 bars (rounded up to whole patterns). The verse is the
//        first pattern of the track; the chorus is the second one, or a fuller version of the first. The intro and the end
//        are thinned out, and every part ends with a fill that leads into the next. Other instrument tracks play their
//        clips over verse and chorus; recorded sound and speech stay where they are.
//        `names`: { intro, verse, chorus, end, full, thin, fill } in the language of the person
import { seededRandom, newId, own, trackClips, trackList } from "./model.js";
import { barTicks, meterAt } from "./time.js";
import { cells, fill, rolesOf, stepOf, stepsOf } from "./patterns.js";
import { applyAll } from "./ops.js";

const FORM = [["intro", 4], ["verse", 8], ["chorus", 8], ["verse", 8], ["chorus", 8], ["end", 4]];
const NAMES = { intro: "Intro", verse: "Verse", chorus: "Chorus", end: "End", full: "full", thin: "calm", fill: "fill" };

/** Only what carries the beat: hats and percussion, the kick on the first beat of each bar. */
function thin(p, roles, bar) {
  const has = (r) => Object.keys(p.lanes).some((n) => roles[n] === r);
  const quiet = has("hat") || has("perc");
  const keep = (n, [t]) => (quiet ? roles[n] === "hat" || roles[n] === "perc" || (roles[n] === "kick" && t % bar === 0) : roles[n] === "kick" || roles[n] === "bass");
  return Object.fromEntries(Object.entries(p.lanes).map(([n, l]) => [n, l.filter((h) => keep(n, h))]).filter(([, l]) => l.length));
}

/** The same beat with more on top: a ride or open hat on the off-beats, a second layer on the snare. */
function full(p, roles) {
  const lanes = { ...p.lanes };
  const step = stepOf(p);
  const notes = Object.keys(roles);
  const beat = Math.max(1, Math.round(960 / step));
  const top = ["51", "46", ...notes.filter((n) => roles[n] === "cymbal" || roles[n] === "hat")].find((n) => own(roles, n) && !own(p.lanes, n));
  if (top) lanes[top] = Array.from({ length: Math.floor(stepsOf(p) / beat) }, (_, i) => [(i * beat + Math.floor(beat / 2)) * step, i % 2 ? 78 : 88]);
  const main = notes.filter((n) => roles[n] === "snare" && own(p.lanes, n)).sort((a, b) => p.lanes[b].length - p.lanes[a].length)[0];
  const layer = main && notes.find((n) => roles[n] === "snare" && !own(p.lanes, n));
  if (layer) lanes[layer] = [...cells(p, main).values()].filter(([, v]) => v >= 80).map(([t, v]) => [t, Math.round(v * 0.75)]);
  return Object.fromEntries(Object.entries(lanes).filter(([, l]) => l.length));
}

export function songFrom(model, track, { seed = model.seed, names = {} } = {}) {
  const clips = trackClips(model, track).filter((c) => c.type === "pattern" && !c.mute);
  if (!clips.length) return { ops: [], bars: 0 };
  const random = seededRandom(seed);
  const say = { ...NAMES, ...names };
  const taken = new Set();
  const free = (prefix, map) => {
    const id = newId(prefix, (x) => taken.has(x) || own(model[map], x), random);
    taken.add(id);
    return id;
  };
  const inst = model.instruments[model.tracks[track].inst];
  const bar = barTicks(meterAt(model, 0));
  const [first, second] = [...new Set(clips.map((c) => c.pattern))];
  const a = model.patterns[first];
  const base = a.name || "A";
  const ops = [];
  const lens = {}; // pattern id → ticks, also of the new ones
  const make = (name, p, lanes) => {
    const id = free("p", "patterns");
    const { swing, humanize, step } = p;
    ops.push({ op: "pattern.create", id, fields: { name, len: p.len, ...(step !== undefined && { step }), ...(swing !== undefined && { swing }), ...(humanize && { humanize }), lanes } });
    lens[id] = p.len;
    return id;
  };
  const roles = rolesOf(inst, a);
  const b = second ? model.patterns[second] : null;
  lens[first] = a.len;
  if (second) lens[second] = b.len;
  const quiet = make(`${base} ${say.thin}`, a, thin(a, roles, bar));
  const parts = { intro: quiet, verse: first, chorus: second || make(`${base} ${say.full}`, a, full(a, roles)), end: quiet };
  const contents = Object.fromEntries(ops.map((o) => [o.id, o.fields]));
  const fills = {};
  const fillOf = (part) => {
    const id = parts[part];
    if (fills[id]) return fills[id];
    const p = contents[id] || model.patterns[id];
    const made = make(`${base} ${say.fill}${Object.keys(fills).length ? ` ${Object.keys(fills).length + 1}` : ""}`, p, p.lanes);
    const all = rolesOf(inst, p);
    ops.push(...fill({ ...p, lanes: p.lanes }, made, { seed: Math.floor(random() * 0xffffffff), roles: all }));
    return (fills[id] = made);
  };

  ops.unshift({ op: "clip.delete", ids: clips.map((c) => c.id) }, ...(Object.keys(model.sections).length ? [{ op: "section.delete", ids: Object.keys(model.sections) }] : []));
  // other instruments: what they play from the start of the song, again in every verse and chorus
  const others = trackList(model).filter((t) => t.type === "pattern" && t.id !== track).map((t) => ({ id: t.id, clips: trackClips(model, t.id).filter((c) => !c.mute) })).filter((t) => t.clips.length);
  for (const t of others) ops.push({ op: "clip.delete", ids: t.clips.map((c) => c.id) });

  let at = 0;
  let bars = 0;
  FORM.forEach(([part, wish], i) => {
    const p = parts[part];
    const turn = lens[p];
    const len = Math.ceil((wish * bar) / turn) * turn;
    const clip = (from, size, pattern, on = track) => size > 0 && ops.push({ op: "clip.create", track: on, type: "pattern", id: free("c", "clips"), fields: { at: from, len: size, pattern } });
    const last = i === FORM.length - 1;
    clip(at, last ? len : len - turn, p);
    if (!last) clip(at + len - turn, turn, fillOf(part));
    ops.push({ op: "section.create", id: free("x", "sections"), fields: { name: say[part], at, len } });
    if (part === "verse" || part === "chorus")
      for (const t of others) {
        const span = Math.max(bar, ...t.clips.map((c) => c.at + c.len));
        for (let from = 0; from < len; from += span)
          for (const { id: _id, track: _track, ...c } of t.clips) {
            const size = Math.min(c.len, len - from - c.at);
            if (size > 0) ops.push({ op: "clip.create", track: t.id, type: "pattern", id: free("c", "clips"), fields: { ...c, at: at + from + c.at, len: size } });
          }
      }
    at += len;
    bars += len / bar;
  });
  applyAll(model, ops); // a song that does not fit the limits is refused here, before anything is shown
  return { ops, bars };
}

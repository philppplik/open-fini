// What a reconnection brought together, and what it could not (live editing). Pure; tests: tests/collab/reconnect.test.js.
//
// Four pictures of a document are compared: `base` (when the connection was lost), `mine` (mine before catching up),
// `theirs` (what the others have) and `final` (after merging). A picture is Map(place → Map(field → JSON text)); a place is
// a layer, a record or a file. The field "#live" is "0" for a deleted place that is still listed.
//
//   compareBack({ base, mine, theirs, final, touched }) → { mine: places, theirs: places, dropped: { mine, theirs } }
//       touched   places I wrote to shortly before the loss was noticed: they count as changed by me
//       dropped   places where both changed the same thing and only one change is in `final`; `mine` lists those that miss
//                 my change, `theirs` those that miss the change of the others
//   sameLines(base, mine, theirs) → boolean    did both replace the same line of a text? Both texts are in the merged one
//                                              then, side by side, and somebody has to look (Code studio)
import { lineDiff } from "../engine/proto/regions.js";

const NONE = new Map();
const alive = (p) => !!p && p.get("#live") !== "0";
const parse = (s) => {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
};

/** Whose change of one value is missing in `f`: adds "mine" or "theirs" to `out`. */
function missing(b, m, t, f, touched, out) {
  if (m === t || t === b || (m === b && !touched)) return;
  if (f === t && f !== m) {
    // an object can hold a change of mine that the others do not touch: look inside
    if (!inside(b, m, t, f, touched, out)) out.add("mine");
  } else if (f === m) {
    if (!inside(b, m, t, f, touched, out)) out.add("theirs");
  } else inside(b, m, t, f, touched, out);
}
function inside(b, m, t, f, touched, out) {
  const [B, M, T, F] = [b, m, t, f].map((s) => (s === undefined ? {} : parse(s)));
  if (!M || !T || !F || !B || m === undefined || t === undefined || f === undefined) return false;
  for (const k of new Set([...Object.keys(M), ...Object.keys(T), ...Object.keys(B)])) missing(...[B, M, T, F].map((o) => JSON.stringify(o[k])), touched, out);
  return true;
}

export function compareBack({ base, mine, theirs, final, touched = new Set() }) {
  const out = { mine: [], theirs: [], dropped: { mine: [], theirs: [] } };
  for (const id of new Set([...base.keys(), ...mine.keys(), ...theirs.keys()])) {
    const [B, M, T, F] = [base, mine, theirs, final].map((p) => p.get(id));
    const fields = new Set([B, M, T].flatMap((p) => [...(p || NONE).keys()]));
    const differs = (p) => alive(p) !== alive(B) || (alive(p) && [...fields].some((f) => p.get(f) !== B.get(f)));
    const mineToo = touched.has(id) && !same(M, T, fields);
    const byMe = differs(M) || mineToo;
    const byThem = differs(T);
    if (byMe) out.mine.push(id);
    if (byThem) out.theirs.push(id);
    if (!byMe || !byThem) continue;
    const lost = new Set();
    if (alive(M) !== alive(T)) {
      if (!alive(F)) lost.add(alive(M) ? "mine" : "theirs"); // deleted by one, changed by the other
    } else if (alive(M)) for (const f of fields) missing((B || NONE).get(f), M.get(f), T.get(f), (F || NONE).get(f), mineToo, lost);
    for (const side of lost) out.dropped[side].push(id);
  }
  return out;
}
function same(a, b, fields) {
  return alive(a) === alive(b) && [...fields].every((f) => (a || NONE).get(f) === (b || NONE).get(f));
}

export function sameLines(base, mine, theirs) {
  const gone = (to) => {
    const out = new Set();
    let i = 0;
    for (const { op } of lineDiff(base, to)) if (op !== "+") op === "-" && out.add(i), i++;
    return out;
  };
  if (mine === theirs || mine === base || theirs === base) return false;
  const a = gone(mine);
  return [...gone(theirs)].some((i) => a.has(i));
}

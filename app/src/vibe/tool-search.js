// Finds tools by what somebody wants to do, in English or German, in whole sentences or two words. Pure, no model.
//   searchTools(tools, query, { group, groups, limit, prefer }) -> [{ tool, group, score }]
// Words are compared by their stem; tool-words.js adds what people call things; rare words count more than common ones.
import { EMPTY, IDEAS } from "../capabilities/tool-words.js";
import { STUDIO_TOOLSETS } from "./tool-sets.js";

const fold = (s) => String(s ?? "").toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "");
const split = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
const ENDINGS = /(?:ations?|ungen|ings?|ung|ern|est|ies|ed|es|en|er|em|st|s|e|n|t|y)$/;
/** One stem for "layers" and "layer", "Folien" and "Folie". Only has to be the same on both sides. */
export function stem(w) {
  for (let i = 0; i < 2 && w.length > 4; i++) {
    const cut = w.replace(ENDINGS, "");
    if (cut === w || cut.length < 3) break;
    w = cut;
  }
  return w.length > 4 ? w.replace(/([bdglmnprt])\1$/, "$1") : w;
}
const stems = (s) => split(s).map(stem);
const count = (list, weight, into) => {
  for (const w of list) into.set(w, Math.max(into.get(w) || 0, weight));
};

const stop = new Set(split(EMPTY));
/** stem of an everyday word -> [stems the tools use] */
const ideas = new Map();
for (const line of IDEAS.trim().split("\n")) {
  const [own, said = ""] = line.split("|");
  const to = stems(own);
  for (const w of new Set([...to, ...stems(said)])) {
    const l = ideas.get(w) || [];
    l.push(to);
    ideas.set(w, l);
  }
}
const knownParts = [...ideas.keys()].filter((w) => w.length > 3).sort((a, b) => b.length - a.length);

/** The ideas behind a word; a German compound such as "Balkenfarbe" has those of its parts. */
function ideasOf(w) {
  if (ideas.has(w)) return ideas.get(w);
  if (w.length < 7) return [];
  const end = knownParts.find((k) => w.endsWith(k));
  const start = knownParts.find((k) => w.startsWith(k) && k !== end);
  return [end, start].filter(Boolean).flatMap((k) => ideas.get(k));
}

/** The everyday tools of a studio come before those for special cases that fit equally. */
const everyday = new Set(Object.values(STUDIO_TOOLSETS).flat());

const indexed = new WeakMap();
function indexOf(t, group) {
  const old = indexed.get(t);
  if (old?.group === group) return old;
  const words = new Map();
  const d = String(t.description || "");
  const first = d.split(/(?<=[.:;])\s/)[0];
  count(stems(d.slice(0, 1200)), 0.8, words);
  count(Object.entries(t.inputSchema?.properties || {}).flatMap(([k, v]) => [k.replace(/([a-z])([A-Z])/g, "$1 $2"), ...(v.enum || [])]).flatMap(stems), 1, words);
  count(stems(first), 2, words);
  count(stems(group), 2, words);
  count((t.keywords || []).flatMap(stems), 3, words);
  count(stems(t.name), 4, words);
  const x = { group, words, name: stems(t.name), phrases: (t.keywords || []).map((k) => stems(k).join(" ")) };
  indexed.set(t, x);
  return x;
}

/** Ranks tools for a free-text query; `group` filters by UI group, `prefer` (a Set of names) is what is open. */
export function searchTools(tools, query, { group, groups = {}, limit = 12, prefer = null } = {}) {
  const groupOf = new Map();
  for (const [g, names] of Object.entries(groups)) for (const n of names) groupOf.set(n, g);
  const g = group ? String(group).toLowerCase() : null;
  const pool = tools.map((t) => ({ t, group: groupOf.get(t.name) || "" })).filter((x) => !g || x.group.toLowerCase().includes(g));
  const spoken = split(query);
  const meant = spoken.filter((w) => !stop.has(w));
  // with a studio open, tools that only work in another one are rarely meant
  const listed = new Set(Object.values(STUDIO_TOOLSETS).flat());
  const of = (names) => new Set(tools.filter((t) => names.has(t.name)).map((t) => groupOf.get(t.name)));
  const here = prefer?.size ? of(prefer) : null;
  const studios = here ? of(listed) : null;
  const words = [...new Set((meant.length ? meant : spoken).map(stem))];
  if (!words.length) return pool.sort((a, b) => a.t.name.localeCompare(b.t.name)).slice(0, limit).map((x) => ({ tool: x.t, group: x.group, score: 1 }));
  const docs = pool.map((x) => ({ ...x, i: indexOf(x.t, x.group) }));
  const df = new Map();
  const rare = (w) => {
    if (!df.has(w)) df.set(w, docs.reduce((n, d) => n + (d.i.words.has(w) ? 1 : 0), 0));
    return Math.log(1 + docs.length / (1 + df.get(w)));
  };
  const phrase = words.join(" ");
  const exact = fold(query).trim().replace(/[\s-]+/g, "_");
  const scored = [];
  for (const d of docs) {
    let score = 0;
    let hit = 0;
    for (const w of words) {
      let best = (d.i.words.get(w) || 0) * rare(w);
      // an idea counts by the share of its words that the tool has
      for (const to of ideasOf(w)) {
        let sum = 0;
        for (const x of to) sum += (d.i.words.get(x) || 0) * rare(x);
        best = Math.max(best, (0.8 * sum) / Math.sqrt(to.length));
      }
      if (best) hit++;
      score += best;
    }
    if (!score) continue;
    score *= 0.6 + (0.4 * hit) / words.length;
    // of two tools that fit equally, the one that is about nothing else
    score *= 1 + 0.25 * (d.i.name.filter((n) => words.includes(n) || words.some((w) => ideasOf(w).some((to) => to.includes(n)))).length / d.i.name.length);
    if (everyday.has(d.t.name)) score *= 1.15;
    if (prefer?.has(d.t.name)) score *= 1.6;
    else if (studios?.has(d.group) && !here.has(d.group)) score *= 0.6;
    if (d.i.phrases.includes(phrase)) score += 40;
    if (d.t.name === exact) score += 100;
    scored.push({ tool: d.t, group: d.group, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name)).slice(0, limit);
}

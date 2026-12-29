// Fixed voice commands: turns one spoken sentence into what the app does at once, without a language model and without a
// network (docs/vibe-voice.md ▸ "Hands-free"). Pure: the words are data (voice-words.js), what exists right now comes in as
// `ctx`, and running it is the job of voice-actions.js.
//
//   interpret(text, ctx) → { type: "run", steps } | { type: "choose", options: [{ label, step }] }
//                        | { type: "need", what: "selection" } | { type: "assistant", text, request } | { type: "nothing" }
//   resolveOther(text, step, ctx) → step | null      "no, the logo": the last step, for another thing (ctx.canFix: something was just done)
//   normalize(text) → string            nameKey(text) → string (for comparing names)
//   ctx: { lang, always?, studio, studios: [{ id, names }], panels: [{ id, names }], docs: [{ id, name }], menus: [{ id, names }],
//          commands: [{ id, names, keywords? }] (only what can run now), dialog?: { buttons: [label] },
//          objects?: [{ id, name, type, text?, size?, x, y, w, h, hidden? }] (page in front), selection: [id], last?: [id], pages?: { n, count } }
//
// Invariants
//   - A command is the WHOLE sentence. Questions, negations and talk about a command run nothing.
//   - Several things fit: ask ("choose"), never guess. Nothing fits: the assistant, never an error.
//   - A bare "yes" is nothing. What needs a confirmation is decided by voice-risk.js, never here.
import { LANGUAGES } from "./voice-words.js";

const FOLD = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };
export const normalize = (s) =>
  String(s ?? "").toLowerCase().replace(/[äöüß]/g, (c) => FOLD[c]).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/%/g, " percent ").replace(/['’`]/g, "").replace(/[^\p{L}\p{N}+]+/gu, " ").replace(/\s+/g, " ").trim();

const x = (m) => m?.groups && (m.groups.x ?? m.groups.y ?? m.groups.z ?? m.groups.w);
/** A sentence without polite words ("please open …" → "open …"); one that is only polite stays. */
function polite(s, L) {
  for (let i = 0; i < 6; i++) {
    let n = L.filler ? s.replace(L.filler, "").trim() : s;
    n = n.replace(L.drop.start, "").replace(L.drop.end, "").trim();
    if (!n) return s;
    if (n === s) break;
    s = n;
  }
  return s;
}

// ------------------------------------------------------------------ names

/** Endings do not matter ("speichere" and "speichern"), nor does the order ("Tabelle einfügen", "füge … Tabelle ein"). */
const stem = (w) => (w.length > 4 ? w.replace(/(?:en|e|n|s)$/, "") : w);
const PARTICLES = /^(\S+) (.+) (ein|aus|an|auf|ab|zu|hinzu|um|zusammen|her|vor|zurueck)$/;
export function nameKey(s, L = LANGUAGES.en) {
  let n = normalize(String(s ?? "").replace(/\([^)]*\)/g, " ")).replace(L.article, "").trim();
  const m = PARTICLES.exec(n);
  if (m) n = `${m[2]} ${m[3]}${m[1]}`;
  return n.split(" ").map((w) => (L.numbers.indexOf(w) > 0 ? String(L.numbers.indexOf(w)) : stem(w))).sort().join(" "); // "heading one" is "Heading 1"
}

/** `part` of the sentence as it was said, with its capitals and umlauts. */
function asSaid(raw, part) {
  const words = String(raw).trim().split(/\s+/);
  for (let i = 0; i < words.length; i++) for (let k = words.length; k > i; k--) if (normalize(words.slice(i, k).join(" ")) === part) return words.slice(i, k).join(" ");
  return part;
}

/** The entries one of whose names is `text`. */
function named(list, text, L) {
  if (!text || !list?.length) return [];
  const plain = normalize(text);
  const exact = list.filter((e) => e.names.some((n) => normalize(n) === plain));
  if (exact.length) return exact;
  const key = nameKey(text, L);
  return key ? list.filter((e) => e.names.some((n) => nameKey(n, L) === key)) : [];
}

function number(word, L) {
  if (word == null) return null;
  if (/^\d{1,4}$/.test(word)) return Number(word);
  const i = L.numbers.indexOf(word);
  return i < 0 ? null : i;
}

// ------------------------------------------------------------------ things on the page

const POS = { left: (a, b) => a.x + a.w / 2 - b.x - b.w / 2, top: (a, b) => a.y + a.h / 2 - b.y - b.h / 2, biggest: (a, b) => b.w * b.h - a.w * a.h };
const ORDER = { left: [POS.left, 1], right: [POS.left, -1], top: [POS.top, 1], bottom: [POS.top, -1], biggest: [POS.biggest, 1], smallest: [POS.biggest, -1] };

/** What "the left photo" means: { ids, others } (others: what else it could have been), or null. `ids` empty: nothing is selected. */
function thing(text, ctx, L) {
  const list = ctx.objects;
  if (!list) return null;
  if (L.self.test(text)) return { ids: ctx.selection?.length ? ctx.selection : ctx.last || [], others: [] };
  let words = text.replace(L.article, "").trim();
  if (!words) return null;
  const byName = (s) => list.filter((o) => nameKey(o.name, L) === nameKey(s, L));
  const byKind = (s) => {
    const kind = Object.keys(L.things).find((k) => L.things[k].test(s));
    if (!kind) return null;
    if (kind === "headline") {
      const texts = list.filter((o) => o.type === "text" && !o.hidden);
      const max = Math.max(...texts.map((o) => o.size || 0));
      return texts.filter((o) => (o.size || 0) === max);
    }
    if (kind === "shape") return list.filter((o) => !["text", "image", "pixel", "group", "adjust"].includes(o.type));
    if (kind === "image") return list.filter((o) => o.type === "image" || o.type === "pixel");
    return list.filter((o) => o.type === (kind === "line" ? "path" : kind));
  };
  const find = (s) => {
    const own = byName(s);
    return own.length ? own : byKind(s) || [];
  };
  let found = find(words);
  let pick = null;
  if (!found.length) {
    const [first, ...rest] = words.split(" ");
    pick = Object.keys(L.pick).find((k) => L.pick[k].test(first));
    if (!pick || pick === "one") return null;
    words = rest.join(" ");
    // "the left photo": every picture, also when one of them is called "Photo"
    found = !words || L.pick.one.test(words) ? list.filter((o) => !o.hidden) : [...new Set([...byName(words), ...(byKind(words) || [])])];
    if (!found.length) return null;
    const by = ORDER[pick];
    const sorted = [...found].sort((a, b) => (by ? by[0](a, b) * by[1] : POS.top(a, b) || POS.left(a, b)));
    const one = by ? sorted[0] : pick === "last" ? sorted.at(-1) : sorted[Number(pick) - 1];
    return one ? { ids: [one.id], others: sorted.filter((o) => o !== one).map((o) => o.id) } : null;
  }
  if (found.length > 1) {
    const chosen = found.filter((o) => ctx.selection?.includes(o.id));
    if (chosen.length === 1) return { ids: [chosen[0].id], others: found.filter((o) => o !== chosen[0]).map((o) => o.id) };
    return { ids: [], several: found };
  }
  return { ids: [found[0].id], others: (byKind(words) || []).filter((o) => o !== found[0]).map((o) => o.id) };
}

/** The same function for the selection in a studio without page objects. */
const SELF_COMMANDS = { delete: "delete", duplicate: "duplicate" };
const OBJECT_VERBS = new Set(["bigger", "smaller", "move", "front", "back", "center", "rotate", "paint", "select", "duplicate", "delete", "hide", "open", "on"]);

function objectStep(verb, m, ctx, L) {
  const g = m.groups;
  const step = { do: "object", op: verb };
  if (verb === "open" || verb === "on") step.op = "show";
  if (verb === "paint" && !(step.color = L.colors[g.color])) return null;
  if (verb === "move" || verb === "rotate") {
    step.dir = L.dirs[g.dir];
    if (g.n != null && (step.n = number(g.n, L)) == null) return null;
  }
  if (g.much || g.much2) step.much = true;
  const text = x(m);
  if (!ctx.objects) {
    const tail = SELF_COMMANDS[verb];
    const c = tail && L.self.test(text || "") && ctx.commands.find((e) => e.id.endsWith(`.${tail}`));
    return c ? { step: { do: "command", id: c.id } } : null;
  }
  const t = text ? thing(text, ctx, L) : ["bigger", "smaller", "move"].includes(verb) ? { ids: ctx.selection || [], others: [] } : null;
  if (!t) return null;
  if (step.op === "show" && !t.ids.some((id) => ctx.objects.find((o) => o.id === id)?.hidden)) return null; // it is there already
  if (t.several) return { choose: t.several.slice(0, 6).map((o) => ({ label: o.name, step: { ...step, ids: [o.id], others: t.several.filter((p) => p !== o).map((p) => p.id) } })) };
  if (!t.ids.length) return { need: "selection" };
  return { step: { ...step, ids: t.ids, others: t.others } };
}

// ------------------------------------------------------------------ places

function studioStep(text, ctx, L) {
  const s = text.replace(L.article, "").trim();
  if (L.unclear[s]) return { choose: L.unclear[s].map((id) => ctx.studios.find((e) => e.id === id)).filter(Boolean).map((e) => ({ label: e.names[0], step: { do: "studio", id: e.id } })) };
  const hit = ctx.studios.find((e) => L.studios[e.id]?.includes(s)) || named(ctx.studios, s, L)[0];
  return hit ? { step: { do: "studio", id: hit.id } } : null;
}

function docStep(text, ctx, L) {
  const m = L.kind.doc.exec(text);
  const hits = named((ctx.docs || []).map((d) => ({ ...d, names: [d.name] })), m ? m.groups.x : text, L);
  if (hits.length > 1) return { choose: hits.map((d) => ({ label: d.name, step: { do: "doc", id: d.id } })) };
  return hits[0] ? { step: { do: "doc", id: hits[0].id } } : null;
}

/** "open X", "close X": studios, panels, tabs and menus, in that order; the word "panel", "tab" or "menu" decides. */
function place(verb, text, ctx, L) {
  const open = verb === "open" || verb === "on";
  const bare = text.replace(L.article, "").trim();
  if (open) {
    const word = L.kind.studio.exec(bare);
    const s = (word && studioStep(x(word), ctx, L)) || null;
    if (s || word) return s;
    const menu = L.kind.menu.exec(bare);
    const e = menu && named(ctx.menus, x(menu), L)[0];
    if (e) return { step: { do: "menu", id: e.id } };
  }
  const isPanel = L.kind.panel.exec(bare);
  const panel = named(ctx.panels, isPanel ? x(isPanel) : bare, L)[0];
  if (isPanel) return panel ? { step: { do: "panel", id: panel.id, open } } : null;
  if (open) {
    const d = docStep(bare, ctx, L);
    if (d && L.kind.word.test(bare)) return d;
    // "geh ins Layout", "go to scene": a studio before a panel of the same name
    const s = panel && !L.studios[Object.keys(L.studios).find((k) => L.studios[k].includes(bare))] ? null : studioStep(bare, ctx, L);
    if (s) return s;
    if (panel) return { step: { do: "panel", id: panel.id, open } };
    return d;
  }
  return panel ? { step: { do: "panel", id: panel.id, open } } : null;
}

// ------------------------------------------------------------------ commands of the registry

const ADDS = /\.add\.|\.(?:insert|add|new)[A-Z]/;
function command(verb, text, ctx, L) {
  let hits = named(ctx.commands, text, L);
  if (!hits.length && ctx.keywords) hits = ctx.commands.filter((c) => c.keywords?.some((k) => normalize(k) === text));
  if (verb === "add") {
    const key = nameKey(text, L);
    hits = ctx.commands.filter((c) => ADDS.test(c.id) && c.names.some((n) => nameKey(n, L) === key || nameKey(n, L) === nameKey(`${text} ${L === LANGUAGES.de ? "einfügen" : "insert"}`, L) || nameKey(n, L) === nameKey(`${text} ${L === LANGUAGES.de ? "hinzufügen" : "add"}`, L)));
  }
  if (!hits.length) return null;
  const c = hits.find((h) => h.own) || hits[0];
  const step = { do: "command", id: c.id };
  // "show the grid": a switch is set, not flipped
  if (["on", "open"].includes(verb)) step.state = true;
  if (["off", "hide", "close"].includes(verb)) {
    if (!c.toggle) return null; // "close X" is not "X"
    step.state = false;
  }
  return { step };
}

function phrase(text, ctx, L) {
  for (const [ids, re] of L.phrases) {
    if (!re.test(text)) continue;
    const c = ids.map((id) => ctx.commands.find((e) => e.id === id)).find(Boolean);
    if (c) return { step: { do: "command", id: c.id } };
  }
  return null;
}

// ------------------------------------------------------------------ one sentence

const SIMPLE = [["stop", "stop"], ["cancel", "cancel"], ["undoThat", "undo", { that: true }], ["undo", "undo"], ["redo", "redo"], ["dictate", "dictate"], ["commands", "commands"], ["micOff", "micOff"], ["help", "help"], ["ask", "ask"]];

function one(text, ctx, L) {
  for (const [key, what, more] of SIMPLE) if (L[key].test(text)) return { step: { do: what, ...more } };
  if (ctx.dialog) {
    const b = ctx.dialog.buttons?.find((l) => nameKey(l, L) === nameKey(text, L));
    if (b) return { step: { do: "dialog", button: b } };
  }
  for (const dir of ["next", "prev"]) if (L.tab[dir].test(text)) return { step: { do: "tab", to: dir } };
  if (ctx.pages) {
    for (const to of ["next", "prev", "first", "last"]) if (L.page[to].test(text)) return { step: { do: "page", to } };
    const n = number(L.page.n.exec(text)?.groups.n, L);
    if (n) return n <= ctx.pages.count ? { step: { do: "page", to: n } } : { need: "page" };
  }
  const p = phrase(text, ctx, L);
  if (p) return p;
  if (L.never.test(text)) return null;
  // "delete this" is about the selection, also where a command is called "Delete"
  for (const [verb, re] of L.frames) {
    const m = OBJECT_VERBS.has(verb) && ctx.objects && re.exec(text);
    const r = m && L.self.test(x(m) || "") && objectStep(verb, m, ctx, L);
    if (r) return r;
  }
  // the sentence is the name of a command. Alone, a noun is one only when the person pressed the button ("Sun" from a radio)
  if (!ctx.always || text.includes(" ")) {
    const c = command("", text, ctx, L);
    if (c) return c;
  }
  let need = null;
  for (const [verb, re] of L.frames) {
    const m = re.exec(text);
    if (!m) continue;
    const target = x(m);
    const r = (OBJECT_VERBS.has(verb) && objectStep(verb, m, ctx, L))
      || (target && ["open", "on", "close", "off", "hide"].includes(verb) && place(verb, target, ctx, L))
      || (target && ["open", "on", "off", "hide", "close", "add"].includes(verb) && command(verb, target.replace(L.article, "").trim(), ctx, L));
    if (r && !r.need) return r;
    need ||= r;
  }
  return need || (ctx.always ? null : studioStep(L.kind.studio.exec(text)?.groups.x || "", ctx, L));
}

function inLanguage(raw, ctx, L) {
  const full = normalize(raw);
  const text = polite(full, L);
  if (!text) return { type: "nothing" };
  if (L.yes.test(full) || L.yes.test(text)) return { type: "nothing" };
  if (ctx.canFix !== false && L.other.test(text)) return { type: "run", steps: [{ do: "fix", other: true }] };
  // never-words and questions first; "never mind", "what can I say" and "stop listening" are commands of their own
  const simple = SIMPLE.some(([k]) => L[k].test(text));
  if (!simple) {
    // only right after something was done by voice, and short: "No models are installed yet" is no correction
    const m = ctx.canFix && text.split(" ").length <= 8 && L.meant.exec(text);
    if (m) return { type: "run", steps: [{ do: "fix", text: asSaid(raw, x(m)) }] };
    if (L.question.test(text) || L.question.test(full)) return null;
  }
  const said = L.askPrefix.exec(text);
  if (said) return { type: "assistant", text: asSaid(raw, said.groups.x), request: true };
  if (text.split(" ").length > 14) return null;
  const r = one(text, ctx, L);
  if (r?.step) return { type: "run", steps: [r.step] };
  if (r?.choose) return r.choose.length > 1 ? { type: "choose", options: r.choose } : { type: "run", steps: [r.choose[0].step] };
  if (r?.need) return { type: "need", what: r.need };
  // "zoom in and show the grid": only when every part is a command
  if (L.and.test(` ${text} `) && !L.never.test(text)) {
    const parts = ` ${text} `.split(new RegExp(L.and.source, "g")).map((s) => s.trim()).filter(Boolean).map((s) => one(polite(s, L), ctx, L));
    if (parts.length > 1 && parts.length <= 4 && parts.every((p) => p?.step && !["stop", "cancel", "fix"].includes(p.step.do))) return { type: "run", steps: parts.map((p) => p.step) };
  }
  return null;
}

/** "No, the logo" after "make the headline bigger": the same step for the other thing, or null. */
export function resolveOther(text, step, ctx) {
  const own = LANGUAGES[ctx.lang] || LANGUAGES.en;
  for (const L of [own, ...Object.values(LANGUAGES).filter((l) => l !== own)]) {
    const s = polite(normalize(text), L);
    if (step.do === "object" && ctx.objects) {
      const t = thing(s, { ...ctx, selection: [], last: step.ids }, L);
      if (t?.several) {
        const rest = t.several.filter((o) => !step.ids.includes(o.id));
        if (rest.length) return { ...step, ids: [rest[0].id], others: rest.slice(1).map((o) => o.id) };
      } else if (t?.ids.length) return { ...step, ids: t.ids, others: t.others };
    }
    const p = ["studio", "panel", "doc", "menu"].includes(step.do) && place("open", s, ctx, L);
    if (p?.step && (step.do !== "panel" || p.step.do !== "panel")) return p.step;
    if (p?.step) return { ...p.step, open: step.open };
  }
  return null;
}

/** The command a recognizer most likely misheard ("Word Studio"), or null. Never for a command that is not certain. */
function meant(text, ctx, L) {
  const s = polite(normalize(text), L);
  const fixed = (L.misheard || []).reduce((a, [re, to]) => a.replace(re, to), s);
  const r = fixed !== s && inLanguage(fixed, ctx, L);
  return r?.type === "run" ? r : null;
}

/** See the head of the file. The language spoken is tried first, then the other ones. */
export function interpret(text, ctx) {
  const own = LANGUAGES[ctx.lang] || LANGUAGES.en;
  for (const L of [own, ...Object.values(LANGUAGES).filter((l) => l !== own)]) {
    const r = inLanguage(text, ctx, L);
    if (r && !(r.type === "choose" && meant(text, ctx, L))) return r;
  }
  const heard = meant(text, ctx, own);
  if (heard) return heard;
  const s = polite(normalize(text), own);
  return { type: "assistant", text: String(text).trim(), request: own.request.test(s) && !own.never.test(s) };
}

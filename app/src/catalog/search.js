// Search of the welcome window, `ofini templates` and the assistant. Pure, no DOM.
//
//   norm(s)                              lower case, without accents, ß → ss
//   searchItems(query, items)  → item[]  items: { name, words?, about? }; the best first, small typing errors allowed
//   parseSize(query)           → { w, h, unit } | null     "60 x 60 mm", "1080x1920", "60 mm round", "8,5 × 11 in"
export const norm = (s) => String(s ?? "").toLowerCase().replace(/ß/g, "ss").normalize("NFKD").replace(/[̀-ͯ]/g, "");

// words that say nothing about the thing itself, English and German
const FILLER = new Set("a an the for of to in on my me i we our with and or from make create need want new some please ein eine einen einem einer der die das den dem des fur zum zur von mit und oder aus mein meine meinen ich wir unser unsere mach mache machen erstelle erstellen brauche will mochte neu neue neuer neues bitte im am auf".split(" "));
const split = (s) => norm(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** True when `a` and `b` differ by at most one typing error: a letter wrong, missing, too many or two swapped. */
export function oneTypo(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const rest = (x, n) => x.slice(i + n);
  return rest(a, 1) === rest(b, 1) || rest(a, 1) === rest(b, 0) || rest(a, 0) === rest(b, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, 2) === rest(b, 2));
}

/** How well a word that was typed meets a word of an item: 1 the same, less for a beginning, a part, a typing error. */
function meets(q, w) {
  if (q === w) return 1;
  if (q.length >= 2 && w.startsWith(q)) return 0.8;
  if (q.length >= 4 && w.length >= 4 && q.startsWith(w)) return 0.6; // "invoices", "Rechnungen"
  if (q.length >= 4 && w.includes(q)) return 0.5; // German compounds: "karte" in "speisekarte"
  if (q.length >= 5 && w.length >= 5 && (oneTypo(q, w) || (w.length > q.length && oneTypo(q, w.slice(0, q.length))))) return 0.45;
  return 0;
}
const best = (q, words) => words.reduce((m, w) => Math.max(m, meets(q, w)), 0);

export function searchItems(query, items) {
  const all = split(query);
  const words = all.filter((w) => !FILLER.has(w) && !/^\d+$|^(px|mm|cm|in)$/.test(w)); // a size is found by parseSize
  const q = words.length ? words : all;
  if (!q.length) return [];
  const hits = [];
  for (const [i, item] of items.entries()) {
    const name = split(item.name);
    const more = split(item.words);
    const about = split(item.about);
    let score = 0;
    let strong = 0;
    let named = false;
    let met = 0;
    for (const w of q) {
      const n = best(w, name) * 3;
      const s = Math.max(n, best(w, more) * 2);
      if (n >= 1.5) named = true;
      const a = best(w, about);
      if (s) strong++;
      if (s || a >= 0.8) met++;
      score += Math.max(s, a);
    }
    // the description alone is enough only when it has every word: "label 60 mm" must not find a news band
    if (!strong && met < q.length) continue;
    // in a sentence one hit on a side word is chance ("round" in "background"), one on the name is not
    if (q.length > 2 && !named && met * 2 < q.length) continue;
    hits.push({ item, i, score: score + (name.join(" ") === q.join(" ") ? 3 : 0) });
  }
  hits.sort((a, b) => b.score - a.score || a.i - b.i);
  const top = hits[0]?.score || 0;
  return hits.filter((x) => x.score >= top * 0.5).map((x) => x.item);
}

const NUM = "(\\d+(?:[.,]\\d+)?)";
const UNIT = "(px|pixel|mm|cm|in|inch|zoll|\")";
const UNITS = { px: "px", pixel: "px", mm: "mm", cm: "cm", in: "in", inch: "in", zoll: "in", '"': "in" };
export function parseSize(query) {
  const s = norm(query);
  const pair = new RegExp(`${NUM}\\s*${UNIT}?\\s*(?:x|×|\\*|by|mal)\\s*${NUM}\\s*${UNIT}?(?![\\p{L}\\d])`, "u").exec(s);
  const one = pair ? null : new RegExp(`(?:^|[^\\d.,])${NUM}\\s*${UNIT}(?![\\p{L}\\d])`, "u").exec(s);
  const m = pair || one;
  if (!m) return null;
  const n = (v) => Number(String(v).replace(",", "."));
  const w = n(m[1]);
  const h = pair ? n(m[3]) : w;
  const given = pair ? m[4] || m[2] : m[2];
  const unit = given ? UNITS[given] : "px";
  // numbers without a unit are a size only when they can be one: "2 x 3 pictures" is not
  if (!given && (w < 16 || h < 16)) return null;
  const mm = { px: 25.4 / 96, mm: 1, cm: 10, in: 25.4 }[unit];
  if (!(w > 0 && h > 0) || w * mm > 6000 || h * mm > 6000) return null;
  return { w, h, unit };
}

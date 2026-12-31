// Applying paragraph and character styles the way layout programs do it. A style replaces the formatting that covers a
// whole paragraph; a single bold word inside keeps its look. `all` removes every local format in the range (Alt+click).
import * as T from "./text-model.js";

export const PARA_KEYS = ["align", "lineHeight", "spaceBefore", "spaceAfter", "indentFirst", "indentLeft", "indentRight", "hyphenate", "keepWithNext", "keepLinesTogether", "bullet", "dropCap"];
export const CHAR_KEYS = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "color", "underline", "strike", "tracking", "baselineShift", "caps"];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const without = (attrs, keys) => {
  const out = Object.fromEntries(Object.entries(attrs || {}).filter(([k]) => !keys.includes(k)));
  return Object.keys(out).length ? out : undefined;
};
const withAttrs = (o, attrs) => {
  const { attrs: _, ...rest } = o;
  return attrs ? { ...rest, attrs } : rest;
};
/** Character keys with one local value in every run of the paragraph. */
const wholeKeys = (p) => CHAR_KEYS.filter((k) => p.runs.length && p.runs.every((r) => r.attrs?.[k] !== undefined && same(r.attrs[k], p.runs[0].attrs[k])));

/** Calls `fn(paragraph)` for the paragraphs [from, to) touches, like T.applyParaStyle, and returns the new story. */
function mapParagraphs(story, from, to, fn) {
  const first = T.paragraphAt(story, from).index;
  let last = T.paragraphAt(story, to).index;
  if (last > first && T.paragraphAt(story, to).start === to) last--;
  return { paragraphs: story.paragraphs.map((p, i) => (i >= first && i <= last ? fn(p) : p)) };
}

export function applyParagraphStyle(story, from, to, id, { all = false } = {}) {
  const cleared = mapParagraphs(story, from, to, (p) => {
    const keys = all ? CHAR_KEYS : wholeKeys(p);
    return { ...withAttrs(p, without(p.attrs, PARA_KEYS)), styleId: id, runs: p.runs.map((r) => withAttrs(r, without(r.attrs, keys))) };
  });
  return T.normalizeStory(cleared);
}

/** A character style replaces the local format of the characters it is applied to. */
export function applyCharacterStyle(story, from, to, id) {
  const none = Object.fromEntries(CHAR_KEYS.map((k) => [k, undefined]));
  return T.applyCharStyle(T.applyCharAttrs(story, from, to, none), from, to, id);
}

/** The styles at an offset and whether the text differs from them: `{ paragraph, character, local }`. */
export function stylesAt(story, offset) {
  const p = story.paragraphs[T.paragraphAt(story, offset).index];
  const run = T.getStyleAt(story, offset);
  const has = (o, keys) => keys.some((k) => o?.[k] !== undefined);
  return { paragraph: p.styleId || null, character: run.styleId || null, local: has(p.attrs, PARA_KEYS) || has(run.attrs, CHAR_KEYS) };
}

// Reads a version's section from CHANGELOG.md (Keep a Changelog) for the "What is new" block on the home page.

import { readFileSync } from "node:fs";
import { WHATS_NEW } from "../../app/src/ui/whats-new.js";

/**
 * @param {string} text CHANGELOG.md
 * @returns {{ version: string, title: string, body: string }[]} released versions, newest first
 */
export function parseChangelog(text) {
  const out = [];
  const re = /^## \[(\d+\.\d+\.\d+[^\]]*)\]\s*(?:[—–-]\s*(.*))?$/gm;
  const heads = [...String(text).matchAll(re)];
  heads.forEach((m, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : text.length;
    const next = text.slice(m.index + m[0].length, end).search(/^## /m);
    const body = text.slice(m.index + m[0].length, next < 0 ? end : m.index + m[0].length + next);
    out.push({ version: m[1], title: (m[2] ?? "").trim(), body });
  });
  return out;
}

/** Plain text of a Markdown snippet: links, emphasis and code marks removed. */
export function plain(s) {
  return String(s)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The headline items of a version: the bold lead of each "Added" bullet (or its first clause).
 * @param {{ body: string }} section
 * @param {number} max
 * @returns {string[]}
 */
export function highlights(section, max = 4) {
  const added = /^### Added\s*$([\s\S]*?)(?=^### |(?![\s\S]))/m.exec(section.body)?.[1] ?? section.body;
  const items = [];
  for (const line of added.split(/\r?\n/)) {
    const m = /^- (.*)$/.exec(line);
    if (!m) continue;
    const bold = /^\*\*(.+?)\*\*/.exec(m[1]);
    let text = bold ? bold[1] : m[1].split(/:\s|\s\(/)[0];
    text = plain(text).replace(/[.:]$/, "");
    if (text.length > 90) text = `${text.slice(0, 88).replace(/\s+\S*$/, "")}…`;
    items.push(text);
    if (items.length >= max) break;
  }
  return items;
}

/**
 * The app's own "What's new" titles for a version in another language, from the app's translations. The site says "Sie",
 * so lines that address the reader as "du" are left out. Null when there is nothing in that language.
 * @returns {{ title: string|null, items: string[] }|null}
 */
export function ownNews(version, lang, max = 4) {
  const entry = WHATS_NEW.find((v) => v.version === version);
  if (lang === "en" || !entry) return null;
  const words = JSON.parse(readFileSync(new URL(`../../app/src/i18n/locales/${lang}.json`, import.meta.url), "utf8"));
  const say = (s) => (words[s] && !/\b(du|dich|dir|dein\w*)\b/i.test(words[s]) ? words[s] : null);
  const items = entry.items.map((i) => say(i.title)).filter(Boolean).slice(0, max);
  return items.length ? { title: say(entry.title), items } : null;
}

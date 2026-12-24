// Try a regular expression on a text: matches, groups, replacement, and what it means in plain words.
import { N_, tr } from "../../_shared/text.js";
import { effort, explain, parse } from "./lib-parse.js";
import {} from "../../_shared/tools.js";

const EXAMPLE = "Anna Weber, anna.weber@example.com, +49 30 1234567\nBen Ortiz, ben@example.org, 2027-03-14, #ff8800\nhttps://example.com/shop?item=12  EUR 1,299.00";
export const PRESETS = [
  { id: "email", label: N_("E-mail address"), pattern: "[\\w.+\\-]+@[\\w\\-]+(?:\\.[\\w\\-]+)+" },
  { id: "url", label: N_("Web address"), pattern: "https?://[^\\s\"'<>]+" },
  { id: "phone", label: N_("Phone number"), pattern: "\\+?\\d[\\d ()/\\-]{6,}\\d" },
  { id: "date", label: N_("Date like 2027-03-14"), pattern: "(?<year>\\d{4})-(?<month>\\d{2})-(?<day>\\d{2})" },
  { id: "number", label: N_("Number"), pattern: "-?\\d+(?:[.,]\\d+)*" },
  { id: "color", label: N_("Color like #ff8800"), pattern: "#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\\b" },
  { id: "word", label: N_("Double word"), pattern: "\\b(\\w+)\\s+\\1\\b" },
  { id: "spaces", label: N_("Several spaces"), pattern: " {2,}" },
  { id: "blank", label: N_("Empty line"), pattern: "^\\s*$\\n?" },
];

const flagsOf = (v) => `g${v.upper ? "" : "i"}${v.lines ? "m" : ""}${v.dot ? "s" : ""}`;

export function test(v) {
  if (!v.pattern) throw new Error(tr("Enter an expression or choose an example."));
  const flags = flagsOf(v);
  let re;
  try {
    re = new RegExp(v.pattern, flags);
  } catch (e) {
    throw new Error(tr("This expression has a mistake: {reason}", { reason: e.message.replace(/^Invalid regular expression: (\/.*\/\w*: )?/, "") }));
  }
  const tree = parse(v.pattern, flags);
  const words = explain(tree);
  const code = `/${re.source}/${flags}`;
  const work = effort(tree, flags, v.text);
  if (work.tooMuch) return { text: "", words, matches: [], notes: [{ kind: "error", text: tr("This expression needs so much time with this text that it could freeze a program. Usually a repetition inside a repetition is the reason, such as (a+)+.") }], data: { code, tooSlow: true } };
  const matches = [...v.text.matchAll(re)].slice(0, 2000).map((m) => ({ index: m.index, text: m[0], groups: m.slice(1), ...(m.groups && { named: { ...m.groups } }) }));
  const replaced = v.replace ? v.text.replace(re, v.with.replace(/\\n/g, "\n").replace(/\\t/g, "\t")) : null;
  const notes = [matches.length ? { kind: "ok", text: tr("{n, plural, one {# match} other {# matches}}", { n: matches.length }) } : { kind: "warning", text: tr("Nothing in the text matches.") }];
  if (matches.some((m) => !m.text)) notes.push({ kind: "warning", text: tr("It also matches empty places. Usually a * should be a +.") });
  return { text: replaced ?? matches.map((m) => m.text).join("\n"), name: "matches.txt", words, matches, notes, data: { code, matches: matches.slice(0, 200), explanation: words.map((w) => "  ".repeat(w.depth) + w.text) } };
}

export const CONTROLS = [
  { name: "example", label: "Example", type: "select", default: "", options: [{ value: "", label: "My own" }, ...PRESETS.map((p) => ({ value: p.id, label: p.label }))], about: "Leave empty; examples are for people" },
  { name: "pattern", label: "Expression", type: "text", code: true, default: PRESETS[0].pattern, about: "The regular expression without slashes" },
  { name: "text", label: "Text to search", type: "textarea", code: true, rows: 5, default: EXAMPLE },
  { name: "replace", label: "Replace the matches", type: "switch", default: false },
  { name: "with", label: "Replace with", type: "text", code: true, default: "", when: (v) => v.replace, hint: "$1 is the first group, $& the whole match, \\n a line break." },
  { name: "upper", label: "Upper and lower case matter", type: "switch", default: true, more: true },
  { name: "lines", label: "^ and $ work for every line", type: "switch", default: true, more: true },
  { name: "dot", label: "The point also stands for line breaks", type: "switch", default: false, more: true },
];
export const TOOLS = { test: { description: "Tests a regular expression (JavaScript) on a text: lists matches and groups, replaces, explains the expression in plain words, and refuses expressions that could freeze a program. Output: the replaced text, or one match per line.", controls: CONTROLS, run: test } };

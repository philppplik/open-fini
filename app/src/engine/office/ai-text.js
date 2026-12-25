// Text written by an AI model → Office content. Models like to write Markdown (and sometimes the two characters "\n" or
// a fence around the whole answer) where an app expects plain text. Every way such text enters Office goes through
// here: tools of Vibe, agents and MCP, and "Insert into the document" in the chat. Text a person typed never does.
//
//   aiDocument(text)        → { doc }: headings, lists, tables, quotes, code, footnotes, formulas as real content
//   aiRuns(text)            → runs of one paragraph (bold, italic, code, links, formulas); no blocks
//   aiLines(text, o)        → { text, spans, levels }: line by line, for slides, boards and notes
//   aiCell(text)            → a spreadsheet value without marks; formulas stay as they are
//   hasInline / hasBlocks / looksLikeMarkdown, adopt(model, doc) → content of another document under fresh ids
//
// Marks that are meant stay: "C#", "5 * 3", "a_b", "List<String>", "24. Dezember", "$5 and $10", anything in code. Pure.
import { readMarkdown } from "./markdown.js";
import { addMedia } from "./media.js";
import { isText, mergeRuns, uid } from "./model.js";

const CODE = /(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]+`)/;
/** Applies `fn` to everything that is not code. */
const outsideCode = (s, fn) => s.split(CODE).map((part, i) => (i % 2 ? part : fn(part))).join("");

// ------------------------------------------------------------------------------------------------ clean-up

// commands of TeX that begin like an escaped line break or tab
const TEX_N = /^n(u|e|eq|ot|otin|i|abla|atural|earrow|warrow|mid|less|gtr|eg|exists|subseteq|leq|geq|olimits|onumber|ewline|ewcommand|ormalsize)(?![a-z])/;

/** The two characters "\n" (and "\t", "\r") that a model escaped once too often become real ones. Paths and TeX stay. */
export function unescapeBreaks(text) {
  const s = String(text ?? "");
  if (!/\\[nrt]/.test(s)) return s;
  const single = !s.includes("\n");
  return outsideCode(s, (part) =>
    part.replace(/(\\r)?\\n|\\t|\\r/g, (m, r, at, all) => {
      const before = all.slice(0, at);
      const after = all.slice(at + m.length);
      if (before.endsWith("\\")) return m;
      const token = /[^\s]*$/.exec(before)[0];
      if (/(?:^|\W)[A-Za-z]:(?:\\|$)|^\\\\/.test(token)) return m; // C:\new, \\server\new
      if (/["'“„»(]$/.test(before) && /^["'”“«)]/.test(after)) return m; // the text speaks about "\n"
      if (m === "\\n" && TEX_N.test(`n${after}`)) return m;
      if (m === "\\n" && / $/.test(before) && /^ [a-z]/.test(after)) return m; // "use \n for a new line"
      const letter = /^[a-zäöüß]/.test(after);
      if (m === "\\t") return !letter && (single || /(^|\n|\\n)$/.test(before)) ? "\t" : m;
      if (letter && !single) return m;
      return m === "\\r" ? "" : "\n";
    }));
}

/** Removes a fence around the whole answer and fences that were never closed or opened. */
export function dropFences(text) {
  let s = String(text ?? "");
  if (!s.includes("```")) return s;
  const whole = /^\s*```[ \t]*(markdown|md|text|txt|plaintext|)[ \t]*\n([\s\S]*?)\n?```\s*$/i.exec(s);
  if (whole && !/^[ \t]*```/m.test(whole[2]) && (whole[1] || looksLikeMarkdown(whole[2]))) return whole[2];
  // ```markdown around text that has code blocks of its own
  const outer = /^\s*```[ \t]*(?:markdown|md)[ \t]*\n([\s\S]*?)\n```\s*$/i.exec(s);
  if (outer && (outer[1].match(/^[ \t]*```/gm) || []).length % 2 === 0) return outer[1];
  if ((s.match(/^[ \t]*```/gm) || []).length % 2) {
    if (/^\s*```[ \t]*(markdown|md|text|txt)?[ \t]*\n/i.test(s)) s = s.replace(/^\s*```[^\n]*\n/, "");
    else if (/\n[ \t]*```$/.test(s.trimEnd())) s = s.trimEnd().slice(0, -3).trimEnd();
  }
  return s;
}

const TAGS = "a|abbr|b|blockquote|br|code|del|details|div|em|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|q|s|small|span|strike|strong|sub|summary|sup|table|tbody|td|tfoot|th|thead|tr|u|ul";
const NO_TAG = new RegExp(`<(?!/?(?:${TAGS})(?:[\\s/>])|!--|https?:|mailto:|[\\w.+-]+@[\\w-]+\\.)`, "gi");
const MONTH = /^(Jan|Feb|M[aä]r|Apr|Ma[iy]|Jun|Jul|Aug|Sep|O[ck]t|Nov|De[cz])/i;

/** Guards what only looks like a mark. */
const guard = (s) =>
  outsideCode(s, (part) => part
    .replace(NO_TAG, "\\<") // List<String>, a <b
    .replace(/(?<=[\w)\]])\*(?=[\w([])(?<!\*\*)(?!\*)/g, "\\*") // 5*3*2
    .replace(/\\\(([\s\S]{1,2000}?)\\\)/g, (m, x) => `$${x.trim()}$`) // \( … \) and \[ … \]
    .replace(/\\\[([\s\S]{1,2000}?)\\\]/g, (m, x) => ["$$", x.trim(), "$$"].join(""))
    .replace(/__([a-z]+)__/g, "\\_\\_$1\\_\\_") // __init__
    // "**Note: **text" and "**Note:**text" are no bold text by the rules of Markdown
    .replace(/\*\*([^\s*][^*\n]*)\*\*(\w?)/g, (m, x, next) => {
      const word = x.trimEnd();
      return word === x && !(next && /[^\w\s]$/.test(x)) ? m : `**${word}** ${next}`;
    }));

/** Markdown that a model wrote, tidied so that the Markdown reader understands it. */
export function normalizeAi(text) {
  const s = dropFences(unescapeBreaks(dropFences(String(text ?? "").replace(/\r\n?/g, "\n"))));
  const numbers = new Set([...s.matchAll(/^[ \t]*(\d{1,9})[.)]\s/gm)].map((m) => Number(m[1])));
  return outsideCode(guard(s), (part) => part
    .replace(/^( {0,3}#{2,6})(?=[^\s#])/gm, "$1 ") // "##Title"
    .replace(/^([ \t]*)[•·▪‣◦][ \t]+/gm, "$1- ")
    // a date or a year at the start of a line is no list
    .replace(/^([ \t]*)(\d{1,9})([.)])(?=\s+(\S+))/gm, (m, sp, n, dot, word) => (MONTH.test(word) || (Number(n) !== 1 && !numbers.has(n - 1) && !numbers.has(Number(n) + 1)) ? `${sp}${n}\\${dot}` : m)));
}

// ------------------------------------------------------------------------------------------------ detection

const INLINE = /\*\*[^\s*][^*]*\*\*|__[^\s_][^_]*__|(?<![\w*])\*[^\s*][^*\n]*\*(?![\w*])|(?<![\w_])_[^\s_][^_\n]*_(?![\w_])|~~[^~\n]+~~|`[^`\n]+`|!?\[[^\]\n]{1,500}\]\([^)\s]+(?: "[^"\n]*")?\)|\\\(|\\\[|(?<![\w$\\])\$(?!\s)[^$\n]+(?<!\s)\$(?!\d)|<\/?(?:b|i|u|em|strong|br|sub|sup|mark|code)\s*\/?>|\\[*_`#~[\]<>|]/i;
const BLOCK = /^ {0,3}#{1,6}[ \t]+\S|^ {0,3}#{2,6}[^\s#]|^[ \t]*[-*+•][ \t]+\S|^[ \t]*\d{1,3}[.)][ \t]+\S|^ {0,3}>[ \t]?\S|^ {0,3}(?:```|~~~)|^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$|^[ \t]*(?:\|[ \t]*)?:?-{2,}:?[ \t]*\|[-:| \t]*$|^\$\$|^\[\^[^\]]+\]:/m;

export const hasInline = (text) => INLINE.test(String(text ?? ""));
/** True for text with headings, lists, tables, quotes, code blocks or several paragraphs. */
export const hasBlocks = (text) => BLOCK.test(text) || /\S\n[ \t]*\n\s*\S/.test(text);

/** Careful: true only when a text is clearly Markdown and not code. For offers to people, who may mean the marks. */
export function looksLikeMarkdown(text) {
  const s = String(text ?? "").slice(0, 200_000);
  const plain = s.split(CODE).filter((_, i) => i % 2 === 0).join("");
  const count = (re) => (plain.match(re) || []).length;
  const code = count(/[;{}]\s*$/gm) + count(/^[ \t]*(?:import|from|def|class|function|const|let|var|return|if|for|#include|#!\/)\b.*$/gm);
  const lines = Math.max(1, count(/^.*\S.*$/gm));
  if (code / lines > 0.2) return false;
  const headings = count(/^ {0,3}#{1,6}[ \t]+\S/gm);
  const items = count(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+\S/gm);
  const inline = count(/\*\*[^\s*][^*\n]*\*\*|\[[^\]\n]{1,500}\]\(https?:[^)\s]+\)|~~[^~\n]+~~/g);
  const table = /^[ \t]*(?:\|[ \t]*)?:?-{2,}:?[ \t]*\|[-:| \t]*$/m.test(plain);
  return table || inline > 0 || headings > 1 || (headings === 1 && lines > 1) || items > 2 || (/^```/m.test(s) && lines > 1);
}

// ------------------------------------------------------------------------------------------------ formulas

const SYMBOLS = Object.fromEntries("alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ tau τ upsilon υ phi φ varphi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Phi Φ Psi Ψ Omega Ω times × cdot · div ÷ pm ± mp ∓ leq ≤ le ≤ geq ≥ ge ≥ neq ≠ ne ≠ approx ≈ equiv ≡ sim ∼ propto ∝ infty ∞ partial ∂ nabla ∇ sum ∑ prod ∏ int ∫ oint ∮ in ∈ notin ∉ subset ⊂ subseteq ⊆ cup ∪ cap ∩ emptyset ∅ forall ∀ exists ∃ to → rightarrow → leftarrow ← Rightarrow ⇒ Leftarrow ⇐ leftrightarrow ↔ Leftrightarrow ⇔ implies ⇒ iff ⇔ mapsto ↦ ldots … cdots ⋯ dots … circ ° degree ° ast ∗ star ⋆ neg ¬ land ∧ lor ∨ wedge ∧ vee ∨ perp ⊥ parallel ∥ angle ∠ hbar ℏ ell ℓ Re ℜ Im ℑ langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉ mid | ll ≪ gg ≫".split(" ").reduce((a, x, i, all) => (i % 2 ? a : [...a, [x, all[i + 1]]]), []));
const SPACED = /^[=<>≤≥≠≈≡∼∝→←⇒⇐↔⇔∈∉⊂⊆×÷±∓]$/;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A formula in one line: x^2 with a raised 2, \frac{a}{b} as a/b, Greek letters and signs as characters. */
export function texToHtml(tex) {
  const src = String(tex ?? "").replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}|&/g, "");
  let i = 0;
  const group = () => {
    while (src[i] === " ") i++;
    if (src[i] !== "{") return atom();
    i++;
    const out = run("}");
    i++;
    return out;
  };
  const plainLength = (x) => x.replace(/<[^>]+>|&\w+;/g, "x").trim().length;
  const paren = (x) => (/[\s+\-−=×·/]/.test(x.split(/<[^>]*>/).join("").trim()) && plainLength(x) > 1 ? `(${x.trim()})` : x);
  function atom() {
    const c = src[i++];
    if (c === undefined) return "";
    if (c === "^" || c === "_") {
      const tag = c === "^" ? "sup" : "sub";
      const x = group();
      return x === "°" ? x : `<${tag}>${x.trim()}</${tag}>`;
    }
    if (c === "{") {
      const out = run("}");
      i++;
      return out;
    }
    if (c === "\\") {
      const m = /^[A-Za-z]+/.exec(src.slice(i));
      if (!m) {
        const n = src[i++];
        return n === "\\" ? "<br>" : /[,;:! ]/.test(n || "") ? (n === "!" ? "" : " ") : esc(n || "");
      }
      i += m[0].length;
      const name = m[0];
      if (/^[dt]?frac$/.test(name)) return `${paren(group())}/${paren(group())}`;
      if (name === "binom") return `(${group()} ${group()})`;
      if (name === "sqrt") {
        const n = /^\[([^\]]*)\]/.exec(src.slice(i));
        if (n) i += n[0].length;
        const x = group();
        return `${n ? `<sup>${esc(n[1])}</sup>` : ""}√${plainLength(x) > 1 ? `(${x})` : x}`;
      }
      if (/^(text|mathrm|textbf|mathbf|operatorname|textit|mathit|mbox)$/.test(name)) {
        const t = /^\s*\{([^{}]*)\}/.exec(src.slice(i));
        if (!t) return "";
        i += t[0].length;
        return /bf$/.test(name) ? `<strong>${esc(t[1])}</strong>` : esc(t[1]);
      }
      if (/^(left|right|big|Big|bigg|Bigg|displaystyle|limits|nolimits)$/.test(name)) {
        if (/^(left|right)$/.test(name) && src[i] === ".") i++;
        return "";
      }
      if (/^(quad|qquad)$/.test(name)) return "  ";
      if (/^(hat|bar|vec|tilde|dot|overline)$/.test(name)) {
        const mark = { hat: "\u0302", bar: "\u0304", overline: "\u0304", vec: "\u20d7", tilde: "\u0303", dot: "\u0307" }[name];
        return group().replace(/(\w)(?![^<]*>)/, `$1${mark}`);
      }
      if (Object.hasOwn(SYMBOLS, name)) return SPACED.test(SYMBOLS[name]) ? ` ${SYMBOLS[name]} ` : SYMBOLS[name];
      return name; // \sin, \log, \max …
    }
    if (/[A-Za-z]/.test(c)) return `<em>${c}</em>`;
    if (c === "-") return "−";
    if (SPACED.test(c)) return ` ${esc(c)} `;
    return esc(c);
  }
  function run(end) {
    let out = "";
    while (i < src.length && src[i] !== end) out += atom();
    return out;
  }
  return run(null).replace(/<\/em><em>/g, "").replace(/[ \t\n]{2,}/g, " ").trim();
}

const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
/** Formulas as text; no space after a line break. */
const tidy = (html) =>
  html.replace(/<br>\n/g, "<br>").replace(/<(span|div) class="tex-math[^>]*? data-tex="([^"]*)"[^>]*>[^<]*<\/\1>/g, (m, tag, tex) => (tag === "div" ? `<p>${texToHtml(unesc(tex))}</p>` : `<span>${texToHtml(unesc(tex))}</span>`));

// ------------------------------------------------------------------------------------------------ documents

/** Models end lines on purpose, except in text that is wrapped at a fixed width. */
const wrapped = (s) => {
  const inner = s.split("\n").filter((l, i, a) => l.trim() && a[i + 1]?.trim() && !BLOCK.test(l) && !BLOCK.test(a[i + 1]));
  return inner.length > 1 && inner.every((l) => l.length > 55 && l.length < 125);
};

const read = (source) => readMarkdown(source, { markdown: { math: true, breaks: !wrapped(source) }, html: tidy }).doc;

/** A text of a model as document content; `doc.blocks` has no empty paragraph at the end. */
export function aiDocument(text) {
  const doc = read(`\n${normalizeAi(text)}`); // the first line is never a file header
  const blocks = doc.blocks.map((b) => {
    // "## **Title**": the style is bold already
    if (b.type !== "paragraph" || !/^(Heading|Title)/.test(b.style || "") || !b.runs.every((r) => !isText(r) || r.b || !r.text.trim())) return b;
    return { ...b, runs: mergeRuns(b.runs.map(({ b: _, ...r }) => r)) };
  });
  while (blocks.length > 1 && blocks.at(-1).type === "paragraph" && !blocks.at(-1).runs.length) blocks.pop();
  return { ...doc, blocks };
}

/** Text without block structure as runs: used where the caller already knows that it is one paragraph or cell. */
export function aiRuns(text) {
  const s = unescapeBreaks(String(text ?? "").replace(/\r\n?/g, "\n"));
  const plain = () => s.split("\n").flatMap((l, i) => [...(i ? [{ type: "break" }] : []), ...(l ? [{ text: l }] : [])]);
  if (!hasInline(s)) return plain();
  // the start of a line means nothing here: "- 5 °C", "1. place", "# 3", "> 10"
  const flat = guard(s).replace(/^([ \t]*)([-+#>|=]|\*(?=[ \t]))/gm, "$1\\$2").replace(/^([ \t]*\d{1,9})([.)])/gm, "$1\\$2").replace(/\n(?:[ \t]*\n)+/g, "\n");
  const doc = readMarkdown(flat.trim(), { markdown: { math: true, breaks: true }, html: tidy }).doc;
  if (doc.blocks.length !== 1 || doc.blocks[0].type !== "paragraph") return plain();
  return doc.blocks[0].runs;
}

/** The text as lines of runs, for places without lists and tables (text boxes, the middle of a sentence). */
export function aiParas(text) {
  const lines = (runs) => runs.reduce((out, r) => (r.type === "break" ? out.push([]) : isText(r) && out.at(-1).push(r), out), [[]]);
  return aiDocument(text).blocks.flatMap((b) => {
    if (b.type === "table") return b.rows.map((row) => row.cells.flatMap((c, i) => [...(i ? [{ text: " · " }] : []), ...c.blocks.flatMap((p) => p.runs.filter(isText))]));
    return b.type === "paragraph" ? lines(b.list ? [{ text: "• " }, ...b.runs] : b.runs) : [];
  });
}

/** Brings blocks of `doc` into `model` with its pictures, footnotes and lists under ids that are free there. */
export function adopt(model, doc) {
  const m = { ...model, media: { ...model.media }, footnotes: { ...model.footnotes } };
  const media = new Map(Object.entries(doc.media || {}).map(([id, x]) => [id, addMedia(m, x, "img")]));
  const notes = new Map();
  const lists = new Map();
  const runs = (l) => l.map((r) => (r.type === "image" ? { ...r, media: media.get(r.media) || r.media } : r.type === "footnote" ? { ...r, id: notes.get(r.id) || r.id } : r));
  for (const [id, note] of Object.entries(doc.footnotes || {})) {
    notes.set(id, uid("fn"));
    m.footnotes[notes.get(id)] = note;
  }
  const block = (b) => {
    if (b.type === "table") return { ...b, rows: b.rows.map((row) => ({ ...row, cells: row.cells.map((c) => ({ ...c, blocks: c.blocks.map(block) })) })) };
    if (b.type !== "paragraph") return b;
    if (b.list && !lists.has(b.list.id)) lists.set(b.list.id, uid("v"));
    return { ...b, runs: runs(b.runs), ...(b.list ? { list: { ...b.list, id: lists.get(b.list.id) } } : {}) };
  };
  return { model: m, blocks: doc.blocks.map(block) };
}

// ------------------------------------------------------------------------------------------------ plain apps

const runText = (r) => (isText(r) ? r.text : r.type === "break" ? "\n" : "");

/**
 * Line by line: slides, boards and notes have paragraphs but no styles. `bullets`: "level" (the box draws bullets; the
 * indent becomes the level), "dot" (a "•" in the text) or "keep".
 */
export function aiLines(text, { bullets = "dot" } = {}) {
  const s = dropFences(unescapeBreaks(dropFences(String(text ?? "").replace(/\r\n?/g, "\n"))));
  if (!hasInline(s) && !BLOCK.test(s)) return { text: s, spans: [], levels: [], changed: s !== text };
  let out = "";
  const spans = [];
  const levels = [];
  let fence = false;
  let first = true;
  for (const line of s.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    const table = !fence && /^\s*\|.*\|\s*$/.test(line);
    if (!fence && /-{2,}/.test(line) && /^\s*(?:\|[ \t]*)?:?-{2,}:?[ \t]*(\|[-:| \t]*)?$/.test(line)) continue; // a rule or the line under a table head
    let body = line;
    let level = 0;
    let head = false;
    let lead = "";
    if (!fence) {
      const h = /^ {0,3}(?:#{1,6}[ \t]+|#{2,6}(?=[^\s#]))(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
      const li = /^([ \t]*)[-*+•][ \t]+(.*)$/.exec(line);
      const num = /^([ \t]*)(\d{1,3}[.)][ \t]+.*)$/.exec(line);
      if (h) [body, head] = [h[1], true];
      else if (li || num) {
        const indent = (li || num)[1].replace(/\t/g, "  ").length;
        level = Math.min(8, (li || num)[1].includes("\t") ? (li || num)[1].match(/\t/g).length : Math.ceil(indent / 4) || (indent ? 1 : 0));
        body = (li || num)[2];
        if (bullets === "dot") lead = "   ".repeat(level) + (li ? "• " : "");
        else if (bullets === "keep") lead = li ? /^[ \t]*[-*+•][ \t]+/.exec(line)[0] : (li || num)[1];
      } else if (/^ {0,3}>[ \t]?/.test(line)) body = line.replace(/^ {0,3}>[ \t]?/, "");
      else if (table) body = line.trim().slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim()).join(" · ");
      else if (bullets === "level") {
        level = Math.min(8, /^\t*/.exec(line)[0].length);
        body = line.replace(/^\t+/, "");
      }
    }
    if (!first) out += "\n";
    first = false;
    levels.push(level);
    out += lead;
    const start = out.length;
    for (const r of fence ? [{ text: body }] : aiRuns(body)) {
      const from = out.length;
      out += runText(r).replace(/\n/g, " ");
      const f = { ...(r.b ? { bold: true } : {}), ...(r.i ? { italic: true } : {}), ...(r.u && !r.link ? { underline: true } : {}), ...(r.font ? { font: r.font } : {}) };
      if (out.length > from && Object.keys(f).length) spans.push({ start: from, end: out.length, ...f });
    }
    if (head && out.length > start) {
      while (spans.length && spans.at(-1).start >= start) spans.pop();
      spans.push({ start, end: out.length, bold: true });
    }
  }
  return { text: out, spans, levels: levels.some(Boolean) ? levels : [], changed: out !== text };
}

/** Only the text of aiLines. */
export const aiPlain = (text, o) => aiLines(text, o).text;

/** A value for a spreadsheet cell: marks around text go; formulas, numbers and everything else stay as written. */
export function aiCell(value) {
  if (typeof value !== "string" || /^\s*[='@]/.test(value)) return value;
  const s = unescapeBreaks(value);
  return hasInline(s) ? aiRuns(s).map(runText).join("") : s;
}

// Reads a regular expression into a tree, says in plain words what it does, and counts how much work it is. The counting
// matcher tries alternatives in the same order as the browser, so an expression that would freeze the app is found before it runs.
import { tr } from "../../_shared/text.js";

/** Pattern → tree. Nodes: seq, alt, char, set, any, group, back, look, edge, repeat. Expects a pattern RegExp accepts. */
export function parse(src, flags = "") {
  let i = 0;
  let groups = 0;
  const alt = () => {
    const items = [seq()];
    while (src[i] === "|") i++, items.push(seq());
    return items.length > 1 ? { t: "alt", items } : items[0];
  };
  const seq = () => {
    const items = [];
    while (i < src.length && src[i] !== "|" && src[i] !== ")") items.push(repeat(atom()));
    return { t: "seq", items };
  };
  const repeat = (node) => {
    const m = /^(?:([*+?])|\{(\d+)(,?)(\d*)\})(\??)/.exec(src.slice(i));
    if (!m) return node;
    i += m[0].length;
    const [min, max] = m[1] ? [m[1] === "+" ? 1 : 0, m[1] === "?" ? 1 : Infinity] : [Number(m[2]), m[3] ? (m[4] ? Number(m[4]) : Infinity) : Number(m[2])];
    return { t: "repeat", node, min, max, lazy: !!m[5] };
  };
  const atom = () => {
    const c = src[i];
    if (c === "(") {
      i++;
      const m = /^\?(?:([:=!])|<([=!])|<([^>]+)>)/.exec(src.slice(i));
      if (m) i += m[0].length;
      const g = m && !m[3] ? null : ++groups;
      const node = alt();
      i++; // )
      if (m?.[1] === ":") return { t: "group", node };
      if (m && !m[3]) return { t: "look", node, behind: !!m[2], not: (m[1] || m[2]) === "!" };
      return { t: "group", node, n: g, name: m?.[3] };
    }
    if (c === "[") {
      const start = i++;
      if (src[i] === "^") i++;
      while (i < src.length && src[i] !== "]") i += src[i] === "\\" ? 2 : 1;
      i++;
      return { t: "set", src: src.slice(start, i) };
    }
    if (c === "^" || c === "$") return i++, { t: "edge", src: c };
    if (c === ".") return i++, { t: "any", src: "." };
    if (c === "\\") {
      const m = /^\\(?:(u\{[0-9a-f]+\}|u[0-9a-f]{4}|x[0-9a-f]{2}|c[a-z])|([pP]\{[^}]*\})|k<([^>]+)>|([1-9]\d*)|([bB])|(.))/i.exec(src.slice(i));
      if (!m) return i++, { t: "char", src: "\\\\" };
      i += m[0].length;
      if (m[5]) return { t: "edge", src: m[0] };
      if (m[3] || m[4]) return { t: "back", ref: m[3] || Number(m[4]) };
      if (m[2] || /[dDwWsS]/.test(m[6] || "")) return { t: "set", src: m[0] };
      return { t: "char", src: m[0] };
    }
    const ch = flags.includes("u") ? String.fromCodePoint(src.codePointAt(i)) : c;
    i += ch.length;
    return { t: "char", src: ch };
  };
  return alt();
}

/**
 * Steps a search for all matches needs, up to `budget`. → { steps, tooMuch }
 * One position of the text is one step for each part that is tried there.
 */
export function effort(tree, flags, text, budget = 3_000_000) {
  let steps = 0;
  const f = flags.replace(/[gy]/g, "");
  const tests = new Map();
  const one = (node, at) => {
    if (at >= text.length) return false;
    let re = tests.get(node);
    if (!re) tests.set(node, (re = { re: new RegExp(`^(?:${node.src})$`, f.replace("m", "")), seen: new Map() }));
    const ch = text[at];
    if (!re.seen.has(ch)) re.seen.set(ch, re.re.test(ch));
    return re.seen.get(ch);
  };
  const single = (n) => n.t === "char" || n.t === "set" || n.t === "any";
  const caps = new Map();
  const tick = (n = 1) => {
    if ((steps += n) > budget) throw new RangeError("budget");
  };
  const word = (at) => at >= 0 && at < text.length && /\w/.test(text[at]);
  const run = (n, at, next) => {
    tick();
    switch (n.t) {
      case "char": case "set": case "any":
        return one(n, at) && next(at + 1);
      case "seq": {
        const go = (k, p) => (k === n.items.length ? next(p) : run(n.items[k], p, (q) => go(k + 1, q)));
        return go(0, at);
      }
      case "alt":
        return n.items.some((it) => run(it, at, next));
      case "group":
        return run(n.node, at, (p) => {
          const before = [caps.get(n.n), caps.get(n.name)];
          if (n.n) caps.set(n.n, [at, p]), n.name && caps.set(n.name, [at, p]);
          if (next(p)) return true;
          if (n.n) caps.set(n.n, before[0]), n.name && caps.set(n.name, before[1]);
          return false;
        });
      case "back": {
        const c = caps.get(n.ref);
        const s = c ? text.slice(c[0], c[1]) : "";
        tick(s.length);
        return text.startsWith(s, at) && next(at + s.length);
      }
      case "edge": {
        const line = flags.includes("m");
        const ok = n.src === "^" ? at === 0 || (line && /[\n\r\u2028\u2029]/.test(text[at - 1])) : n.src === "$" ? at === text.length || (line && /[\n\r\u2028\u2029]/.test(text[at])) : (word(at - 1) !== word(at)) === (n.src === "\\b");
        return ok && next(at);
      }
      case "look": {
        let ok = false;
        if (!n.behind) ok = run(n.node, at, () => true);
        else for (let s = at; s >= 0 && !ok; s--) ok = run(n.node, s, (p) => p === at);
        return ok !== n.not && next(at);
      }
      default: { // repeat
        const { node, min, max, lazy } = n;
        if (single(node)) {
          let most = 0;
          if (lazy) {
            for (;; most++) {
              if (most >= min && next(at + most)) return true;
              if (most >= max || !one(node, at + most)) return false;
              tick();
            }
          }
          while (most < max && one(node, at + most)) most++, tick();
          for (; most >= min; most--) if (tick(), next(at + most)) return true;
          return false;
        }
        const go = (k, p) => {
          const again = () => k < max && run(node, p, (q) => (q > p || k < min) && go(k + 1, q));
          if (k < min) return again();
          return lazy ? next(p) || again() : again() || next(p);
        };
        return go(0, at);
      }
    }
  };
  try {
    for (let at = 0; at <= text.length; ) {
      caps.clear();
      let end = -1;
      if (run(tree, at, (p) => ((end = p), true))) at = end > at ? end : at + 1;
      else at++;
      if (flags.includes("y") || !flags.includes("g")) if (end >= 0) break;
    }
    return { steps, tooMuch: false };
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    if (e.message === "budget" || text.length < 400) return { steps, tooMuch: true };
    // nested too deep for this matcher (a group repeated thousands of times): look at the two halves instead
    const half = text.length >> 1;
    const a = effort(tree, flags, text.slice(0, half + 100), budget);
    const b = a.tooMuch ? a : effort(tree, flags, text.slice(half), budget - a.steps);
    return { steps: a.steps + (b === a ? 0 : b.steps), tooMuch: a.tooMuch || b.tooMuch };
  }
}

const WORDS = {
  "\\d": () => tr("a digit"), "\\D": () => tr("any character that is not a digit"), "\\w": () => tr("a letter, digit or underscore"), "\\W": () => tr("a character that is not a letter, digit or underscore"),
  "\\s": () => tr("a space, tab or line break"), "\\S": () => tr("a character that is not a space"), "\\n": () => tr("a line break"), "\\t": () => tr("a tab"), "\\r": () => tr("a line break"),
};
const EDGES = { "^": () => tr("at the start of the text or line"), $: () => tr("at the end of the text or line"), "\\b": () => tr("at the edge of a word"), "\\B": () => tr("inside a word") };
const plain = (s) => (s.length === 2 && s[0] === "\\" && !/[a-z0-9]/i.test(s[1]) ? s[1] : s);

/** The parts of an expression in order: [{ part, text, depth }]. */
export function explain(tree) {
  const out = [];
  const times = (r) => {
    if (!r) return "";
    const { min, max, lazy } = r;
    const s = max === Infinity ? (min === 0 ? tr("any number of times, also never") : min === 1 ? tr("once or more") : tr("{n} times or more", { n: min })) : min === 0 && max === 1 ? tr("once or not at all") : min === max ? tr("exactly {n} times", { n: min }) : tr("{a} to {b} times", { a: min, b: max });
    return `, ${s}${lazy ? ` (${tr("as few as possible")})` : ""}`;
  };
  const walk = (n, depth, r) => {
    const add = (text) => out.push({ text: r && text.endsWith(":") ? `${text.slice(0, -1)}${times(r)}:` : text + times(r), depth });
    switch (n.t) {
      case "seq": {
        let word = "";
        const flush = () => (word && out.push({ text: tr("the text “{text}”", { text: word }), depth }), (word = ""));
        for (const it of n.items) {
          if (it.t === "char" && !WORDS[it.src]) word += plain(it.src);
          else flush(), walk(it, depth);
        }
        return flush();
      }
      case "alt":
        add(tr("one of these:"));
        return n.items.forEach((it, i) => (i && out.push({ text: tr("or"), depth: depth + 1 }), it.t === "seq" && !it.items.length ? out.push({ text: tr("nothing"), depth: depth + 1 }) : walk(it, depth + 1)));
      case "repeat":
        return walk(n.node, depth, n);
      case "group":
        add(n.n ? (n.name ? tr("group {n} “{name}”:", { n: n.n, name: n.name }) : tr("group {n}:", { n: n.n })) : tr("together:"));
        return walk(n.node, depth + 1);
      case "look":
        add(n.behind ? (n.not ? tr("only if this does not come before:") : tr("only if this comes before:")) : n.not ? tr("only if this does not follow:") : tr("only if this follows:"));
        return walk(n.node, depth + 1);
      case "back":
        return add(tr("the same text as group {n} again", { n: n.ref }));
      case "edge":
        return add(EDGES[n.src]());
      case "any":
        return add(tr("any character"));
      case "set":
        return add(WORDS[n.src]?.() ?? (n.src[0] !== "[" ? tr("a character of the kind {kind}", { kind: n.src }) : n.src[1] === "^" ? tr("any character except {list}", { list: n.src.slice(2, -1) }) : tr("one of these characters: {list}", { list: n.src.slice(1, -1) })));
      default:
        return add(WORDS[n.src]?.() ?? tr("the text “{text}”", { text: plain(n.src) }));
    }
  };
  walk(tree, 0);
  return out;
}

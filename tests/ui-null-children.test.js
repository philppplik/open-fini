// append() and replaceChildren() of the DOM print null and false as words ("nullnull" in Settings > Security).
// A child that may be missing goes through kids() from core/util.js, or into h(), which leaves it out.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../app/src", import.meta.url));

/** The arguments of the call that starts at `i` (after the bracket), without what is nested in them. */
function topLevelArgs(s, i) {
  const args = [""];
  let quote = null;
  for (let depth = 1; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (/["'`]/.test(ch)) quote = ch;
    else if (/[([{]/.test(ch)) depth++;
    else if (/[)\]}]/.test(ch) && !--depth) break;
    else if (ch === "," && depth === 1) args.push("");
    else if (depth === 1) args[args.length - 1] += ch;
  }
  return args.map((a) => a.trim());
}

export function mayPrintNull(source) {
  const out = [];
  for (const m of source.matchAll(/\.(replaceChildren|append|prepend|before|after|replaceWith)\(/g))
    for (const a of topLevelArgs(source, m.index + m[0].length))
      if (!a.startsWith("...") && (/:\s*(null|undefined|false)$/.test(a) || /&&/.test(a) || /\|\|\s*null/.test(a))) out.push(`line ${source.slice(0, m.index).split("\n").length}: ${m[1]}(… ${a.slice(0, 60)})`);
  return out;
}

test("the check sees a child that may be null", () => {
  assert.equal(mayPrintNull('host.replaceChildren(a, on ? h("p", x ? y : null) : null, b)').length, 1);
  assert.deepEqual(mayPrintNull('host.replaceChildren(...kids(a, on ? b : null)); el.append(h("p", x ? y : null))'), []);
});

test("no call hands null or false to append() or replaceChildren()", () => {
  const wrong = [];
  for (const f of readdirSync(SRC, { recursive: true })) if (f.endsWith(".js")) wrong.push(...mayPrintNull(readFileSync(join(SRC, f), "utf8")).map((x) => `${f} ${x}`));
  assert.deepEqual(wrong, []);
});

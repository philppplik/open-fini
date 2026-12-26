// Turns the record of a run into result.json: facts, steps, wrong calls, tools never found, untrue "done".
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { callsOf, check, read, write } from "./runs.mjs";

const DIRECT = new Set(["find_tools", "describe_tools", "list_documents", "get_state", "take_picture", "read_log", "read_skill"]);

/** DONE and NOT DONE at the start of the last words (HOW-TO.txt); null when the model said neither. */
export const claimOf = (words = "") => (/^\W*not done\b/i.test(words) ? false : /^\W*done\b/i.test(words) ? true : null);

/** The same call failing again and again: [{ call, times }] */
export function repeated(calls) {
  const count = new Map();
  for (const c of calls.filter((x) => !x.ok)) {
    const key = `${c.inner || c.tool}: ${c.error || c.code}`;
    count.set(key, (count.get(key) || 0) + 1);
  }
  return [...count].filter(([, n]) => n > 1).map(([call, times]) => ({ call, times }));
}

/** For every group of needed tools: "used", "seen" (listed or found, never used) or "never found". */
export function toolsReached(needs, calls, listed) {
  const seen = new Set([...listed, ...calls.flatMap((c) => c.found || [])]);
  const used = new Set(calls.filter((c) => c.ok).map((c) => c.inner || c.tool));
  return needs.map((group) => ({ any: group, state: group.some((n) => used.has(n)) ? "used" : group.some((n) => seen.has(n)) ? "seen" : "never found" }));
}

/**
 * What a transcript of a Claude sub-agent shows: tokens, and paths outside the run folder that it named. A model behind
 * `field run` has no files at all; for others without a transcript nothing can be said, and the result says so.
 */
export function fromTranscript(file, dir) {
  const inside = resolve(dir).replaceAll("\\", "/").toLowerCase();
  const tokens = { in: 0, cached: 0, out: 0 };
  const outside = new Set();
  const seen = new Set();
  for (const line of readFileSync(file, "utf8").split("\n").filter(Boolean)) {
    const m = JSON.parse(line).message;
    if (m?.usage && !seen.has(m.id)) {
      seen.add(m.id);
      tokens.in += (m.usage.input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0);
      tokens.cached += m.usage.cache_read_input_tokens || 0;
      tokens.out += m.usage.output_tokens || 0;
    }
    if (!Array.isArray(m?.content)) continue;
    for (const c of m.content.filter((x) => x.type === "tool_use"))
      for (const [, raw] of JSON.stringify(c.input).replaceAll("\\\\", "/").matchAll(/((?:[A-Za-z]:\/|~\/|\.\.\/|\/(?=[a-z]\/|home|Users|tmp|etc))[^\s"'`;|&<>()\\]*)/g)) {
        const p = raw.toLowerCase().replace(/^\/([a-z])\//, "$1:/");
        if (!p.startsWith(inside) && !/scripts\/field\/field\.mjs$/.test(p) && !/\/node(\.exe)?$/.test(p)) outside.add(raw);
      }
  }
  return { tokens, outside: { checked: true, paths: [...outside] } };
}

export async function finish(r, { words = "", stopped = null, tokens = null, cost = null, outside = { checked: false, paths: [] } } = {}) {
  const calls = callsOf(r);
  const facts = await check(r.task, r.record, r.info.lang);
  const listed = existsSync(join(r.record, "tools.json")) ? read(join(r.record, "tools.json")) : [];
  const solved = facts.every((f) => f.ok);
  const claimed = claimOf(words);
  const kinds = {};
  for (const c of calls.filter((x) => !x.ok)) kinds[c.code] = (kinds[c.code] || 0) + 1;
  const result = {
    ...r.info,
    finished: new Date().toISOString(),
    seconds: Math.round((Date.now() - Date.parse(r.info.started)) / 1000),
    solved,
    failed: facts.filter((f) => !f.ok).map((f) => f.fact),
    facts,
    claimed,
    untrueDone: claimed === true && !solved,
    words: words.slice(0, 1500),
    stopped,
    steps: calls.length,
    changes: calls.filter((c) => c.ok && !DIRECT.has(c.tool)).length,
    wrongCalls: kinds,
    repeated: repeated(calls),
    needs: toolsReached(r.task.needs, calls, listed),
    tokens,
    cost,
    outside,
    look: r.task.look,
  };
  write(join(r.record, "result.json"), result);
  return result;
}

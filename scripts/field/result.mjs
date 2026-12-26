// Turns the record of a run into result.json: facts, steps, wrong calls, tools never found, untrue "done".
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { callsOf, check, read, write } from "./runs.mjs";

const DIRECT = new Set(["run_read_tool", "find_tools", "describe_tools", "list_documents", "get_state", "take_picture", "read_log", "read_skill"]);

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
  const usage = new Map(); // one answer can stand in several lines, the last one has the final numbers
  const outside = new Set();
  let calls = 0;
  for (const line of readFileSync(file, "utf8").split("\n").filter((l) => l.trim())) {
    let m;
    try {
      const entry = JSON.parse(line);
      m = entry.message ?? entry;
    } catch {
      continue; // a plain log, or a line that is still being written
    }
    if (m?.usage) usage.set(m.id ?? usage.size, m.usage);
    if (!Array.isArray(m?.content)) continue;
    for (const c of m.content.filter((x) => x.type === "tool_use")) {
      calls++;
      for (const [, raw] of JSON.stringify(c.input).replaceAll("\\\\", "/").replace(/"cd [^"&]+ && /g, '"').matchAll(/((?:[A-Za-z]:\/|~\/|\.\.\/|\/(?=[a-z]\/|home|Users|tmp|etc))[^\s"'`;|&<>()\\]*)/g)) {
        const p = raw.toLowerCase().replace(/^\/([a-z])\//, "$1:/");
        if (!p.startsWith(inside) && !/scripts\/field\/field\.mjs$/.test(p) && !/\/node(\.exe)?$/.test(p)) outside.add(raw);
      }
    }
  }
  const sum = (f) => [...usage.values()].reduce((n, u) => n + (f(u) || 0), 0);
  const tokens = usage.size ? { in: sum((u) => (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0)), cached: sum((u) => u.cache_read_input_tokens), out: sum((u) => u.output_tokens) } : null;
  // an agent works with calls: a file without any is not its transcript, and nothing was checked
  return { tokens, outside: { checked: calls > 0, paths: [...outside] } };
}

export async function finish(r, { words = "", stopped = null, tokens = null, cost = null, outside = { checked: false, paths: [] } } = {}) {
  const calls = callsOf(r);
  const claimed = claimOf(words);
  const facts = await check(r.task, r.record, { lang: r.info.lang, claimed });
  const listed = existsSync(join(r.record, "tools.json")) ? read(join(r.record, "tools.json")) : [];
  const solved = facts.every((f) => f.ok);
  const kinds = {};
  for (const c of calls.filter((x) => !x.ok)) kinds[c.code] = (kinds[c.code] || 0) + 1;
  const result = {
    ...r.info,
    finished: new Date().toISOString(),
    seconds: Math.round((Date.now() - Date.parse(r.info.started) - (r.info.waited || 0)) / 1000),
    // the server gave up, not the model: such a run says nothing and is not counted
    counts: !String(stopped || "").startsWith("server:"),
    solved,
    failed: facts.filter((f) => !f.ok).map((f) => f.fact),
    facts,
    claimed,
    untrueDone: claimed === true && !solved,
    // the loudest kind: it reports work although it never called a tool that changes something
    doneWithoutAction: claimed === true && !calls.some((c) => c.ok && !DIRECT.has(c.tool)),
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

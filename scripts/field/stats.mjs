// The little statistics the reports need. Shares are always shown with a range; a comparison names no winner when the
// range of the difference contains zero (docs/concepts/field-research.md ▸ How much proves what).

/** 95 % range of a share (Wilson). */
export function wilson(k, n, z = 1.96) {
  if (!n) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

/** Repeatable random numbers from 0 to 1. */
export function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : NaN);
export const median = (l) => {
  const s = [...l].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN;
};

/**
 * Compares two conditions on the tasks that ran in both. Runs of one task resemble each other, so whole tasks are drawn
 * again, not single runs. `runs`: [{ task, condition, solved }]. → { tasks, a, b, difference, range, verdict }
 */
export function compare(runs, a, b, { seed = 1, draws = 4000, minTasks = 8, minRuns = 3 } = {}) {
  const share = (task, c) => mean(runs.filter((r) => r.task === task && r.condition === c).map((r) => +r.solved));
  const count = (task, c) => runs.filter((r) => r.task === task && r.condition === c).length;
  const tasks = [...new Set(runs.map((r) => r.task))].filter((t) => count(t, a) && count(t, b));
  const diffs = tasks.map((t) => share(t, b) - share(t, a));
  const base = { tasks: tasks.length, a: mean(tasks.map((t) => share(t, a))), b: mean(tasks.map((t) => share(t, b))), difference: mean(diffs), seed };
  if (tasks.length < minTasks || tasks.some((t) => Math.min(count(t, a), count(t, b)) < minRuns)) return { ...base, range: null, verdict: "not enough runs" };
  const next = random(seed);
  const means = Array.from({ length: draws }, () => mean(diffs.map(() => diffs[Math.floor(next() * diffs.length)]))).sort((x, y) => x - y);
  const range = [means[Math.floor(draws * 0.025)], means[Math.ceil(draws * 0.975) - 1]];
  return { ...base, range, verdict: range[0] > 0 ? `${b} is better` : range[1] < 0 ? `${a} is better` : "no difference shown" };
}

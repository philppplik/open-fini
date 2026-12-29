// Vibe on projects that are folders on disk (core/web-disk.js, ADR 0040). The tools work on the project as always; this
// makes sure that what they need is loaded before, and that what they changed is on disk after. Loaded on demand.
//
// Public API
//   named(web, input)            paths of files (also below named folders) a tool call mentions
//   withDisk(docs, input, fn)    loads them, runs fn, writes the changed files; adds a note about files that stay unsaved
//   hiddenFile(app, web, path)   stays out of AI requests
//   secret(path)                 a file that usually holds keys or passwords
// Rules
//   * A file with unsaved edits of the person is never saved by a tool call: the change is in the editor, the note says so.
//   * Every write names the version it replaces, so a file changed outside in the meantime stops the call instead of being
//     overwritten.
import { normalizePath } from "../engine/web/paths.js";
import { secret } from "../core/disk-text.js";
import { secretFile } from "../engine/mcp/files.js";

const MAX_FILES = 500;
const MAX_BYTES = 64 * 1048576;

export { secret };

/**
 * Files with keys and passwords stay out of requests: those of a folder on disk unless the person allows it, and for an
 * external agent (mcp/runner.js) always.
 */
export const hiddenFile = (app, web, path) => (app.hideSecrets ? secretFile(path) : !!web?.disk && !app.prefs?.aiReadSecrets && secret(normalizePath(path)));

export function named(web, input) {
  const out = new Set();
  const visit = (v, depth) => {
    if (typeof v === "string" && v.length <= 1024 && !v.includes("\n")) {
      const p = normalizePath(v);
      if (!p) return;
      if (web.has(p)) out.add(p);
      else if (web.folders().includes(p)) for (const f of web.paths) if (f.startsWith(`${p}/`)) out.add(f);
    } else if (v && typeof v === "object" && depth < 3) for (const x of Object.values(v)) visit(x, depth + 1);
  };
  visit(input, 0);
  return [...out];
}

/** Undo of deleted files and checkpoints need the contents, so files a call names are loaded, within limits. */
export async function loadNamed(web, input) {
  let n = 0;
  const list = named(web, input).filter((p, i) => i < MAX_FILES && (n += web.get(p).size || 0) <= MAX_BYTES);
  await web.load(list);
}

export async function withDisk(docs, input, fn) {
  const webs = [...new Set(docs.map((d) => d?.web).filter((w) => w?.disk))];
  for (const w of webs) {
    await w.settle().catch(() => {}); // an older problem was shown already
    await loadNamed(w, input);
  }
  const kept = [];
  const run = webs.reduce((next, w) => async () => {
    const r = await w.edits(next);
    kept.push(...r.kept);
    return r.result;
  }, async () => fn());
  const result = await run();
  if (kept.length && result && typeof result === "object" && !Array.isArray(result)) result.unsaved = `Changed in the editor but not on disk, because the user has unsaved edits there: ${[...new Set(kept)].join(", ")}. The user saves them with File ▸ Save.`;
  return result;
}

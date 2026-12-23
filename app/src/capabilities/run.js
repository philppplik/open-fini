// Runs a capability. Every surface goes through here, so defaults, validation, the one undo step, the dry run and the
// result shape are the same for a menu command, the assistant, MCP and the terminal.
import { validateSchema } from "../core/json-schema.js";
import { withDefaults } from "./define.js";
import { CapabilityError } from "./errors.js";
import { resolvePage, resolvePages, resolveMaster } from "./refs.js";

const ROLLBACK = Symbol("dry run");

/**
 * @param {object} cap a definition (define.js)
 * @param {{ doc?: object, app?: object|null }} host `app` is null without a window
 * @param {object} [raw] input as the caller sent it
 * @param {{ dryRun?: boolean, ifRev?: number, signal?: AbortSignal }} [opts]
 * @returns {object} { ok, summary, …output, rev, warnings?, dryRun? }; a promise for asynchronous reads and capabilities
 *   with `prepare`; throws CapabilityError
 */
export function runCapability(cap, host, raw = {}, { dryRun = false, ifRev, signal } = {}) {
  const app = host.app || null;
  const doc = host.doc || app?.doc || null;
  if (signal?.aborted) throw new CapabilityError("failed", "Stopped before it started.");
  if (!cap.headless && !app) throw new CapabilityError("needs_window", `${cap.label} needs the OpenFini window: ${cap.headlessReason}.`);
  if (cap.needsDoc && !doc) throw new CapabilityError("not_found", "No document is open.");
  const input = withDefaults(raw || {}, cap.input);
  const problems = validateSchema(input, cap.input, "input");
  if (problems.length) {
    throw new CapabilityError("invalid_input", `${problems.slice(0, 4).join("; ").replace(/\binput\./g, "")}.`, { path: /^input\.([\w.[\]]+)/.exec(problems[0])?.[1], hint: `Example: ${JSON.stringify(cap.examples[0].input)}` });
  }
  if (ifRev != null && doc && ifRev !== doc.rev) throw new CapabilityError("conflict", `The document changed since revision ${ifRev} (now ${doc.rev}). Read it again before you change it.`);
  if (dryRun && cap.access !== "read" && !cap.dryRun) throw new CapabilityError("unsupported", `${cap.label} has no dry run.`);

  const warnings = [];
  let reveal = null;
  let after = null;
  const current = app?.page || null;
  const ctx = {
    app,
    doc,
    signal,
    current,
    page: (ref, path) => resolvePage(doc, ref, { current, path }),
    pages: (ref, path) => resolvePages(doc, ref, { current, path }),
    master: (ref, path) => resolveMaster(doc, ref, { current, path }),
    warn: (text) => warnings.push(text),
    /** Shows a page (and selects layers) after the change; ignored without a window and in a dry run. */
    reveal: (page, select) => (reveal = { page, select }),
    /** Runs `fn(app)` after the change, for studios that show things their own way; the same rules as reveal. */
    after: (fn) => (after = fn),
  };
  const finish = (r = {}) => ({ ok: true, ...r, ...(warnings.length && { warnings }), ...(doc && { rev: doc.rev }), ...(dryRun && cap.access !== "read" && { dryRun: true }) });
  if (cap.prepare) return prepared();
  return perform();

  async function prepared() {
    for (let i = 0; i < 3; i++) {
      const rev = doc?.rev;
      warnings.length = 0;
      const ready = await cap.prepare(ctx, input);
      if (signal?.aborted) throw new CapabilityError("failed", "Stopped before it changed anything.");
      if (doc?.rev === rev) return perform(ready);
    }
    throw new CapabilityError("conflict", "The document kept changing. Try again.");
  }

  function perform(ready) {
    if (cap.undo !== "step") {
      const r = cap.run(ctx, input, ready);
      return typeof r?.then === "function" ? r.then(finish) : finish(r);
    }

    if (dryRun && doc._tx) throw new CapabilityError("conflict", "A dry run cannot run inside another change.");
    let result;
    try {
      doc.tx(cap.undoLabel || cap.label, () => {
        result = cap.run(ctx, input, ready);
        if (typeof result?.then === "function") throw new Error(`${cap.id}: a capability with undo “step” must be synchronous.`);
        if (dryRun) throw ROLLBACK;
      });
    } catch (err) {
      if (err !== ROLLBACK) throw err;
    }
    if (reveal && app && !dryRun) {
      if (reveal.page) app.setActivePage?.(reveal.page);
      if (reveal.select) app.select?.(reveal.select);
    }
    if (app && !dryRun) after?.(app);
    return finish(result);
  }
}

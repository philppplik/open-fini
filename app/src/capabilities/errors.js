// Errors of the capability registry (docs/adr/0039-capability-registry.md). Every surface reports the same closed list
// of codes, and an error carries what a caller needs to repair the call: the input path, candidates and a fixed call.

export const ERROR_CODES = Object.freeze(["invalid_input", "not_found", "ambiguous", "conflict", "not_allowed", "needs_window", "limit", "unsupported", "failed"]);
const RETRY = new Set(["invalid_input", "not_found", "ambiguous", "conflict"]);

export class CapabilityError extends Error {
  /**
   * @param {string} code one of ERROR_CODES
   * @param {string} message one sentence that says what is wrong
   * @param {{path?:string, candidates?:{ref:string,name?:string}[], hint?:string, fix?:{tool?:string,input:object}}} [more]
   */
  constructor(code, message, { path, candidates, hint, fix } = {}) {
    super(message);
    this.name = "CapabilityError";
    this.code = ERROR_CODES.includes(code) ? code : "failed";
    if (path) this.path = path;
    if (candidates?.length) this.candidates = candidates.slice(0, 12);
    if (hint) this.hint = hint;
    if (fix) this.fix = fix;
    this.retry = RETRY.has(this.code);
  }

  toJSON() {
    const { code, message, path, candidates, hint, fix, retry } = this;
    return { ok: false, code, message, ...(path && { path }), ...(candidates && { candidates }), ...(hint && { hint }), ...(fix && { fix }), retry };
  }
}

/** Any thrown value as the error result every surface returns. */
export function errorResult(err) {
  return err instanceof CapabilityError ? err.toJSON() : { ok: false, code: "failed", message: String(err?.message || err), retry: false };
}

/** The error as text for a model or a terminal: the message, then what to try. */
export function errorText(err) {
  const r = errorResult(err);
  const parts = [r.message];
  if (r.candidates) parts.push(`Available: ${r.candidates.map((c) => (c.name ? `${c.name} (${c.ref})` : c.ref)).join(", ")}.`);
  if (r.hint) parts.push(r.hint);
  if (r.fix) parts.push(`Try: ${r.fix.tool ? `${r.fix.tool} ` : ""}${JSON.stringify(r.fix.input)}`);
  return parts.join(" ");
}

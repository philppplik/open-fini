// Capabilities as tools of the assistant (the shape of vibe/tools/helpers.js) and, through mcp.js, of external agents.
// Capabilities that share `surfaces.tool` become one tool with an `action`; the registry guarantees that all of them
// have the same access class, so a permission always covers the whole tool.
import { runCapability } from "../run.js";
import { CapabilityError, errorText } from "../errors.js";

/** Always asks, in every approval mode; nothing can switch it off. */
const ASKS = new Set(["destructive", "external", "exec"]);
const DRY = { dryRun: { type: "boolean", description: "Only report what would change" } };

/** The input schema of a tool: the capability's own, or `action` plus the fields of all grouped operations. */
export function toolSchema(caps) {
  const dry = caps.some((c) => c.dryRun) ? DRY : {};
  if (caps.length === 1) return { ...caps[0].input, properties: { ...caps[0].input.properties, ...dry } };
  const props = {};
  for (const c of caps) {
    for (const [k, s] of Object.entries(c.input.properties || {})) {
      // `default` depends on the action, so it is stated per action below and not on the shared field
      const { default: _d, ...rest } = s;
      props[k] ??= rest;
    }
  }
  return { type: "object", properties: { action: { type: "string", enum: caps.map((c) => c.verb), description: "What to do" }, ...props, ...dry }, required: ["action"], additionalProperties: false };
}

export function toolDescription(caps) {
  if (caps.length === 1) return caps[0].summary;
  const line = (c) => {
    const req = new Set(c.input.required || []);
    const fields = Object.keys(c.input.properties || {}).map((k) => (req.has(k) ? k : `${k}?`));
    return `${c.verb}(${fields.join(", ")}): ${c.summary}`;
  };
  return `${caps[0].surfaces.toolSummary || `Works with the ${caps[0].noun} objects of the document.`} Actions: ${caps.map(line).join(" ")}`;
}

/** Runs one call of a (grouped) tool. Throws CapabilityError. */
export function runTool(caps, host, args = {}, opts = {}) {
  const { action, dryRun, ...input } = args;
  let cap = caps[0];
  if (caps.length > 1) {
    cap = caps.find((c) => c.verb === action);
    if (!cap) throw new CapabilityError("invalid_input", `action must be one of ${caps.map((c) => c.verb).join(", ")}.`, { path: "action" });
  }
  return runCapability(cap, host, input, { ...opts, dryRun: dryRun === true });
}

/** A result with pictures as content blocks (vibe/tools: text and images); other results stay as they are. */
export function resultBlocks(r) {
  if (!r?.images?.length) return r;
  const { images, ...rest } = r;
  return [{ type: "text", text: JSON.stringify(rest) }, ...images.map(({ mime, data }) => ({ type: "image", mime, data }))];
}

const blocks = (r) => (typeof r?.then === "function" ? r.then(resultBlocks) : resultBlocks(r));
const readable = (fn) => {
  const wrap = (err) => {
    if (!(err instanceof CapabilityError)) return err;
    return Object.assign(new Error(errorText(err)), { capability: err.toJSON() });
  };
  return (...a) => {
    try {
      const r = fn(...a);
      return typeof r?.then === "function" ? r.catch((e) => Promise.reject(wrap(e))) : r;
    } catch (e) {
      throw wrap(e);
    }
  };
};

/** The parts of a tool that decide about permission; taken from the registry's access class only. */
export function permission(cap) {
  if (cap.access === "read") return { readOnly: true };
  if (ASKS.has(cap.access)) return { alwaysAsk: true, needsApproval: () => `${cap.label}?` };
  return {};
}

/**
 * All tools of a registry, aliases (older tool names with their own schema) included.
 * @param {import("../registry.js").CapabilityRegistry} registry
 */
export function capabilityTools(registry, app) {
  const host = { app };
  const out = [];
  for (const [name, caps] of registry.tools()) {
    out.push({ name, description: toolDescription(caps), inputSchema: toolSchema(caps), keywords: caps.flatMap((c) => c.keywords), ...permission(caps[0]), run: readable((a, c) => blocks(runTool(caps, host, a, { signal: c?.signal }))) });
  }
  for (const cap of registry.list()) {
    for (const al of cap.surfaces.aliases || []) {
      out.push({ name: al.name, description: al.description, inputSchema: al.input, keywords: cap.keywords, ...permission(cap), run: readable((a, c) => al.result(runCapability(cap, host, al.toInput(a, app), { signal: c?.signal }), app)) });
    }
  }
  return out;
}

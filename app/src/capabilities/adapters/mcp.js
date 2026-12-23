// Capabilities as MCP tools (protocol 2025-11-25): definitions with annotations, and calls with structured results.
// Pure; a server supplies the document and has already checked that the client may use it.
import { errorResult, errorText, CapabilityError } from "../errors.js";
import { runTool, toolDescription, toolSchema } from "./tool.js";

const groups = (registry) => [...registry.tools({ surface: "tool" })].filter(([, caps]) => caps.every((c) => c.surfaces.mcp));

/** Hints for the client. They come from the access class; the server enforces its rules itself. */
const annotations = (cap, title) => ({ title, readOnlyHint: cap.access === "read", destructiveHint: !["read", "write"].includes(cap.access), idempotentHint: cap.access === "read", openWorldHint: cap.access === "external" });

export function mcpTools(registry) {
  return groups(registry).map(([name, caps]) => ({ name, title: caps.length > 1 ? caps[0].surfaces.toolTitle || name : caps[0].label, description: toolDescription(caps), inputSchema: toolSchema(caps), annotations: annotations(caps[0], caps.length > 1 ? caps[0].surfaces.toolTitle || name : caps[0].label) }));
}

/**
 * Runs a call. A wrong input is a result with isError, as the protocol asks, so the model can correct itself.
 * @param {{ doc: object, app?: object|null }} host
 * @param {{ allow?: Set<string>|string[] }} [o] access classes granted to this client; default: read only
 */
export async function callMcpTool(registry, host, name, args = {}, { allow = ["read"], signal } = {}) {
  const caps = groups(registry).find(([n]) => n === name)?.[1];
  try {
    if (!caps) throw new CapabilityError("not_found", `There is no tool “${name}”.`, { candidates: groups(registry).map(([ref]) => ({ ref })) });
    if (![...allow].includes(caps[0].access)) throw new CapabilityError("not_allowed", `“${name}” needs ${caps[0].access} access, which this client does not have.`);
    const r = await runTool(caps, host, args, { signal });
    const { images = [], ...rest } = r;
    return { content: [{ type: "text", text: JSON.stringify(rest) }, ...images.map((x) => ({ type: "image", mimeType: x.mime, data: x.data }))], structuredContent: rest };
  } catch (err) {
    return { isError: true, content: [{ type: "text", text: errorText(err) }], structuredContent: errorResult(err) };
  }
}

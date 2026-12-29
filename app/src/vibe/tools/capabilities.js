// The assistant's tools that come from the capability registry (app/src/capabilities, docs/adr/0039-capability-registry.md).
// A new document function belongs there, not in this folder: its tool, command, CLI command and docs then share one
// definition. The older tool names a definition lists as aliases keep their own schema and result.
import { CapabilityRegistry } from "../../capabilities/registry.js";
import { capabilityTools as toTools } from "../../capabilities/adapters/tool.js";
import board from "../../capabilities/defs/board/index.js";
import layout from "../../capabilities/defs/layout/index.js";
import world from "../../capabilities/defs/world/index.js";
import sound from "../../capabilities/defs/sound/index.js";

/** Every built-in capability; the MCP server takes access classes and examples from here (src/mcp/runner.js). */
export const registry = new CapabilityRegistry([...board, ...layout, ...world, ...sound]);

export function capabilityTools(app) {
  return toTools(registry, app);
}

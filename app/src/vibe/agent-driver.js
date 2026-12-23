// The seam for other coding agents (docs/concepts/vibe-studio-next.md, task V3.4: an Agent Client Protocol client).
// A driver runs one turn of a chat. The built-in one is OpenFini's own loop (ai/agent.js).
//
// A driver is { id, label, run(o) } where `o` and the result are those of runAgent (ai/agent.js). It must
//   * change files only through `o.tools`, so that the write lock, plan mode, change sets and undo hold,
//   * ask for permission through `o.approve`, report through `o.onEvent` and stop on `o.signal`.
const drivers = new Map();

export function registerAgentDriver(driver) {
  drivers.set(driver.id, driver);
  return () => drivers.delete(driver.id);
}
export const agentDrivers = () => [...drivers.values()];
/** The turn function to use: the chosen driver, or the built-in loop when it is not there (any more). */
export const agentTurn = (id, builtIn) => (id && drivers.has(id) ? (o) => drivers.get(id).run(o) : builtIn);

// Registers the commands of capabilities (menus, shortcuts, palette). Part of the start-up code, so it only holds the
// generated list of ids and labels; the definitions load when a command runs for the first time (command-run.js).
import { CAPABILITY_COMMANDS } from "../commands.gen.js";

const WHEN = {
  doc: (a) => !!a.doc,
  pages: (a) => a.doc?.pages.length > 1,
  page: (a) => !!a.doc && !a.doc.masters.includes(a.page),
  master: (a) => !!a.doc?.masters.includes(a.page),
  masters: (a) => a.doc?.masters.length > 0,
};

export function registerCapabilityCommands(app) {
  for (const [id, capability, label, when, icon] of CAPABILITY_COMMANDS) {
    app.registerCommand(id, { label, icon, capability, enabled: WHEN[when], run: (a, args) => import("./command-run.js").then((m) => m.runCommand(a, capability, args)) });
  }
}

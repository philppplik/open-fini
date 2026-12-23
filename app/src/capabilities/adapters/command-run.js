// What happens when a person runs a capability from a menu, a button or the palette: fill in the input from what is
// on screen, ask when the definition says so, run it, show the page, report.
import { loadCapabilities } from "../registry.js";
import { runCapability } from "../run.js";
import { CapabilityError } from "../errors.js";
import { t } from "../../i18n/index.js";

/** @returns {Promise<object|null>} the result, or null when the person canceled or the input did not fit */
export async function runCommand(app, id, args) {
  const cap = (await loadCapabilities(id.split(".")[0])).get(id);
  const cmd = cap.surfaces.command || {};
  try {
    const input = { ...cmd.input?.(app, args), ...args };
    if (cmd.ask) {
      // a dialog fills in what is missing; it returns null when the person cancels
      const answer = await (await import("../../ui/master-dialogs.js"))[cmd.ask](app, input, args);
      if (!answer) return null;
      Object.assign(input, answer);
    }
    if (cmd.confirm) {
      const c = cmd.confirm(app, input);
      const { confirmDialog } = await import("../../ui/dialogs.js");
      if (c && !(await confirmDialog({ title: c.title, message: t(c.message, c.params), ok: c.ok, danger: true }))) return null;
    }
    const r = await runCapability(cap, { app }, input);
    if (cmd.fit && app.page) app.cv?.fitPage(app.page);
    const said = cmd.toast?.(r);
    if (said) app.toast(t(said.message, said.params), "success");
    for (const w of r.warnings || []) app.toast(w, "warning", 5000);
    return r;
  } catch (err) {
    if (!(err instanceof CapabilityError)) throw err;
    app.toast(err.message, "warning");
    return null;
  }
}

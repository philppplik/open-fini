// Ctrl+K and the command palette with every kind of Office document.
import { installState, officeFixture } from "./lib.mjs";

export const journeys = ["document", "sheet", "slides", "board"].map((kind) => ({
  name: `palette-${kind}`,
  options: { studio: "office" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, kind);
    // Link in a text document; it failed with an error in the other kinds
    if (kind === "document") await j.run("help.palette");
    else await j.key("Mod+K");
    await j.until(() => document.querySelectorAll(".of-palette__item").length > 20, "the list of commands", 6000);
    const wrong = await j.eval((k) => [...window.openfini.commands.keys()].filter((id) => /^office\.(paragraph|heading1|insertLink|rowAbove)$/.test(id) && k !== "document" && window.openfini.isEnabled(id)), kind);
    j.equal(wrong, [], "no commands of the word processor");
  },
}));

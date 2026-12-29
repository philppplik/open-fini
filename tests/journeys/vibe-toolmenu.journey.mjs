// The tool menu of a chat says that the short list is only a start.
import { installState } from "./lib.mjs";

export const journeys = [["", {}], ["-390", { lang: "de", theme: "dark" }]].map(([n, o]) => ({
  name: `vibe-toolmenu${n}`,
  options: { view: n ? { width: 390, height: 780 } : { width: 1280, height: 860 }, ...o },
  async run(j) {
    await installState(j);
    await j.eval(() => window.openfini.setStudio("vibe"));
    await j.until(() => document.querySelector(".of-composer"), "the chat");
    const button = n ? "Werkzeuge" : "Tools";
    await j.eval((b) => [...document.querySelectorAll(".of-composer button")].find((x) => (x.getAttribute("aria-label") || x.title).startsWith(b)).click(), button);
    await j.until(() => window.jt.visible(document.querySelector(".of-menunote")), "the sentence");
    await j.shot("menu");
    j.ok(await j.eval(() => { const r = document.querySelector(".of-menunote").getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.right <= innerWidth; }), "it is on screen");
  },
}));

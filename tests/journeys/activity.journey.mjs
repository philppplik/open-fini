// What the app is busy with, in the status bar (docs/activity.md): shown after a moment, honest, with Cancel and a list.
const begin = (list) => (async () => {
  const { activity } = await import("/src/core/activity.js");
  window.act = list.map((o) => {
    const a = activity.begin({ label: o.label, ...(o.cancel ? { cancel: () => { window.cancelled = o.label; a.end(); } } : {}) });
    if (o.progress != null) a.update({ progress: o.progress });
    return a;
  });
})();
const front = () => document.querySelector(".of-status__left > .of-busy:not([hidden]) .of-busy__text")?.textContent;

export const journeys = [["", { width: 1280, height: 800 }, "light"], ["-dark", { width: 1280, height: 800 }, "dark"], ["-390", { width: 390, height: 780 }, "light"]].map(([name, view, theme]) => ({
  name: `activity${name}`,
  options: { view, theme },
  async run(j) {
    await j.eval(begin, [{ label: "Rendering “Harbor flight”", progress: 0.42, cancel: true }, { label: "Preparing the materials…" }]);
    j.ok(!(await j.eval(front)), "nothing is shown at once");
    await j.until(front, "the status bar to say it");
    j.equal(await j.eval(front), "Preparing the materials…", "the newest is in front");
    const inside = () => [...document.querySelectorAll(".of-status__left .of-busy :is(.of-busy__bar, .of-busy__open, .of-busy__x), .of-busylist")].filter(window.jt.visible).every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight + 1; });
    j.ok(await j.eval(inside), "it fits");
    await j.shot("bar");
    await j.click(".of-status__left > .of-busy .of-busy__open");
    await j.until(() => document.querySelectorAll(".of-busylist li").length === 2, "the list");
    j.equal(await j.eval(() => document.querySelector(".of-busylist [role=progressbar]").getAttribute("aria-valuenow")), "42", "the number for a screen reader");
    j.ok(await j.eval(inside), "the list fits");
    await j.shot("list");
    await j.click('.of-busylist [aria-label="Cancel: Rendering “Harbor flight”"]');
    j.equal(await j.eval(() => window.cancelled), "Rendering “Harbor flight”", "Cancel reaches the work");
    await j.until(() => document.querySelectorAll(".of-busylist li").length === 1, "the entry to go");
    await j.key("Escape");
    j.ok(!(await j.eval(() => !!document.querySelector(".of-busylist"))), "Escape closes the list");
    await j.eval(() => window.act.forEach((a) => a.end()));
    await j.until(() => document.querySelector(".of-status__left > .of-busy").hidden, "the status bar to be calm again");
  },
}));

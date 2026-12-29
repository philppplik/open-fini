// Settings: pages in the sidebar, keyboard, search that jumps to the hit, links, the remembered place, narrow windows.
import { installState } from "./lib.mjs";

const state = () => {
  const d = [...document.querySelectorAll("sl-dialog.of-settings[open]")];
  const tab = (s) => [...document.querySelectorAll(s)].filter((x) => x.getClientRects().length).map((x) => x.textContent.trim());
  return {
    dialogs: d.length,
    title: document.querySelector(".of-set__body h2")?.textContent,
    crumb: document.querySelector(".of-set__crumb")?.textContent || "",
    current: document.querySelector('.of-set__tab[aria-current="page"]')?.dataset.nav || null,
    open: [...document.querySelectorAll('.of-set__tab[aria-expanded="true"]')].map((x) => x.dataset.nav),
    stops: document.querySelectorAll('.of-set__tab[tabindex="0"]').length,
    focus: document.activeElement?.dataset?.nav || document.activeElement?.className || "",
    hit: document.querySelector(".is-hit")?.textContent.trim().slice(0, 60) || null,
    tabs: tab(".of-set__tab").length,
    body: !!document.querySelector(".of-set__body")?.getClientRects().length,
  };
};
const openAt = (detail) => window.openfini.emit("dialog", { id: "preferences", ...detail });
const close = async () => {
  document.querySelector("sl-dialog.of-settings")?.hide();
  for (let i = 0; i < 60 && document.querySelector("sl-dialog.of-settings"); i++) await new Promise((r) => setTimeout(r, 50));
};
const search = (q) => {
  const s = document.querySelector(".of-set__search");
  s.focus();
  s.value = q;
  s.dispatchEvent(new Event("input", { bubbles: true }));
  return [...document.querySelectorAll(".of-set__hit")].slice(0, 3).map((x) => x.textContent);
};
const ready = (j) => j.until(() => !!document.querySelector("sl-dialog.of-settings[open] .of-set__body h2"), "the settings");

export const journeys = ["en", "de"].map((lang) => ({
  name: `settings-${lang}`,
  options: { studio: "vector", lang },
  async run(j) {
    await installState(j);
    await j.eval(openAt, {});
    await ready(j);
    let s = await j.eval(state);
    j.equal([s.current, s.open, s.stops], ["general", [], 1], "opens at General, nothing expanded, one tab stop");

    // mouse: a section with pages opens with its first page; keys walk through them
    await j.eval(() => document.querySelector('[data-nav="ai"]').click());
    s = await j.eval(state);
    j.equal([s.current, s.open, s.focus], ["ai.features", ["ai"], "ai"], "AI opens");
    await j.shot("ai");
    await j.key("ArrowRight");
    await j.key("ArrowDown");
    await j.key("ArrowDown");
    j.equal((await j.eval(state)).focus, "ai.models", "arrow keys");
    await j.key("Enter");
    await j.until(() => !!document.querySelector(".of-vmodels .of-vcard"), "the models panel");
    s = await j.eval(state);
    j.equal([s.current, s.dialogs], ["ai.models", 1], "Enter opens the page");
    await j.shot("models");
    await j.key("ArrowLeft");
    j.equal((await j.eval(state)).focus, "ai", "left: to the section");
    await j.key("ArrowLeft");
    s = await j.eval(state);
    j.equal([s.open, s.title === "Models and connections" || s.title === "Modelle und Verbindungen"], [[], true], "left again: closed, the page stays");
    j.ok(await j.eval(() => document.querySelector('[data-nav="ai"]').classList.contains("active")), "the closed section shows where the user is");

    // the place is remembered
    await j.eval(close);
    await j.eval(openAt, {});
    await ready(j);
    s = await j.eval(state);
    j.equal([s.current, s.open], ["ai.models", ["ai"]], "remembered");

    // search: a setting of a normal page, one in a panel that loads late
    const hits = await j.eval(search, "protected mode");
    j.ok(hits.length > 0, `hits: ${JSON.stringify(hits)}`);
    await j.shot("search");
    await j.key("Enter");
    await j.until(() => !!document.querySelector(".is-hit"), "the marked setting");
    s = await j.eval(state);
    j.equal(s.title, lang === "de" ? "Sicherheitsprüfung" : "Security check", "the page of the hit");
    await j.until(() => !!document.querySelector(".is-hit")?.contains(document.activeElement), "the focus on its control");
    const seen = await j.eval(async () => {
      const el = document.querySelector(".is-hit");
      await new Promise((r) => setTimeout(r, 900)); // the security check above it has loaded
      const [a, b] = [el.getBoundingClientRect(), document.querySelector(".of-set__body").getBoundingClientRect()];
      return a.top >= b.top && a.bottom <= b.bottom;
    });
    j.ok(seen, "the setting stays in view");
    await j.shot("hit");
    await j.eval(search, "allow the assistant to use the web");
    await j.key("Enter");
    await j.until(() => document.querySelector(".is-hit")?.localName === "sl-switch", "a setting inside a panel that loads late");
    await j.eval(search, "allowed programs");
    await j.key("Enter");
    await j.until(() => !!document.querySelector(".of-vset .of-vcard.is-hit sl-switch"), "a setting that needs its feature: the switch of the feature");
    await j.eval(search, "xyzxyz");
    j.equal((await j.eval(state)).tabs, 0, "no hits");
    await j.key("Escape");
    s = await j.eval(state);
    j.ok(s.dialogs === 1 && s.current === "ai.terminal", "Escape clears the search first");

    // links, also while the dialog is open
    await j.eval(openAt, { section: "ai", tab: "web" });
    await j.until(() => document.querySelector('.of-set__tab[aria-current="page"]')?.dataset.nav !== "ai.terminal" && !!document.querySelector(".of-vweb"), "the page of the link"); // the page before has the same frame
    s = await j.eval(state);
    j.equal([s.current, s.dialogs], ["ai.web", 1], "a link moves the open dialog");
    await j.eval(close);
    await j.eval(openAt, { section: "security" });
    await ready(j);
    j.equal((await j.eval(state)).current, "security.overview", "section link");
    await j.eval(close);

    // narrow: the list, one page, and back
    await j.s("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
    await j.eval(openAt, {});
    await ready(j);
    s = await j.eval(state);
    j.ok(s.tabs > 10 && !s.body, `narrow: the list first ${JSON.stringify(s)}`);
    await j.shot("narrow-list");
    await j.eval(() => document.querySelector('[data-nav="appearance"]').click());
    s = await j.eval(state);
    j.ok(s.tabs === 0 && s.body, "narrow: the page");
    j.ok(s.focus.includes("of-set__back"), `the way back has the focus: ${s.focus}`);
    await j.shot("narrow-page");
    await j.key("Enter");
    s = await j.eval(state);
    j.ok(s.tabs > 10 && !s.body && s.focus === "appearance", "narrow: back to the same place in the list");
  },
}));

// several links in the same moment, before the first dialog of the session is ready: one dialog, on the newer page
journeys.push({
  name: "settings-two-links",
  options: { studio: "vector" },
  async run(j) {
    await installState(j);
    await j.eval(() => { for (const tab of ["terminal", "models", "tools", "memory", "terminal", "web"]) window.openfini.emit("dialog", { id: "preferences", section: "ai", tab }); });
    await ready(j);
    await new Promise((r) => setTimeout(r, 500)); // a second one would be here by now
    const s = await j.eval(state);
    j.equal([s.current, s.dialogs, await j.eval(() => document.querySelectorAll("sl-dialog.of-settings").length)], ["ai.web", 1, 1]);
  },
});

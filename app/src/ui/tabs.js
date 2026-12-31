// Document tab strip.
import { t } from "../i18n/index.js";
import { h, empty } from "../core/util.js";
import { markContext } from "./context-menu/index.js";
import { displayName } from "../core/source-format.js";

export function createDocTabs(app) {
  const el = h("div.of-doctabs", { role: "tablist", "aria-label": t("Documents") });

  let shown = null; // the document whose tab was scrolled into view last
  /** The tab of the open document is in the strip, also when there are more tabs than room. */
  function reveal() {
    const tab = el.querySelector(".of-doctab.active");
    if (!tab || !el.clientWidth) return;
    const box = el.getBoundingClientRect();
    const r = tab.getBoundingClientRect();
    const css = getComputedStyle(el); // room for the buttons of the docks lies in the padding
    const left = box.left + parseFloat(css.paddingLeft);
    const right = box.right - parseFloat(css.paddingRight);
    if (r.left < left || r.width > right - left) el.scrollLeft += r.left - left;
    else if (r.right > right) el.scrollLeft += r.right - right;
  }

  function render() {
    const was = el.scrollLeft;
    empty(el);
    for (const doc of app.docs) {
      const active = doc === app.doc;
      const label = displayName(doc, { enabled: app.prefs.saveOriginalFormat !== false }); // opened file name with its extension while Save writes that format
      const tab = h(
        "div.of-doctab",
        { role: "tab", class: active ? "active" : "", "aria-selected": String(active), title: label },
        h("span.of-doctab__name", label),
        doc.saved ? null : h("span.of-doctab__dot", { "aria-label": t("Unsaved changes") }),
        h("button.of-doctab__close", { type: "button", "aria-label": t("Close {name}", { name: doc.name }), onclick: (e) => {
          e.stopPropagation();
          app.run("file.close", doc);
        } }, "×"),
      );
      markContext(tab, "doc-tab", { doc });
      tab.addEventListener("click", () => app.activateDoc(doc));
      tab.addEventListener("auxclick", (e) => e.button === 1 && app.run("file.close", doc));
      el.append(tab);
    }
    el.append(h("button.of-doctab__new", { type: "button", "aria-label": t("New document"), "data-tip": t("New document"), onclick: () => app.run("file.new") }, h("sl-icon", { name: "plus-lg" })));
    el.classList.toggle("empty", !app.docs.length);
    el.scrollLeft = was; // the strip was emptied: stay where the person scrolled it
    if (app.doc !== shown) reveal();
    shown = app.doc;
  }
  new ResizeObserver(reveal).observe(el);
  for (const ev of ["docs", "doc", "prefs"]) app.on(ev, render);
  app.on("docchange", () => {
    // only refresh the unsaved indicator
    const dots = el.querySelectorAll(".of-doctab");
    app.docs.forEach((d, i) => {
      const tab = dots[i];
      if (!tab) return;
      const dot = tab.querySelector(".of-doctab__dot");
      if (!d.saved && !dot) tab.insertBefore(h("span.of-doctab__dot"), tab.querySelector(".of-doctab__close"));
      if (d.saved && dot) dot.remove();
    });
  });
  app.on("saved", render);
  render();
  return { el, render };
}

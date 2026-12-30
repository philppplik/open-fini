// Master pages by hand: found at the top of the Pages panel, a bar says that one is open and leads back, a changed header
// reaches every page that uses it, other pages and local changes stay, deleting asks, undo, save and reopen.
import { newLayout, onPage, pageTexts, reopen } from "./layout-lib.mjs";

const pageName = (j) => j.eval(() => window.openfini.page.name);
const dialog = (j, on) => j.until((o) => !!window.jt.dialog() === o, `the dialog ${on ? "opens" : "closes"}`, 5000, on);
const bar = (j) => j.eval(() => {
  const b = document.querySelector(".of-masterbar");
  return b && !b.hidden ? b.querySelector("[role=status]").textContent : "";
});
const inWindow = (j, sel) => j.eval((s) => {
  const r = document.querySelector(s)?.getBoundingClientRect();
  return !!r && r.width > 0 && r.top >= 0 && r.bottom <= innerHeight;
}, sel);

/** Types over the header of the master page that is open. */
async function rewriteHeader(j, text) {
  const at = await j.eval(() => {
    const app = window.openfini;
    const n = app.page.root.children.find((x) => x.name.startsWith("Header"));
    const [sx, sy] = app.pageToScreen(n.m[4] + 20, n.m[5] + 6);
    const r = app.cv.stage.getBoundingClientRect();
    return { x: r.left + sx, y: r.top + sy };
  });
  await j.click(at, { count: 2 });
  await j.until(() => !!window.openfini.textEditor, "a double-click starts typing in the header");
  await j.key("Ctrl+A");
  await j.type(text);
  await j.key("Escape");
  await j.key("Escape");
  await j.key("V");
}

export const journeys = [{
  name: "master-pages",
  options: { studio: "layout", lang: "de" },
  async run(j) {
    await newLayout(j, 5);

    // the way in: visible without scrolling
    j.ok(await j.eval(() => {
      const b = [...document.querySelectorAll(".of-pages sl-button, .of-pages button")].find((x) => x.textContent.trim() === "Neue Musterseite…");
      const r = b.getBoundingClientRect();
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!e && (b.contains(e) || b.shadowRoot?.contains(e) || e === b);
    }), "“New master page” is visible in the panel without scrolling");
    await j.click("text=Neue Musterseite…");
    await dialog(j, true);
    await j.click("text=Erstellen", { within: "sl-dialog[open]" });
    await dialog(j, false);
    const start = await pageTexts(j);
    j.equal([start[0], start[4]], ["", ""], "first and last page have no master page");
    j.ok(start[1] && start[1] === start[3], "the pages in between show header and footer");

    // the sign and the way back
    await j.click(await onPage(j, 0, 300, 400));
    j.equal(await bar(j), "", "no bar on a page");
    await j.click(".of-masterrow");
    j.ok((await bar(j)).includes("Änderungen erscheinen auf 3 Seiten"), "the bar names the master page and its pages");
    j.ok(await inWindow(j, ".of-masterbar sl-button, .of-masterbar button"), "the button that leads back is visible");
    await j.shot("editing");
    await rewriteHeader(j, "Jahresbericht");
    await j.click(".of-masterbar sl-button, .of-masterbar button");
    j.equal([await pageName(j), await bar(j)], ["Seite 1", ""], "back on the page from before");
    const changed = await pageTexts(j);
    j.ok([1, 2, 3].every((i) => changed[i].includes("Jahresbericht")), `the changed header is on every page of the master: ${changed}`);
    j.equal([changed[0], changed[4]], ["", ""], "other pages are untouched");

    // a local change stays when the master changes again
    await j.eval(() => { const a = window.openfini; a.setActivePage(a.doc.pages[2]); a.cv.fitPage(a.page); });
    const head = await j.eval(async () => {
      const { pageMasterItems } = await import("/src/engine/layout/master-ops.js");
      const n = pageMasterItems(window.openfini.doc, window.openfini.page).find((x) => x.node.name.startsWith("Header")).node;
      return [n.m[4] + 20, n.m[5] + 6];
    });
    await j.click(await onPage(j, 2, ...head), { count: 2 });
    await j.until(() => window.jt.all().some((e) => /auf dieser Seite bearbeiten/.test(e.textContent) && window.jt.visible(e)), "a double-click on a master item offers what to do");
    await j.shot("item-menu");
    await j.click(await j.eval(() => { // the entry also shows its shortcut, so its whole text is longer
      const r = window.jt.all().filter((e) => window.jt.visible(e) && e.textContent.trim().startsWith("„Kopfzeile links“ auf dieser Seite bearbeiten")).pop().getBoundingClientRect();
      return { x: r.left + 40, y: r.top + r.height / 2 };
    }));
    await j.until(() => window.openfini.selection[0]?.fromMaster, "the header is an object of this page now");
    await rewriteHeader(j, "Kapitel drei");
    await j.click(".of-masterrow");
    await rewriteHeader(j, "Bericht 2027");
    await j.key("Escape");
    j.equal(await pageName(j), "Seite 3", "Escape leads back too");
    const again = await pageTexts(j);
    j.ok(again[1].includes("Bericht 2027") && again[3].includes("Bericht 2027"), "the new header reaches the pages");
    j.ok(again[2].includes("Kapitel drei") && !again[2].includes("Bericht 2027"), "the local change stays");

    await reopen(j);
    j.equal(await pageTexts(j), again, "the same after saving and opening");
    await j.eval(() => window.openfini.dock.showPanel("pages"));
    await j.until(() => !!document.querySelector(".of-masterrow"), "the master page is in the panel");

    // deleting asks and can be undone
    const before = await j.eval(() => window.jt.state());
    await j.click(".of-masterrow", { button: "right" });
    await j.click("text=Löschen…");
    await dialog(j, true);
    j.ok(await j.eval(() => window.jt.dialog().innerText.includes("3")), "the question names the number of pages");
    await j.click("text=Löschen", { within: "sl-dialog[open]" });
    await dialog(j, false);
    j.equal(await j.eval(() => window.openfini.doc.masters.length), 0, "deleted");
    await j.key("Mod+Z");
    j.equal(await j.eval((b) => window.jt.diff(b, window.jt.state()), before), "", "one undo brings everything back");
  },
}, {
  name: "pages-panel-stays",
  options: { studio: "layout", lang: "en" },
  async run(j) {
    await newLayout(j, 14);
    const top = () => j.eval(() => {
      let e = document.querySelector(".of-pages__grid");
      while (e && e.scrollHeight <= e.clientHeight + 1) e = e.parentElement;
      return Math.round(e.scrollTop);
    });
    await j.eval(() => document.querySelector(".of-pagethumb:nth-child(13)").scrollIntoView({ block: "center" }));
    const at = await top();
    j.ok(at > 100, `the list is long enough to scroll: ${at}`);
    await j.click(".of-pagethumb:nth-child(13)");
    await j.eval(() => window.jt.tool("add_shape", { type: "rect", x: 10, y: 10, w: 80, h: 80 }));
    await new Promise((r) => setTimeout(r, 700)); // the panel draws its pictures a moment after a change
    j.equal(await top(), at, "a click and a change leave the list where it is");
  },
}];

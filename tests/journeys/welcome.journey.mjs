// The welcome window (docs/welcome-window.md): from the first start to a document, by every way it promises.
const win = () => document.querySelector(".of-wl:not(.is-closing) .of-wl__win");
const ready = () => document.querySelectorAll(".of-wl .of-wl__item[data-template]").length > 0;
const focused = () => {
  const a = document.activeElement;
  return a?.matches(".of-wl__find input") ? "search" : a?.dataset?.page || a?.dataset?.template || a?.dataset?.kind || a?.className || a?.tagName;
};
const doc = () => {
  const d = window.openfini.doc;
  return d && { studio: window.openfini.studio, kind: d.office?.kind || "", w: Math.round(d.pages[0].w), h: Math.round(d.pages[0].h), pages: d.pages.length };
};
/** Texts that are cut off or stick out, and buttons without a name. */
const layout = () => {
  const w = document.querySelector(".of-wl__win");
  const seen = [...w.querySelectorAll("*")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden");
  const main = w.querySelector(".of-wl__main");
  return {
    sideways: main.scrollWidth - main.clientWidth,
    form: [...w.querySelectorAll(".of-wl__form, .of-wl__sizes")].filter((e) => getComputedStyle(e).overflowX !== "visible" && e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
    outside: seen.filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 1 && !e.closest(".of-wl__chips"); }).length,
    nameless: seen.filter((e) => e.matches("button, input, select") && !(e.textContent.trim() || e.getAttribute("aria-label") || e.closest("label")?.textContent.trim())).map((e) => e.outerHTML.slice(0, 80)),
    cut: seen.filter((e) => e.matches(".of-wl__nav button, .of-wl__open button, h1, h2, h3, .of-wl__btn, .of-wl__cta, .of-wl__kind span, .of-wl__tabs button") && e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent.slice(0, 40)),
  };
};
const fits = async (j, where) => {
  const r = await j.eval(layout);
  j.equal([r.sideways > 1, r.form, r.outside, r.nameless, r.cut], [false, [], 0, [], []], where);
};

export const journeys = [
  {
    name: "welcome-first-start",
    options: { query: "welcome", prefs: { aiEnabled: true } },
    async run(j) {
      await j.until(ready, "the templates");
      j.equal(await j.eval(() => document.querySelector(".of-wl h1").textContent), "What do you want to make?", "the first question");
      j.equal(await j.eval(focused), "search", "the field has the focus");
      j.equal(await j.eval(() => document.querySelectorAll(".of-wl__main section").length), 2, "no more than the kinds and the templates");
      await fits(j, "first start");
      await j.shot("first");
      // the tour starts from here, and is not offered a second time
      await j.click("text=Show me around");
      await j.until(() => document.querySelector(".of-coach") && !document.querySelector(".of-wl"), "the tour");
      await j.key("Escape");
      await j.run("file.welcome");
      await j.until(ready, "the templates again");
      j.equal(await j.eval(() => [!!document.querySelector(".of-wl h1"), !!document.querySelector(".of-nudge")]), [false, false], "the daily page");
    },
  },
  {
    name: "welcome-template",
    options: { query: "welcome" },
    async run(j) {
      await j.until(ready, "the templates");
      await j.click(".of-wl__nav [data-page=templates]");
      const count = await j.eval(async () => (await (await import("/src/catalog/index.js")).listTemplates({ prefs: window.openfini.prefs })).length);
      j.equal(await j.eval(() => Number(document.querySelector(".of-wl__chips small").textContent)), count, "the count of all studios");
      j.equal(await j.eval(() => document.querySelectorAll(".of-wl [data-template]").length), count, "every template is there");
      j.equal(await j.eval(() => ["proto", "world", "sound"].filter((s) => document.querySelector(`.of-wl__chips [data-studio="${s}"]`))), [], "no Labs studio");
      await j.shot("templates");
      await j.click('.of-wl__sub [data-sub="money"]');
      await j.click('.of-wl__chips [data-studio="office"]');
      j.ok(await j.eval(() => { const x = document.querySelectorAll(".of-wl [data-template]"); return x.length > 1 && x.length < 10; }), "filtered");
      await j.shot("filtered");
      await j.click('[data-template="document-invoice"]');
      await j.until(() => window.openfini.doc?.office?.kind === "document", "the invoice");
      await j.until(() => !document.querySelector(".of-wl"), "the window closes");
      j.equal((await j.eval(doc)).studio, "office", "in Office");
      // closing the document does not bring the window back
      await j.eval(() => ((window.openfini.doc.saved = true), window.openfini.run("file.close")));
      await j.until(() => !window.openfini.docs.length, "the document to close");
      j.equal(await j.eval(() => [!!document.querySelector(".of-wl"), !document.querySelector(".of-bare").classList.contains("hidden")]), [false, true], "only the quiet line");
      await j.shot("quiet");
      await j.click("text=Open welcome window");
      await j.until(ready, "the way back");
    },
  },
  {
    name: "welcome-new",
    options: { query: "welcome" },
    async run(j) {
      await j.until(win, "the window");
      await j.click(".of-wl__nav [data-page=new]");
      await j.click('.of-wl__sub [data-sub="page"]');
      await fits(j, "New");
      await j.click('.of-wl [data-size="card-eu"]');
      const fill = async (name, value) => {
        await j.click(`.of-wl__form [data-f="${name}"]`);
        await j.type(value);
        await j.key("Tab");
      };
      await fill("Pages", "4");
      await fill("Bleed", "3");
      await j.shot("card");
      await j.click("text=Save as my size");
      await j.until(() => document.querySelector("sl-dialog[open] sl-input"), "the name");
      await j.type("Our card");
      await j.key("Enter");
      await j.until(() => [...document.querySelectorAll(".of-wl__own")].some((x) => x.textContent.includes("Our card")), "my size");
      await j.shot("my-size");
      await j.click(".of-wl__cta");
      await j.until(() => window.openfini.doc, "the document");
      const d = await j.eval(() => { const x = window.openfini.doc; return [window.openfini.studio, x.pages.length, Math.round(x.pages[0].w), Math.round(x.pages[0].h), Math.round(x.pages[0].bleed), x.unit, x.dpi]; });
      j.equal(d, ["layout", 4, 1004, 650, 35, "mm", 300], "85 × 55 mm, 4 pages, 3 mm bleed, 300 dpi");
      // Ctrl+N comes back to New with the kind of this studio, and to the size used last
      await j.key("Mod+N");
      await j.until(win, "New by keyboard");
      j.equal(await j.eval(() => [document.querySelector(".of-wl__sub .is-on").dataset.sub, document.querySelector(".of-wl__form h2").textContent]), ["page", "Our card"], "where one left off");
      await j.click(".of-wl__drop");
      j.equal(await j.eval(() => window.openfini.prefs.mySizes.length), 0, "a size can be deleted");
      // every kind makes a document of its own studio
      const kinds = await j.eval(async () => (await import("/src/catalog/kinds.js")).usableKinds(window.openfini.prefs).filter((k) => k.id !== "vibe").map((k) => [k.id, k.studio]));
      for (const [id, studio] of kinds) {
        await j.run("file.welcome", { page: "new", kind: id });
        const before = await j.eval(() => window.openfini.docs.length);
        await j.click(".of-wl__cta");
        await j.until((n) => window.openfini.docs.length === n + 1 && !document.querySelector(".of-wl:not(.is-closing)"), `an empty ${id}`, 15000, before);
        j.equal(await j.eval(() => window.openfini.studio), studio, id);
      }
    },
  },
  {
    name: "welcome-search",
    options: { query: "welcome", prefs: { aiEnabled: true, toursSeen: { welcome: true } } },
    async run(j) {
      await j.until(ready, "the templates");
      await j.type("rechnung");
      await j.until(() => document.querySelector('.of-wl [data-id="document-invoice"][aria-selected=true]'), "the invoice first, with a German word");
      const last = () => [...document.querySelectorAll(".of-wl [role=option]")].pop().dataset.id;
      j.equal(await j.eval(last), "vibe", "Vibe is the last row");
      await j.shot("search");
      await j.key("Escape");
      j.equal(await j.eval(() => [document.querySelector(".of-wl__find input").value, !!document.querySelector(".of-wl:not(.is-closing)")]), ["", true], "Esc clears the words first");
      await j.type("sourdough label 60 mm round");
      await j.until(() => document.querySelector('.of-wl [data-id^="new:drawing"]'), "the size");
      await j.shot("size");
      await j.key("Enter");
      await j.until(() => window.openfini.doc, "the drawing");
      j.equal(await j.eval(doc), { studio: "vector", kind: "", w: 709, h: 709, pages: 1 }, "60 × 60 mm at 300 dpi");
      // without AI there is no Vibe row, and nothing found says so
      await j.eval(() => window.openfini.setPref("aiEnabled", false));
      await j.run("file.welcome");
      await j.until(ready, "again");
      await j.key("Mod+K");
      await j.type("xqzt");
      j.equal(await j.eval(() => [document.querySelectorAll(".of-wl [role=option]").length, document.querySelector(".of-wl__main h2").textContent]), [0, "No template, file or help for “xqzt”"], "no result");
      await j.key("Enter");
      j.equal(await j.eval(() => window.openfini.docs.length), 1, "Enter does nothing then");
    },
  },
  {
    name: "welcome-vibe",
    options: { query: "welcome", prefs: { aiEnabled: true, toursSeen: { welcome: true } } },
    async run(j) {
      await j.until(ready, "the templates");
      await j.type("a flyer for our summer party");
      await j.key("Mod+Enter");
      await j.until(() => window.openfini.studio === "vibe" && !document.querySelector(".of-wl"), "Vibe");
      // no model is set up here: the words wait in the field, nothing is sent
      await j.until(() => window.jt.all().some((e) => (e.matches?.("textarea") ? e.value : e.isContentEditable && e.textContent)?.includes?.("a flyer for our summer party")), "the words in the field of Vibe");
      await j.shot("words");
    },
  },
  {
    name: "welcome-close",
    options: { query: "welcome", prefs: { toursSeen: { welcome: true } } },
    async run(j) {
      await j.until(ready, "the templates");
      // keyboard alone: field, sidebar, content; arrows inside a group
      await j.key("Tab"); // the close button
      await j.key("Tab");
      j.equal(await j.eval(focused), "home", "the sidebar is one stop");
      await j.key("ArrowDown", 2);
      j.equal(await j.eval(focused), "templates", "arrows move in it");
      await j.key("Home");
      await j.key("Tab", 4); // Open file, Open folder, Show at start, then the content
      j.equal(await j.eval(focused), "drawing", "the first kind");
      await j.key("ArrowRight");
      j.equal(await j.eval(focused), "photo", "the next kind");
      j.equal(await j.eval(() => { window.openfini.setTool("move"); return true; }), true, "a tool");
      await j.key("t");
      j.equal(await j.eval(() => window.openfini.tool.id), "move", "letters do not reach the tools behind it");
      await j.click(".of-wl__start");
      j.equal(await j.eval(() => window.openfini.prefs.showWelcome), false, "Show at start is off at once");
      await j.click(".of-wl__start");
      await j.key("Escape");
      await j.until(() => !document.querySelector(".of-wl"), "Esc closes it");
      j.equal(await j.eval(() => window.openfini.docs.length), 0, "nothing was made");
      // the menu, the palette and the logo know the way back
      j.equal(await j.eval(() => { const c = window.openfini.commands.get("file.welcome"); return [c.label, c.shortcut]; }), ["Welcome Window", "Mod+Alt+Home"], "the command");
      await j.key("Mod+Alt+Home");
      await j.until(win, "the shortcut");
      // a studio button filters the window, Vibe closes it
      await j.eval(() => window.openfini.setStudio("code", { user: true }));
      await j.until(() => document.querySelector('.of-wl__chips [data-studio="code"].is-on'), "the templates of Code");
      await j.click(".of-wl__x:not(.of-wl__xopen)");
      await j.until(() => !document.querySelector(".of-wl"), "the ×");
    },
  },
  {
    name: "welcome-file",
    options: { query: "welcome", prefs: { toursSeen: { welcome: true } } },
    async run(j) {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#c33"/></svg>';
      await j.until(ready, "the window");
      await j.openFile("a.svg", svg, "image/svg+xml");
      await j.until(() => window.openfini.docs.length === 1 && !document.querySelector(".of-wl"), "a dropped file closes the window");
      // saved: it is under Continue, with a picture that was made here, and gone with Clear recent
      await j.eval(async () => {
        const app = window.openfini;
        app.doc.name = "Red square"; // as saving under a name does
        const { saveOfini } = await import("/src/core/ofini.js");
        const { noteRecent } = await import("/src/core/note-recent.js");
        await noteRecent(app, app.doc, { name: "Red square.ofini", bytes: await saveOfini(app.doc) });
      });
      await j.until(async () => { const s = await import("/src/core/storage.js"); const [r] = await s.getRecents(); const p = r && (await s.getRecentPicture(r.id)); return p?.length > 100 && p.length <= 20480; }, "the small picture");
      await j.run("file.welcome");
      await j.until(() => document.querySelector(".of-wl section .of-wl__pic img[src^=blob]"), "the picture on Home");
      await j.click(".of-wl__nav [data-page=recent]");
      await j.shot("recent");
      await j.click(".of-wl__file");
      await j.until(() => window.openfini.docs.length === 2 && window.openfini.doc.name === "Red square", "the file opens again");
      await j.run("file.clearRecent", { confirmed: true }); // at once: opening is still writing its copy
      await j.eval(() => new Promise((r) => setTimeout(r, 2500)));
      j.equal(await j.eval(async () => (await (await import("/src/core/storage.js")).kvKeys()).filter((k) => k.startsWith("recent:") && !k.includes("Red square"))), [], "no other file");
      const left = await j.eval(async () => { const s = await import("/src/core/storage.js"); const ids = (await s.getRecents()).map((r) => r.id); return (await s.kvKeys()).filter((k) => /^recent(-pic)?:/.test(k) && !ids.includes(k.replace(/^recent(-pic)?:/, ""))); });
      j.equal(left, [], "nothing is left of a file that is not in the list");
      // names are text, whatever a file or a stored list says
      await j.eval(async () => {
        const s = await import("/src/core/storage.js");
        const mark = '<img class="from-a-name">';
        await s.kvSet("recents", [{ id: "x1", name: { innerHTML: mark }, time: 5 }, { id: "x2", name: `${mark}.ofini`, kind: "drawing", time: 5 }, null, "x"]);
      });
      await j.run("file.welcome");
      await j.click(".of-wl__nav [data-page=recent]");
      await j.until(() => document.querySelectorAll(".of-wl__file").length === 2, "both files");
      j.equal(await j.eval(() => [document.querySelectorAll(".from-a-name").length, [...document.querySelectorAll(".of-wl__file b")].map((b) => b.textContent)]), [0, ["Untitled", '<img class="from-a-name">.ofini']], "names as text");
      // the installed app starts with a file: the window does not appear, not even for a moment
      await j.s("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
        const mm = window.matchMedia.bind(window);
        window.matchMedia = (q) => (/display-mode/.test(q) ? { matches: true, addEventListener() {}, removeEventListener() {} } : mm(q));
        const file = new File([${JSON.stringify(svg)}], "b.svg", { type: "image/svg+xml" });
        Object.defineProperty(window, "launchQueue", { value: { setConsumer: (fn) => setTimeout(() => fn({ files: [{ getFile: async () => file }] }), 60) } });
        new MutationObserver(() => document.querySelector(".of-wl") && (window.sawWelcome = true)).observe(document, { childList: true, subtree: true });
      })()` });
      j.query += "&fresh";
      await j.load();
      await j.until(() => window.openfini.docs.length === 1, "the file");
      await j.eval(() => new Promise((r) => setTimeout(r, 800)));
      j.equal(await j.eval(() => !!window.sawWelcome), false, "no window in front of the file");
    },
  },
  {
    name: "welcome-phone",
    options: { query: "welcome", view: { width: 390, height: 844 }, prefs: { toursSeen: { welcome: true } } },
    async run(j) {
      await j.until(ready, "the templates");
      for (const page of ["home", "new", "templates", "recent", "learn"]) {
        await j.click(`.of-wl__tabs [data-page=${page}]`);
        await j.eval(() => window.jt.frames(4));
        await fits(j, `${page} at 390 px`);
        await j.shot(page);
      }
      await j.click(".of-wl__tabs [data-page=new]");
      await j.click('.of-wl [data-size="square"]');
      await j.click(".of-wl__cta");
      await j.until(() => window.openfini.doc, "the document");
      j.equal((await j.eval(doc)).w, 1080, "square");
    },
  },
  ...[["1280", 1280, 800, "en"], ["1024", 1024, 700, "de"], ["720", 720, 900, "de"], ["390-de", 390, 844, "de"]].map(([name, width, height, lang]) => ({
    name: `welcome-size-${name}`,
    options: { query: "welcome", view: { width, height }, lang, theme: "dark", prefs: { aiEnabled: true, labsProto: true, labsWorld: true, labsSound: true } },
    async run(j) {
      await j.until(ready, "the templates");
      await fits(j, "first start");
      for (const page of ["home", "new", "templates", "recent", "learn"]) {
        await j.eval((p) => window.openfini.run("file.welcome", { page: p }), page);
        await j.eval(() => window.jt.frames(4));
        await fits(j, `${page} at ${width} px, ${lang}`);
        await j.shot(page);
      }
      if (width === 1280) j.ok(await j.eval(async () => { await window.openfini.run("file.welcome", { page: "home" }); await window.jt.frames(4); const m = document.querySelector(".of-wl__main"); return m.scrollHeight <= m.clientHeight + 1; }), "Home does not scroll at 1280 × 800");
    },
  })),
];

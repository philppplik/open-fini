// Layout-studio panels: Pages (with masters) and Styles (paragraph and character styles).
import { h, empty, clone, uid, frameScheduler, debounce } from "../../core/util.js";
import { buildPageDL } from "../../engine/dl.js";
import { renderToCanvas } from "../../engine/backends/canvas.js";
import { iconButton, button, selectField, switchField, section } from "../controls.js";
import { promptDialog } from "../dialogs.js";
import { openContextMenu } from "../context-menu/service.js";
import { initMasterCanvas, openMaster } from "../master-canvas.js";
import { t } from "../../i18n/index.js";
import { currentFormat, textTargets } from "../../studios/tools/text.js";
import * as T from "../../engine/layout/text-model.js";

const N_ = (s) => s; // marks texts for the i18n catalog

// ------------------------------------------------------------------ pages

export function createPagesPanel(app) {
  const grid = h("div.of-pages__grid");
  const mastersBox = h("div.of-pages__masters");
  const masterSel = h("div.of-pages__assign");
  const facing = switchField({ label: "Facing pages", value: false, onChange: (v) => app.run("layout.facingPages", { facing: v }).then(() => app.cv?.fitAll()) });
  const bar = h(
    "div.of-pages__bar",
    iconButton({ icon: "file-earmark-plus", label: "Add page after the current page", onClick: () => app.run("doc.addPage") }),
    iconButton({ icon: "files", label: "Duplicate page", onClick: () => app.run("doc.duplicatePage") }),
    iconButton({ icon: "trash3", label: "Delete page", onClick: () => app.run("doc.deletePage") }),
    h("span.grow"),
    iconButton({ icon: "layout-sidebar", label: "Fit all pages", onClick: () => app.cv?.fitAll() }),
  );
  const el = h("div.of-panel.of-pages", bar, section(t("Master pages"), h("div", mastersBox, masterSel, button(N_("New master page…"), () => app.run("doc.addMaster"))), { open: true }), grid, h("div.of-pages__foot", facing.el));
  let dragPage = null;
  let dragMaster = null; // a master row dropped on a page applies it
  if (!app._masterCanvas) initMasterCanvas(app), (app._masterCanvas = true);

  const open = (page) => {
    if (app.doc.masters.includes(page)) return openMaster(app, page);
    app.setActivePage(page);
    app.cv?.fitPage(page);
  };
  /** Click, Enter, right-click and the menu key for a page or a master in the list. */
  function interactive(el, page, menu) {
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.addEventListener("click", (e) => !e.target.closest("button, sl-icon-button") && open(page));
    el.addEventListener("keydown", (e) => {
      if (e.target !== el || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      open(page);
    });
    const show = (x, y, event) => openContextMenu(app, { kind: "layout-page", x, y, event, data: { page }, base: menu() });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const b = el.getBoundingClientRect();
      show(e.clientX || b.left + 12, e.clientY || b.top + 12, e);
    });
    return show;
  }

  function pageMenu(page) {
    const { doc } = app;
    const at = (id, args) => () => {
      app.setActivePage(page);
      return app.run(id, args);
    };
    return [
      { label: "Master Page", icon: "file-earmark-text", items: [
        { label: "None", checked: !page.masterId, run: () => app.run("layout.applyMaster", { master: "none", pages: page.id }) },
        ...doc.masters.map((m) => ({ label: m.name, checked: m.id === page.masterId, run: () => app.run("layout.applyMaster", { master: m.id, pages: page.id }) })),
        "-",
        { label: "New Master from This Page…", run: at("doc.addMaster", { from: page.id }) },
      ] },
      ...(page.masterId ? [{ label: "Edit Master Items on This Page", icon: "pencil", run: at("layout.overrideMasterItems") }] : []),
      ...(page.overridden?.length ? [{ label: "Restore Master Items", icon: "arrow-counterclockwise", run: () => app.run("layout.restoreMasterItems", { pages: page.id }) }] : []),
      "-",
      { label: "Duplicate Page", icon: "files", run: at("doc.duplicatePage") },
      { label: "Delete Page", icon: "trash3", disabled: doc.pages.length < 2, run: at("doc.deletePage") },
    ];
  }
  const masterMenu = (m) => [
    { label: "Edit Master Page", icon: "pencil", run: () => open(m) },
    { label: "Apply to Pages…", icon: "file-earmark-check", run: () => app.run("layout.applyMaster", { master: m.id }) },
    { label: "Options…", icon: "sliders", run: () => app.run("layout.masterOptions", { master: m.id }) },
    { label: "Duplicate", icon: "files", run: () => app.run("layout.duplicateMaster", { master: m.id }) },
    "-",
    { label: "Delete…", icon: "trash3", run: () => app.run("layout.deleteMaster", { master: m.id }) },
  ];

  function thumb(page) {
    const maxW = 92;
    const s = Math.min(maxW / page.w, 120 / page.h);
    const w = Math.max(1, Math.round(page.w * s));
    const hh = Math.max(1, Math.round(page.h * s));
    const c = renderToCanvas(buildPageDL(app.doc, page), { scale: s, width: w, height: hh, bg: page.bg || "#ffffff" });
    c.className = "of-pagethumb__img";
    c.style.width = `${w}px`;
    c.style.height = `${hh}px`;
    return c;
  }

  // One card per page and one row per master, kept while the page exists: the list neither jumps nor loses the focus,
  // and a click that changes the document still reaches the button it started on.
  const cards = new WeakMap();
  const kept = (page, make) => cards.get(page) || (cards.set(page, make()), cards.get(page));
  /** Puts exactly these children into `box` and moves only what is out of place. */
  function place(box, list) {
    for (const c of [...box.children]) if (!list.includes(c)) c.remove();
    list.forEach((c, i) => box.children[i] !== c && box.insertBefore(c, box.children[i] || null));
  }

  function makeCard(page) {
    const card = h("div.of-pagethumb", { draggable: true });
    interactive(card, page, () => pageMenu(page));
    card.addEventListener("dragstart", () => {
      dragPage = page;
      dragMaster = null;
    });
    card.addEventListener("dragover", (e) => {
      if (dragMaster || (dragPage && dragPage !== page)) {
        e.preventDefault();
        card.classList.add("drop");
      }
    });
    card.addEventListener("dragleave", () => card.classList.remove("drop"));
    card.addEventListener("drop", (e) => {
      const { doc } = app;
      e.preventDefault();
      card.classList.remove("drop");
      if (dragMaster) app.run("layout.applyMaster", { master: dragMaster.id, pages: page.id });
      else if (dragPage && dragPage !== page) {
        doc.tx("Reorder Pages", () => {
          doc.movePage(dragPage, doc.pages.indexOf(page));
          doc.relayoutPages(doc.settings.facing);
        });
        render();
      }
    });
    return card;
  }

  function makeRow(m) {
    const name = h("span.of-masterrow__name");
    const count = h("span.of-masterrow__count");
    const row = h("div.of-masterrow", { draggable: true, title: t("Click to edit, drag onto a page to apply") }, h("sl-icon"), name, count);
    const show = interactive(row, m, () => masterMenu(m));
    row.addEventListener("dragstart", () => {
      dragMaster = m;
      dragPage = null;
    });
    row.addEventListener("dragend", () => (dragMaster = null));
    row.append(
      iconButton({ icon: "pencil", label: "Edit Master Page", onClick: () => open(m) }),
      iconButton({ icon: "three-dots", label: "Master page menu", onClick: (e) => {
        const b = (e?.currentTarget || row).getBoundingClientRect();
        show(b.left, b.bottom, e);
      } }),
    );
    row._set = (on, uses) => {
      row.classList.toggle("active", on);
      row.firstChild.name = m.spread ? "layout-split" : "file-earmark-text";
      name.textContent = m.name;
      count.textContent = uses ? t("{n, plural, one {# page} other {# pages}}", { n: uses }) : t("unused");
      row.setAttribute("aria-label", `${t("Edit Master Page")}: ${m.name}, ${count.textContent}`);
    };
    return row;
  }

  let assignKey = "";
  function render() {
    const doc = app.doc;
    if (!doc) {
      [grid, mastersBox, masterSel].forEach(empty);
      assignKey = "";
      return;
    }
    const cur = app.page;
    place(grid, doc.pages.map((page, i) => {
      const master = doc.masters.find((m) => m.id === page.masterId);
      const card = kept(page, () => makeCard(page));
      card.replaceChildren(thumb(page), h("span.of-pagethumb__label", `${i + 1}${master ? ` · ${master.name}` : ""}`));
      card.title = page.name;
      card.classList.toggle("active", page === cur);
      card.setAttribute("aria-label", master ? t("Page {n}, master page {name}", { n: i + 1, name: master.name }) : t("Page {n}", { n: i + 1 }));
      if (page === cur) card.setAttribute("aria-current", "page");
      else card.removeAttribute("aria-current");
      return card;
    }));
    place(mastersBox, doc.masters.map((m) => {
      const row = kept(m, () => makeRow(m));
      row._set(m === cur, doc.pages.filter((p) => p.masterId === m.id).length);
      return row;
    }));
    facing.set(!!doc.settings.facing);
    const editing = doc.masters.includes(cur);
    const key = JSON.stringify([doc.id, editing, editing ? "" : [cur?.id, cur?.masterId], doc.masters.map((m) => [m.id, m.name])]);
    if (key === assignKey) return;
    assignKey = key;
    empty(masterSel);
    if (editing) {
      masterSel.append(h("p.of-hint", t("What you place here appears on every page that uses this master page. Text ▸ Insert Page Number numbers the pages.")));
    } else if (doc.masters.length) {
      const f = selectField({
        label: "Master for this page",
        value: cur.masterId || "",
        options: [{ value: "", label: "None" }, ...doc.masters.map((m) => ({ value: m.id, label: m.name }))],
        onChange: (v) => (v || null) !== (cur.masterId || null) && app.run("layout.applyMaster", { master: v || "none", pages: cur.id }),
      });
      masterSel.append(f.el);
    } else masterSel.append(h("p.of-hint", t("A master page repeats a header, page number or logo on all pages you choose.")));
  }

  const sched = frameScheduler(render);
  const slow = debounce(render, 400);
  for (const ev of ["doc", "page"]) app.on(ev, sched);
  app.on("docchange", slow);
  render();
  return { el, show: render };
}

// ------------------------------------------------------------------ styles

export function createStylesPanel(app) {
  const paraList = h("div.of-styles__list");
  const charList = h("div.of-styles__list");
  const el = h(
    "div.of-panel.of-styles",
    section(
      t("Paragraph styles"),
      h("div", paraList, h("div.of-row", button(t("New from selection"), () => createStyle("paragraph")), button(t("Add defaults"), addDefaults))),
    ),
    section(t("Character styles"), h("div", charList, h("div.of-row", button(t("New from selection"), () => createStyle("character"))))),
    h("p.of-hint", t("Select text (or a text frame), then click a style to apply it. Use “Update” to redefine a style from the current formatting.")),
  );

  function stylesCopy() {
    return clone(app.doc.styles);
  }

  async function createStyle(kind) {
    const f = currentFormat(app);
    if (!f) return app.toast(t("Select some text first."), "warning");
    const name = await promptDialog({ title: kind === "paragraph" ? t("New paragraph style") : t("New character style"), label: "Name", value: kind === "paragraph" ? t("Paragraph Style") : t("Character Style") });
    if (!name) return;
    const styles = stylesCopy();
    const id = uid("st");
    if (kind === "paragraph") styles.paragraph[id] = { name, attrs: pickPara(f.para), char: pickChar(f.char) };
    else styles.character[id] = { name, attrs: pickChar(f.char) };
    app.doc.setStyles(styles, "New Style");
    render();
  }

  function addDefaults() {
    const styles = stylesCopy();
    const add = (name, attrs, char) => {
      if (Object.values(styles.paragraph).some((s) => s.name === name)) return;
      styles.paragraph[uid("st")] = { name, attrs, char };
    };
    add("Body", { lineHeight: 1.45, spaceAfter: 8, align: "left", hyphenate: true }, { fontSize: 14, fontWeight: 400 });
    add("Heading 1", { lineHeight: 1.1, spaceBefore: 18, spaceAfter: 10, keepWithNext: true }, { fontSize: 40, fontWeight: 700 });
    add("Heading 2", { lineHeight: 1.15, spaceBefore: 14, spaceAfter: 8, keepWithNext: true }, { fontSize: 28, fontWeight: 650 });
    add("Heading 3", { lineHeight: 1.2, spaceBefore: 10, spaceAfter: 6, keepWithNext: true }, { fontSize: 20, fontWeight: 600 });
    add("Caption", { lineHeight: 1.3, spaceAfter: 6 }, { fontSize: 11, fontStyle: "italic" });
    add("Quote", { lineHeight: 1.5, indentLeft: 28, spaceBefore: 8, spaceAfter: 8 }, { fontSize: 18, fontStyle: "italic" });
    app.doc.setStyles(styles, "Add Default Styles");
    render();
  }

  function applyStyle(kind, id) {
    const { session, nodes } = textTargets(app);
    const doc = app.doc;
    if (!nodes.length) return app.toast(t("Select some text first."), "warning");
    const fn = kind === "paragraph" ? T.applyParaStyle : T.applyCharStyle;
    doc.tx("Apply Style", () => {
      for (const n of nodes) {
        const story = doc.stories[n.storyId].story;
        let from = 0;
        let to = T.storyLength(story);
        if (session && session.node === n) {
          from = Math.min(session.caret, session.anchor);
          to = Math.max(session.caret, session.anchor);
        }
        doc.setStory(n.storyId, fn(story, from, to, id), "Apply Style");
      }
    });
  }

  function listFor(kind, list) {
    empty(list);
    const defs = app.doc?.styles[kind] || {};
    const ids = Object.keys(defs);
    if (!ids.length) list.append(h("div.of-empty", kind === "paragraph" ? t("No paragraph styles yet.") : t("No character styles yet.")));
    for (const id of ids) {
      const st = defs[id];
      const row = h("div.of-stylerow", h("button.of-stylerow__name", { type: "button", title: t("Apply style") }, st.name));
      row.firstChild.addEventListener("click", () => applyStyle(kind, id));
      row.append(
        iconButton({ icon: "arrow-repeat", label: "Update style from current formatting", onClick: () => {
          const f = currentFormat(app);
          if (!f) return;
          const styles = stylesCopy();
          if (kind === "paragraph") {
            styles.paragraph[id].attrs = pickPara(f.para);
            styles.paragraph[id].char = pickChar(f.char);
          } else styles.character[id].attrs = pickChar(f.char);
          app.doc.setStyles(styles, "Update Style");
        } }),
        iconButton({ icon: "pencil", label: "Rename", onClick: async () => {
          const name = await promptDialog({ title: "Rename style", label: "Name", value: st.name });
          if (!name) return;
          const styles = stylesCopy();
          styles[kind][id].name = name;
          app.doc.setStyles(styles, "Rename Style");
          render();
        } }),
        iconButton({ icon: "trash3", label: "Delete style", onClick: () => {
          const styles = stylesCopy();
          delete styles[kind][id];
          app.doc.setStyles(styles, "Delete Style");
          render();
        } }),
      );
      list.append(row);
    }
  }

  function render() {
    listFor("paragraph", paraList);
    listFor("character", charList);
  }
  const sched = frameScheduler(render);
  for (const ev of ["doc", "docchange"]) app.on(ev, sched);
  render();
  return { el, show: render };
}

const PARA_KEYS = ["align", "lineHeight", "spaceBefore", "spaceAfter", "indentFirst", "indentLeft", "indentRight", "hyphenate", "keepWithNext", "keepLinesTogether", "bullet", "dropCap"];
const CHAR_KEYS = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "color", "underline", "strike", "tracking", "baselineShift", "caps"];
const pickKeys = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== false && o[k] !== 0).map((k) => [k, o[k]]));
const pickPara = (a) => pickKeys(a, PARA_KEYS);
const pickChar = (a) => pickKeys(a, CHAR_KEYS);

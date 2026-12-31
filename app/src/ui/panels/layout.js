// Layout-studio panels: Pages (with masters) and Styles (paragraph and character styles).
import { h, empty, clone, uid, frameScheduler, debounce } from "../../core/util.js";
import { buildPageDL } from "../../engine/dl.js";
import { renderToCanvas } from "../../engine/backends/canvas.js";
import { iconButton, button, selectField, switchField, section } from "../controls.js";
import { promptDialog, confirmDialog } from "../dialogs.js";
import { openContextMenu } from "../context-menu/service.js";
import { initMasterCanvas, openMaster } from "../master-canvas.js";
import { t } from "../../i18n/index.js";
import { currentFormat, textTargets } from "../../studios/tools/text.js";
import * as T from "../../engine/layout/text-model.js";
import { applyParagraphStyle, applyCharacterStyle, stylesAt, PARA_KEYS, CHAR_KEYS } from "../../engine/layout/style-ops.js";
import { docUnit } from "../../core/text-ops.js";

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
    h("p.of-hint", t("Select text or a text frame and click a style. Change the look of the text and press ⟳ to give the style that look; all texts with the style follow.")),
  );

  function stylesCopy() {
    return clone(app.doc.styles);
  }

  async function createStyle(kind) {
    const f = currentFormat(app);
    if (!f) return app.toast(t("Select some text first."), "warning");
    const name = await promptDialog({ title: kind === "paragraph" ? t("New paragraph style") : t("New character style"), label: "Name", value: free(kind, kind === "paragraph" ? t("Paragraph Style") : t("Character Style")) });
    if (!name) return;
    const styles = stylesCopy();
    const id = uid("st");
    if (kind === "paragraph") styles.paragraph[id] = { name, attrs: pickPara(f.para), char: pickChar(f.char) };
    else styles.character[id] = { name, attrs: pickChar(f.char) };
    app.doc.tx("New Style", () => {
      app.doc.setStyles(styles, "New Style");
      applyStyle(kind, id); // the text it was made from uses it
    });
    render();
  }

  /** `name`, or with a number when a style has it already. */
  function free(kind, name) {
    const used = new Set(Object.values(app.doc.styles[kind]).map((s) => s.name));
    let n = 1;
    while (used.has(n > 1 ? `${name} ${n}` : name)) n++;
    return n > 1 ? `${name} ${n}` : name;
  }

  function addDefaults() {
    const u = docUnit(app.doc);
    const styles = stylesCopy();
    const add = (names, attrs, char) => {
      if (Object.values(styles.paragraph).some((s) => names.includes(s.name))) return;
      const px = (o, keys) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, keys.includes(k) ? Math.round(v * u * 10) / 10 : v]));
      styles.paragraph[uid("st")] = { name: names[1], attrs: px(attrs, ["spaceBefore", "spaceAfter", "indentLeft"]), char: px(char, ["fontSize"]) };
    };
    add(["Body", t("Body text")], { lineHeight: 1.45, spaceAfter: 8, align: "left", hyphenate: true }, { fontSize: 14, fontWeight: 400 });
    add(["Heading 1", t("Heading 1")], { lineHeight: 1.1, spaceBefore: 18, spaceAfter: 10, keepWithNext: true }, { fontSize: 40, fontWeight: 700 });
    add(["Heading 2", t("Heading 2")], { lineHeight: 1.15, spaceBefore: 14, spaceAfter: 8, keepWithNext: true }, { fontSize: 28, fontWeight: 650 });
    add(["Heading 3", t("Heading 3")], { lineHeight: 1.2, spaceBefore: 10, spaceAfter: 6, keepWithNext: true }, { fontSize: 20, fontWeight: 600 });
    add(["Caption", t("Caption")], { lineHeight: 1.3, spaceAfter: 6 }, { fontSize: 11, fontStyle: "italic" });
    add(["Quote", t("Quote")], { lineHeight: 1.5, indentLeft: 28, spaceBefore: 8, spaceAfter: 8 }, { fontSize: 18, fontStyle: "italic" });
    app.doc.setStyles(styles, "Add Default Styles");
    render();
  }

  function applyStyle(kind, id, all = false) {
    const { session, nodes } = textTargets(app);
    const doc = app.doc;
    if (!nodes.length) return app.toast(t("Select some text first."), "warning");
    if (kind === "character" && session && session.caret === session.anchor) return app.toast(t("Select the characters that should get this style."), "warning");
    const fn = kind === "paragraph" ? applyParagraphStyle : applyCharacterStyle;
    doc.tx("Apply Style", () => {
      for (const n of nodes) {
        const story = doc.stories[n.storyId].story;
        const own = session?.node === n;
        const from = own ? Math.min(session.caret, session.anchor) : 0;
        const to = own ? Math.max(session.caret, session.anchor) : T.storyLength(story);
        doc.setStory(n.storyId, fn(story, from, to, id, { all }), "Apply Style");
      }
    });
    app.emit("textcaret");
  }

  /** Gives a style the look of the selected text, which then follows the style. All texts with the style change. */
  function updateStyle(kind, id) {
    const f = currentFormat(app);
    if (!f) return app.toast(t("Select text that looks as the style should look."), "warning");
    const styles = stylesCopy();
    const { basedOn, next } = styles[kind][id];
    const keep = { name: styles[kind][id].name, ...(basedOn && { basedOn }), ...(next && { next }) };
    styles[kind][id] = kind === "paragraph" ? { ...keep, attrs: pickPara(f.para), char: pickChar(f.char) } : { ...keep, attrs: pickChar(f.char) };
    const here = stylesAt(app.doc.stories[f.node.storyId].story, f.session ? Math.min(f.session.caret, f.session.anchor) : 0);
    app.doc.tx("Update Style", () => {
      app.doc.setStyles(styles, "Update Style");
      if (here[kind] === id && kind === "paragraph") applyStyle(kind, id);
    });
    app.toast(t("“{name}” updated. All texts with this style have changed.", { name: keep.name }), "success");
  }

  async function deleteStyle(kind, id) {
    const { name } = app.doc.styles[kind][id];
    const uses = Object.values(app.doc.stories).filter(({ story }) => story.paragraphs.some((p) => (kind === "paragraph" ? p.styleId === id : p.runs.some((r) => r.styleId === id)))).length;
    if (uses && !(await confirmDialog({ title: t("Delete style “{name}”?", { name }), message: t("{n, plural, one {# text uses} other {# texts use}} this style and will lose its look.", { n: uses }), ok: "Delete", danger: true }))) return;
    const styles = stylesCopy();
    delete styles[kind][id];
    app.doc.setStyles(styles, "Delete Style");
    render();
  }

  function listFor(kind, list) {
    empty(list);
    const defs = app.doc?.styles[kind] || {};
    const ids = Object.keys(defs);
    if (!ids.length) list.append(h("div.of-empty", kind === "paragraph" ? t("No paragraph styles yet.") : t("No character styles yet.")));
    const target = textTargets(app);
    const node = target.nodes[0];
    const here = node ? stylesAt(app.doc.stories[node.storyId].story, target.session ? Math.min(target.session.caret, target.session.anchor) : 0) : null;
    for (const id of ids) {
      const st = defs[id];
      const on = here?.[kind] === id;
      const changed = on && here.local;
      const apply = h("button.of-stylerow__name", {
        type: "button", "aria-pressed": String(on),
        title: changed ? t("The text differs from this style. Alt+click removes the differences.") : t("Click to apply. Alt+click also removes all other formatting."),
      }, st.name, changed ? h("span", { "aria-label": t("changed by hand") }, " +") : null);
      apply.addEventListener("click", (e) => applyStyle(kind, id, e.altKey));
      list.append(h("div.of-stylerow", apply,
        iconButton({ icon: "arrow-repeat", label: t("Update “{name}” to look like the selected text", { name: st.name }), onClick: () => updateStyle(kind, id) }),
        iconButton({ icon: "pencil", label: "Rename", onClick: async () => {
          const name = await promptDialog({ title: "Rename style", label: "Name", value: st.name });
          if (!name) return;
          const styles = stylesCopy();
          styles[kind][id].name = name;
          app.doc.setStyles(styles, "Rename Style");
          render();
        } }),
        iconButton({ icon: "trash3", label: "Delete style", onClick: () => deleteStyle(kind, id) }),
      ));
    }
  }

  function render() {
    const at = [...el.querySelectorAll("button")].indexOf(document.activeElement);
    listFor("paragraph", paraList);
    listFor("character", charList);
    if (at >= 0) el.querySelectorAll("button")[at]?.focus(); // the rows are new, the keyboard stays where it was
  }
  const sched = frameScheduler(render);
  for (const ev of ["doc", "docchange", "selection", "textcaret"]) app.on(ev, sched);
  render();
  return { el, show: render };
}

const pickKeys = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined && o[k] !== null && o[k] !== false && o[k] !== 0).map((k) => [k, o[k]]));
const pickPara = (a) => pickKeys(a, PARA_KEYS);
const pickChar = (a) => pickKeys(a, CHAR_KEYS);

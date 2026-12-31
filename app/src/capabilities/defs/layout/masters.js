// Master pages: list, create, duplicate, change, apply, delete, and their items on single pages.
// The operations are in engine/layout/master-ops.js.
import { t } from "../../../i18n/index.js";
import { CapabilityError } from "../../errors.js";
import { PresetList } from "../../presets.js";
import * as ops from "../../../engine/layout/master-ops.js";
import { copyNodes, keepLinks } from "./page-ops.js";

const N_ = (s) => s;
const TOOL = {
  tool: "layout_master",
  toolTitle: "Master pages",
  toolSummary: "Master pages: what is on them appears on every page that uses them. One call can do it all: create with header, footer, pageNumber and applyTo. Texts may contain {page}, {pages}, {title}, {date}, {name} (page name) and {heading} (current heading, or {heading:Style name}). Each call is one undo step.",
};
const pagesRef = (description) => ({ anyOf: [{ type: "string" }, { type: "integer" }], description });
const PAGES = "Pages, e.g. page:3, page:3-8, page:odd, page:even, page:inner (all but the first and last), page:all, page:current";
const master = (description = "Master page: id or master:Name") => ({ type: "string", minLength: 1, description });
const RUNNING = {
  type: "object",
  properties: { left: { type: "string", maxLength: 500 }, center: { type: "string", maxLength: 500 }, right: { type: "string", maxLength: 500 } },
  additionalProperties: false,
};
const running = (what, usual) => ({ anyOf: [{ type: "string", maxLength: 500 }, { type: "boolean" }, RUNNING], description: `${what}: a text (centered), {left, center, right}, or true for ${usual}. On a spread, right means the outer edge` });
const HEADER = running("Header", "the document name");
const FOOTER = running("Footer", "the page number");
const NUMBER = { anyOf: [{ type: "boolean" }, { type: "string", enum: ["left", "center", "right"] }], description: "Page number in the footer, at this place" };
const SIDES = { type: "string", enum: ["single", "spread"], description: "spread: a left and a right side; pages take the side they are on" };
const ITEMS = { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Master items by id or name (default: all)" };
const NAME = (description) => ({ type: "string", minLength: 1, maxLength: 80, description });

/** Starting points for a master page. People can import their own next to these; see presets.js. */
export const MASTER_PRESETS = new PresetList({
  kind: "master-layout",
  label: "Master page layouts",
  schema: { type: "object", properties: { sides: SIDES, header: HEADER, footer: FOOTER, pageNumber: NUMBER }, additionalProperties: false },
  builtin: [
    { id: "header-footer", name: N_("Header, footer and page number"), data: { header: { left: "{title}", right: "{date}" }, footer: { left: "{heading}", right: "{page}" } } },
    { id: "page-number", name: N_("Page number only"), data: { pageNumber: "center" } },
    { id: "book", name: N_("Book: page numbers outside, chapter in the header"), data: { sides: "spread", header: { right: "{heading}" }, footer: { right: "{page}" } } },
    { id: "report", name: N_("Report: page x of y"), data: { header: { left: "{title}", right: "{date}" }, footer: { right: "{page} / {pages}" } } },
  ],
});

const numbers = (doc, pages) => pages.map((p) => doc.pages.indexOf(p) + 1).join(", ");
const items = (n) => `${n} item${n === 1 ? "" : "s"}`;
const none = (ref) => /^(master:)?none$/i.test(String(ref).trim());
const base = (ctx, ref, path) => (none(ref) ? null : ctx.master(ref, path));
/** Pages, or one master page ("master:Chapter") whose base items are meant. */
const hosts = (ctx, ref) => (/^master:/i.test(String(ref)) ? [ctx.master(ref, "pages")] : ctx.pages(ref));
const hostName = (doc, h) => (doc.pages.includes(h) ? `page ${doc.pages.indexOf(h) + 1}` : `master page “${h.name}”`);
const keptNote = (ctx, n) => n && ctx.warn(`${items(n)} changed on a page stayed there, no longer linked to a master page.`);

function applyTo(ctx, pages, m) {
  let kept = 0;
  for (const p of pages) kept += ops.setMaster(ctx.doc, p, m);
  keptNote(ctx, kept);
  const width = m && (m.spread ? m.w / 2 : m.w);
  const other = m ? pages.filter((p) => Math.abs(p.w - width) > 0.5 || Math.abs(p.h - m.h) > 0.5) : [];
  if (other.length) ctx.warn(`Page ${numbers(ctx.doc, other)} has another size than the master page; its items keep their distance from the top left corner.`);
}

/** The named master items on a page (all without `ref`), as [{ node, state, copy }]. */
function pick(ctx, host, ref) {
  const all = ops.pageMasterItems(ctx.doc, host);
  if (ref === undefined) return all;
  const out = [];
  for (const want of [ref].flat()) {
    const byId = all.filter((x) => x.node.id === want || x.copy?.id === want);
    const hits = byId.length ? byId : all.filter((x) => x.node.name.toLowerCase() === want.toLowerCase());
    if (!hits.length) throw new CapabilityError("not_found", `${hostName(ctx.doc, host)} has no ${host.masterId ? `master item “${want}”` : "master page"}.`.replace(/^./, (c) => c.toUpperCase()), { path: "items", candidates: all.map((x) => ({ ref: x.node.id, name: x.node.name })) });
    out.push(...hits);
  }
  return out;
}
const pickIds = (ctx, host, ref) => (ref === undefined ? null : pick(ctx, host, ref).map((x) => x.node.id));

/** From a menu: the page on screen, and the master items behind the selected layers (none selected: all). */
function onPage(app, args) {
  const linked = args?.items ? [] : (app.selection || []).map((n) => n.fromMaster?.item).filter(Boolean);
  return { pages: "page:current", ...(linked.length && { items: linked }) };
}
const openMaster = (app) => ({ ...(app.doc.masters.includes(app.page) ? { master: app.page.id } : app.doc.masters.length === 1 && { master: app.doc.masters[0].id }) });

/** Example documents for the tests: a master "Chapter" with a header and a page number on pages 2 to 4. */
const setup = (doc) => {
  const m = doc.addMaster("Chapter");
  ops.addRunningText(doc, m, { header: "{title}", pageNumber: true });
  doc.addMaster("Plain");
  for (const p of doc.pages.slice(1, 4)) doc.set(p, { masterId: m.id });
};
const setupChanged = (doc) => {
  setup(doc);
  for (const n of [...doc.masters[0].root.children]) ops.overrideItem(doc, doc.pages[2], n);
};

export default [
  {
    id: "layout.master.list",
    label: N_("List Master Pages"),
    summary: "Lists the master pages with sides, base, pages and items; with `pages`, the state of the master items on those pages.",
    keywords: ["parent pages", "templates"],
    input: { type: "object", properties: { pages: pagesRef(`Show the master items on these pages. ${PAGES}`) }, additionalProperties: false },
    output: { type: "object", properties: { masters: { type: "array", items: { type: "object" } }, pages: { type: "array", items: { type: "object" } } } },
    access: "read",
    surfaces: { tool: "layout_master_list" },
    exampleSetup: setupChanged,
    examples: [{ says: "Which master pages are there", input: {} }, { says: "What was changed on page 3", input: { pages: "page:3" } }],
    run(ctx, a) {
      const { doc } = ctx;
      const masters = doc.masters.map((m) => ({
        id: m.id, name: m.name, sides: m.spread ? "spread" : "single", ...(m.masterId && { basedOn: doc.masters.find((x) => x.id === m.masterId)?.name }),
        pages: numbers(doc, doc.pages.filter((p) => p.masterId === m.id)) || "none", items: m.root.children.map((n) => ({ id: n.id, name: n.name, type: n.type })),
      }));
      const pages = a.pages === undefined ? null : hosts(ctx, a.pages).map((p) => ({ page: doc.pages.indexOf(p) + 1 || p.name, items: ops.pageMasterItems(doc, p).map(({ node, state, copy }) => ({ id: node.id, name: node.name, state, ...(copy && { layer: copy.id }) })) }));
      return { summary: `${masters.length} master page${masters.length === 1 ? "" : "s"}.`, masters, ...(pages && { pages }) };
    },
  },
  {
    id: "layout.master.create",
    label: N_("Add Master Page"),
    summary: "Creates a master page, empty or with header, footer and page number, and applies it to pages.",
    keywords: ["parent page", "template page", "header", "footer", "page number", "running header"],
    input: {
      type: "object",
      properties: {
        name: NAME("Name, e.g. Chapter (default: the next free “Master A”)"),
        preset: { type: "string", description: "Ready-made layout: header-footer, page-number, book, report. Header, footer, pageNumber and sides replace its parts" },
        header: HEADER,
        footer: FOOTER,
        pageNumber: NUMBER,
        sides: SIDES,
        basedOn: master("Master page it builds on: id or master:Name"),
        from: pagesRef("Copy the content of this page, e.g. page:2"),
        applyTo: pagesRef(`Pages that get it. ${PAGES}`),
      },
      additionalProperties: false,
    },
    output: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, items: { type: "array", items: { type: "object" } } } },
    access: "write",
    undo: "step",
    undoLabel: "Add Master",
    surfaces: { ...TOOL, command: { id: "doc.addMaster", when: "doc", label: N_("Add Master Page…"), ask: "createMaster" } },
    examples: [
      { says: "Create a master page with header, footer and page number and apply it to all inner pages", input: { header: "{title}", footer: "{date}", pageNumber: true, applyTo: "page:inner" } },
      { says: "Create a master page called Chapter", input: { name: "Chapter" } },
      { says: "Make a book master with page numbers on the outside for all pages", input: { name: "Book", preset: "book", applyTo: "page:all" } },
      { says: "Turn page 2 into a master page", input: { from: "page:2" } },
    ],
    run(ctx, a) {
      const { doc } = ctx;
      const o = { ...(a.preset && MASTER_PRESETS.get(a.preset).data) };
      for (const k of ["header", "footer", "pageNumber", "sides"]) if (a[k] !== undefined) o[k] = a[k];
      const pages = a.applyTo === undefined ? [] : ctx.pages(a.applyTo, "applyTo");
      const src = a.from === undefined ? null : ctx.page(a.from, "from");
      const on = a.basedOn !== undefined ? base(ctx, a.basedOn, "basedOn") : src?.masterId ? doc.masters.find((x) => x.id === src.masterId) : null;
      const like = src || pages[0] || doc.pages[0];
      const m = doc.addMaster(a.name || ops.masterName(doc), { w: like.w, h: like.h, margins: { ...like.margins }, columns: like.columns, gutter: like.gutter, bleed: like.bleed });
      const copies = src && copyNodes(doc, src.root.children, m.root);
      if (o.sides === "spread") ops.setSpread(doc, m, true);
      if (on) ops.setMaster(doc, m, on);
      if (src && on?.id === src.masterId) keepLinks(doc, src, m, copies); // what the page changed stays changed here
      ops.addRunningText(doc, m, o);
      if (pages.length) applyTo(ctx, pages, m);
      else if (a.applyTo !== undefined) ctx.warn(`“${a.applyTo}” names no page of this document (${doc.pages.length} in all), so the master page is not applied yet.`);
      else ctx.reveal(m); // nothing to see on a page yet: open it for editing
      return {
        summary: `Created the master page “${m.name}”${pages.length ? ` and applied it to page ${numbers(doc, pages)}` : ""}.`,
        id: m.id, name: m.name, items: m.root.children.map((n) => ({ id: n.id, name: n.name })),
      };
    },
  },
  {
    id: "layout.master.duplicate",
    label: N_("Duplicate Master Page"),
    summary: "Copies a master page; the pages keep the original.",
    keywords: ["copy master", "parent page"],
    input: { type: "object", properties: { master: master(), name: NAME("Name of the copy") }, required: ["master"], additionalProperties: false },
    output: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.duplicateMaster", when: "masters", input: openMaster, ask: "pickMaster" } },
    exampleSetup: setup,
    examples: [{ says: "Copy the master Chapter as Appendix", input: { master: "master:Chapter", name: "Appendix" } }],
    run(ctx, a) {
      const { doc } = ctx;
      const src = ctx.master(a.master);
      const m = doc.addMaster(a.name || t("{name} copy", { name: src.name }), { w: src.w, h: src.h, margins: { ...src.margins }, columns: src.columns, gutter: src.gutter, bleed: src.bleed, spread: src.spread });
      doc.set(m, { masterId: src.masterId, guides: src.guides });
      keepLinks(doc, src, m, copyNodes(doc, src.root.children, m.root));
      ctx.reveal(m);
      return { summary: `Copied “${src.name}” to “${m.name}”.`, id: m.id, name: m.name };
    },
  },
  {
    id: "layout.master.update",
    label: N_("Change Master Page"),
    summary: "Renames a master page, changes its base or its sides, or replaces its header, footer and page number.",
    keywords: ["rename master", "based on", "parent page", "spread"],
    input: {
      type: "object",
      properties: { master: master(), name: NAME("New name"), basedOn: master("Master page it builds on: id, master:Name or none"), sides: SIDES, header: HEADER, footer: FOOTER, pageNumber: NUMBER },
      required: ["master"],
      additionalProperties: false,
    },
    output: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.masterOptions", when: "masters", label: N_("Master Page Options…"), input: openMaster, ask: "masterOptions" } },
    exampleSetup: setup,
    examples: [
      { says: "Rename the master Chapter to Main", input: { master: "master:Chapter", name: "Main" } },
      { says: "Base Plain on Chapter", input: { master: "master:Plain", basedOn: "master:Chapter" } },
      { says: "Put page x of y on the right of the master Chapter", input: { master: "master:Chapter", footer: { right: "{page} / {pages}" } } },
      { says: "Give the master Chapter a left and a right side", input: { master: "master:Chapter", sides: "spread" } },
    ],
    run(ctx, a) {
      const { doc } = ctx;
      const m = ctx.master(a.master);
      if (a.name) doc.set(m, { name: a.name });
      if (a.basedOn !== undefined) {
        const on = base(ctx, a.basedOn, "basedOn");
        if (on && ops.wouldLoop(doc, m, on)) throw new CapabilityError("invalid_input", on === m ? "A master page cannot be based on itself." : `“${on.name}” is based on “${m.name}” already, so it cannot be its base.`, { path: "basedOn" });
        keptNote(ctx, ops.setMaster(doc, m, on));
      }
      if (a.sides) ops.setSpread(doc, m, a.sides === "spread");
      if (a.header !== undefined || a.footer !== undefined || a.pageNumber !== undefined) {
        ops.clearRunningText(doc, m, a);
        ops.addRunningText(doc, m, a);
      }
      return { summary: `Changed the master page “${m.name}”.`, id: m.id, name: m.name };
    },
  },
  {
    id: "layout.master.apply",
    label: N_("Apply Master Page"),
    summary: "Gives pages a master page, or none.",
    keywords: ["assign master", "parent page", "use master"],
    input: { type: "object", properties: { master: master("Master page: id, master:Name, or none to take it off"), pages: pagesRef(PAGES) }, required: ["master", "pages"], additionalProperties: false },
    output: { type: "object", properties: { pages: { type: "array", items: { type: "string" } } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.applyMaster", when: "masters", label: N_("Apply Master Page…"), input: openMaster, ask: "applyMaster" } },
    exampleSetup: setup,
    examples: [
      { says: "Use the master Chapter on pages 3 to 5", input: { master: "master:Chapter", pages: "page:3-5" } },
      { says: "Take the master off the second page", input: { master: "none", pages: "page:2" } },
    ],
    run(ctx, a) {
      const m = base(ctx, a.master, "master");
      const pages = ctx.pages(a.pages);
      if (!pages.length) throw new CapabilityError("not_found", `“${a.pages}” names no page. The document has ${ctx.doc.pages.length}.`, { path: "pages" });
      applyTo(ctx, pages, m);
      if (ctx.current && !ctx.doc.pages.includes(ctx.current)) ctx.reveal(pages[0]);
      return { summary: m ? `Applied “${m.name}” to page ${numbers(ctx.doc, pages)}.` : `Page ${numbers(ctx.doc, pages)} has no master page now.`, pages: pages.map((p) => p.id) };
    },
  },
  {
    id: "layout.master.delete",
    label: N_("Delete Master Page"),
    summary: "Deletes a master page. Its pages get another one or none; with keepItems they keep normal copies of its items.",
    keywords: ["remove master", "parent page"],
    input: {
      type: "object",
      properties: { master: master(), replacement: master("Master page its pages get instead: id or master:Name"), keepItems: { type: "boolean", description: "Leave normal copies of the items on the pages" } },
      required: ["master"],
      additionalProperties: false,
    },
    output: { type: "object", properties: { pages: { type: "string" } } },
    access: "destructive",
    undo: "step",
    undoLabel: "Delete Master",
    surfaces: { tool: "layout_master_delete", command: { id: "layout.deleteMaster", when: "masters", label: N_("Delete Master Page…"), input: openMaster, ask: "deleteMaster" } },
    exampleSetup: setup,
    examples: [
      { says: "Delete the master Chapter and use Plain instead", input: { master: "master:Chapter", replacement: "master:Plain" } },
      { says: "Delete the master Chapter but keep what is on the pages", input: { master: "master:Chapter", keepItems: true } },
    ],
    run(ctx, a) {
      const { doc } = ctx;
      const m = ctx.master(a.master);
      const next = a.replacement === undefined ? null : base(ctx, a.replacement, "replacement");
      if (next === m) throw new CapabilityError("invalid_input", "The replacement is the master page that is being deleted.", { path: "replacement" });
      const used = numbers(doc, doc.pages.filter((p) => p.masterId === m.id));
      keptNote(ctx, ops.deleteMaster(doc, m, { replacement: next, keepItems: !!a.keepItems }));
      if (ctx.current === m) ctx.reveal(doc.pages[0]);
      const after = next ? `now uses “${next.name}”` : a.keepItems ? "keeps copies of its items" : "has no master page now";
      return { summary: `Deleted the master page “${m.name}”.${used ? ` Page ${used} ${after}.` : ""}`, pages: used };
    },
  },
  {
    id: "layout.master-item.override",
    label: N_("Edit Master Items on This Page"),
    summary: "Makes master items editable on single pages. Only what is changed there differs; the rest keeps following the master. Returns layer ids that every layer tool can edit.",
    keywords: ["override", "local change", "unlock master item"],
    input: {
      type: "object",
      properties: {
        pages: pagesRef(`${PAGES}, or master:Name for the items of its base`), items: ITEMS,
        text: { type: "string", maxLength: 5000, description: "New text on these pages" }, color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$", description: "New fill color, #rrggbb" },
        x: { type: "number", description: "New x on the page, px" }, y: { type: "number", description: "New y on the page, px" },
      },
      required: ["pages"],
      additionalProperties: false,
    },
    output: { type: "object", properties: { layers: { type: "array", items: { type: "string" } } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.overrideMasterItems", when: "page", input: onPage } },
    exampleSetup: setup,
    examples: [
      { says: "Make the header on page 3 red", input: { pages: "page:3", items: "Header", color: "#cc0000" } },
      { says: "Write Contents in the header of page 2", input: { pages: "page:2", items: "Header", text: "Contents" } },
    ],
    run(ctx, a) {
      const { doc } = ctx;
      const made = [];
      const pages = hosts(ctx, a.pages);
      for (const host of pages) {
        for (const { node } of pick(ctx, host, a.items)) {
          const c = ops.overrideItem(doc, host, node);
          made.push(c);
          if (a.color) doc.set(c, { fill: { type: "solid", color: a.color.toLowerCase(), alpha: 1 } });
          if (a.x !== undefined || a.y !== undefined) doc.set(c, { m: [...c.m.slice(0, 4), a.x ?? c.m[4], a.y ?? c.m[5]] });
          if (a.text === undefined) continue;
          if (c.type !== "text") throw new CapabilityError("invalid_input", `“${c.name}” is not a text.`, { path: "text" });
          doc.setStory(c.storyId, ops.storyFromTokens(doc, a.text));
        }
      }
      if (!made.length) throw new CapabilityError("not_found", "There are no master items on this page. Apply a master page first.", { path: "pages" });
      ctx.reveal(pages[0], made.filter((n) => n._page === pages[0]));
      return { summary: `${items(made.length)} of the master ${made.length === 1 ? "is" : "are"} now editable on ${pages.map((p) => hostName(doc, p)).join(", ")}.`, layers: made.map((n) => n.id) };
    },
  },
  {
    id: "layout.master-item.remove",
    label: N_("Hide Master Items on This Page"),
    summary: "Leaves master items out on single pages; restore brings them back.",
    keywords: ["hide header", "no page number"],
    input: { type: "object", properties: { pages: pagesRef(PAGES), items: ITEMS }, required: ["pages"], additionalProperties: false },
    output: { type: "object", properties: { count: { type: "integer" } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.hideMasterItems", when: "page", input: onPage } },
    exampleSetup: setup,
    examples: [{ says: "No page number on page 2", input: { pages: "page:2", items: "Page number" } }],
    run(ctx, a) {
      let count = 0;
      for (const host of hosts(ctx, a.pages)) for (const { node } of pick(ctx, host, a.items)) ops.removeItem(ctx.doc, host, node), count++;
      if (ctx.app) ctx.reveal(null, []);
      return { summary: `Left out ${items(count)} of the master.`, count };
    },
  },
  {
    id: "layout.master-item.restore",
    label: N_("Restore Master Items"),
    summary: "Gives changed or hidden master items back to the master, so the page shows them as the master does.",
    keywords: ["reset override", "remove local changes", "undo override"],
    input: { type: "object", properties: { pages: pagesRef(PAGES), items: ITEMS }, required: ["pages"], additionalProperties: false },
    output: { type: "object", properties: { count: { type: "integer" } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.restoreMasterItems", when: "page", input: onPage } },
    exampleSetup: setupChanged,
    examples: [{ says: "Reset the header on page 3", input: { pages: "page:3", items: "Header" } }],
    run(ctx, a) {
      let count = 0;
      for (const host of hosts(ctx, a.pages)) count += ops.restoreItems(ctx.doc, host, pickIds(ctx, host, a.items));
      if (count && ctx.app) ctx.reveal(null, []);
      return { summary: count ? `Restored ${items(count)} of the master.` : "Nothing was changed on these pages.", count };
    },
  },
  {
    id: "layout.master-item.detach",
    label: N_("Detach Master Items"),
    summary: "Turns master items on single pages into normal items that no longer follow the master.",
    keywords: ["unlink", "break link", "convert to normal"],
    input: { type: "object", properties: { pages: pagesRef(PAGES), items: ITEMS }, required: ["pages"], additionalProperties: false },
    output: { type: "object", properties: { layers: { type: "array", items: { type: "string" } } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.detachMasterItems", when: "page", input: onPage } },
    exampleSetup: setup,
    examples: [{ says: "Detach the header on page 4 from the master", input: { pages: "page:4", items: "Header" } }],
    run(ctx, a) {
      const out = [];
      for (const host of hosts(ctx, a.pages)) out.push(...ops.detachItems(ctx.doc, host, pickIds(ctx, host, a.items)));
      return { summary: `Detached ${items(out.length)}.`, layers: out.map((n) => n.id) };
    },
  },
];

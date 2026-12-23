// Pages: list, add, duplicate, move, delete.
import { CapabilityError } from "../../errors.js";
import { arrangeIfOverlapping, duplicatePage, pageInfo } from "./page-ops.js";

const N_ = (s) => s; // marks texts for the i18n catalog (translated where they are shown)
const pageRef = (description) => ({ anyOf: [{ type: "string" }, { type: "integer" }], description });
const TOOL = { tool: "layout_page", toolTitle: "Pages", toolSummary: "Adds, copies, moves and deletes pages; each call is one undo step. Pages are named by reference: page:3, page:3-8, page:odd, page:even, page:inner (all but the first and last), page:last, page:current or a page id." };
const numbers = (doc, pages) => pages.map((p) => doc.pages.indexOf(p) + 1).join(", ");

export default [
  {
    id: "layout.page.list",
    label: N_("List Pages"),
    summary: "Lists the pages with number, id, name, size, layer count and master page.",
    keywords: ["pages", "overview"],
    input: { type: "object", properties: { pages: pageRef("Only these pages, e.g. page:1-10") }, additionalProperties: false },
    output: { type: "object", properties: { pages: { type: "array", items: { type: "object" } }, facing: { type: "boolean" } } },
    access: "read",
    surfaces: { tool: "layout_page_list" },
    examples: [{ says: "Which pages are there", input: {} }],
    run(ctx, a) {
      const pages = ctx.pages(a.pages ?? "all");
      return { summary: `${ctx.doc.pages.length} page${ctx.doc.pages.length === 1 ? "" : "s"}.`, facing: !!ctx.doc.settings.facing, pages: pages.map((p) => pageInfo(ctx.doc, p)) };
    },
  },
  {
    id: "layout.page.create",
    label: N_("Add Page"),
    summary: "Adds pages after a page (default: the current or last page) with its size, margins and master page.",
    keywords: ["new page", "insert page", "artboard"],
    input: {
      type: "object",
      properties: {
        after: pageRef("Page the new ones follow, e.g. page:3; page:0 puts them first"),
        count: { type: "integer", minimum: 1, maximum: 200, default: 1, description: "Number of pages" },
        name: { type: "string", maxLength: 200, description: "Page name (with a number behind it when there are several)" },
        width: { type: "number", minimum: 1, description: "Width in px" },
        height: { type: "number", minimum: 1, description: "Height in px" },
      },
      additionalProperties: false,
    },
    output: { type: "object", properties: { id: { type: "string" }, ids: { type: "array", items: { type: "string" } } } },
    access: "write",
    undo: "step",
    surfaces: {
      ...TOOL,
      command: { id: "doc.addPage", when: "doc", icon: "file-earmark-plus", fit: true },
      aliases: [{
        name: "add_page",
        description: "Adds a page after the active page (multi-page documents, layouts, slide decks).",
        input: { type: "object", properties: { width: { type: "number", description: "Width px" }, height: { type: "number", description: "Height px" }, name: { type: "string", description: "Page name" } }, required: [], additionalProperties: false },
        toInput: (a) => ({ ...(a.width && { width: a.width }), ...(a.height && { height: a.height }), ...(a.name && { name: a.name }) }),
        result: (r, app) => ({ id: r.id, name: app.doc.page(r.id).name }),
      }],
    },
    examples: [
      { says: "Add a page", input: {} },
      { says: "Add three pages at the start", input: { after: "page:0", count: 3 } },
    ],
    run(ctx, a) {
      const { doc } = ctx;
      const shown = doc.pages.indexOf(ctx.current);
      let at = a.after == null ? (shown < 0 ? doc.pages.length : shown + 1) : /^(page:)?0$/.test(String(a.after)) ? 0 : doc.pages.indexOf(ctx.page(a.after, "after")) + 1;
      const made = [];
      for (let i = 0; i < a.count; i++) made.push(doc.addPage({ ...(a.width && { w: a.width }), ...(a.height && { h: a.height }), ...(a.name && { name: a.count > 1 ? `${a.name} ${i + 1}` : a.name }) }, at++));
      arrangeIfOverlapping(doc);
      ctx.reveal(made[0]);
      return { summary: `Added page ${numbers(doc, made)}.`, id: made[0].id, ids: made.map((p) => p.id) };
    },
  },
  {
    id: "layout.page.duplicate",
    label: N_("Duplicate Page"),
    summary: "Copies a page with everything on it; the copy follows the original and has its own texts.",
    keywords: ["copy page", "clone"],
    input: { type: "object", properties: { page: { ...pageRef("Page to copy, e.g. page:2") } }, required: ["page"], additionalProperties: false },
    output: { type: "object", properties: { id: { type: "string" } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "doc.duplicatePage", when: "page", fit: true, input: () => ({ page: "page:current" }) } },
    examples: [{ says: "Copy page 1", input: { page: "page:1" } }],
    run(ctx, a) {
      const copy = duplicatePage(ctx.doc, ctx.page(a.page));
      ctx.reveal(copy);
      return { summary: `Copied to page ${numbers(ctx.doc, [copy])}.`, id: copy.id };
    },
  },
  {
    id: "layout.page.move",
    label: N_("Move Page"),
    summary: "Moves a page to another position; the pages in between shift.",
    keywords: ["reorder", "sort pages"],
    input: { type: "object", properties: { page: pageRef("Page to move, e.g. page:5"), to: { type: "integer", minimum: 1, description: "New position, 1 = first" } }, required: ["page", "to"], additionalProperties: false },
    output: { type: "object", properties: { pages: { type: "array", items: { type: "string" }, description: "All page ids in their new order" } } },
    access: "write",
    undo: "step",
    surfaces: {
      ...TOOL,
      aliases: [{
        name: "reorder_pages",
        description: "Moves a page to a new 1-based position (one undo step).",
        input: { type: "object", properties: { page: { type: "string", description: "Page id or 1-based number" }, to: { type: "number", description: "New 1-based position" } }, required: ["page", "to"], additionalProperties: false },
        toInput: (a) => ({ page: a.page, to: Math.max(1, Math.round(a.to)) }),
        result: (r) => ({ ok: true, pages: r.pages }),
      }],
    },
    examples: [{ says: "Put the last page first", input: { page: "page:last", to: 1 } }],
    run(ctx, a) {
      const { doc } = ctx;
      const page = ctx.page(a.page);
      const to = Math.min(doc.pages.length, a.to);
      if (doc.pages.indexOf(page) !== to - 1) {
        doc.movePage(page, to - 1);
        doc.relayoutPages(doc.settings.facing);
      }
      return { summary: `“${page.name}” is page ${to} now.`, pages: doc.pages.map((p) => p.id) };
    },
  },
  {
    id: "layout.page.delete",
    label: N_("Delete Page"),
    summary: "Deletes pages with everything on them. A document keeps at least one page.",
    keywords: ["remove page"],
    input: { type: "object", properties: { pages: pageRef("Pages to delete, e.g. page:4 or page:4-6") }, required: ["pages"], additionalProperties: false },
    output: { type: "object", properties: { deleted: { type: "integer" } } },
    access: "write", // one undo step brings the pages back
    undo: "step",
    surfaces: {
      ...TOOL,
      command: {
        id: "doc.deletePage",
        when: "pages",
        input: () => ({ pages: "page:current" }),
        confirm: (app) => ({ title: N_("Delete page"), message: N_("Delete “{name}” and everything on it?"), params: { name: app.page.name }, ok: N_("Delete") }),
      },
    },
    examples: [{ says: "Delete the last page", input: { pages: "page:last" } }],
    run(ctx, a) {
      const { doc } = ctx;
      const gone = ctx.pages(a.pages);
      if (gone.length >= doc.pages.length) throw new CapabilityError("limit", "A document needs at least one page.", { path: "pages" });
      const nums = numbers(doc, gone);
      const first = doc.pages.indexOf(gone[0]);
      const shown = gone.includes(ctx.current);
      for (const p of gone) doc.removePage(p);
      if (shown) ctx.reveal(doc.pages[Math.max(0, first - 1)]);
      return { summary: `Deleted page ${nums}.`, deleted: gone.length };
    },
  },
  {
    id: "layout.facing.update",
    label: N_("Facing Pages"),
    summary: "Switches facing pages on or off: page 1 alone on the right, then left and right pages side by side.",
    keywords: ["double page", "spreads", "book"],
    input: { type: "object", properties: { facing: { type: "boolean", description: "true: left and right pages side by side" } }, required: ["facing"], additionalProperties: false },
    output: { type: "object", properties: { facing: { type: "boolean" } } },
    access: "write",
    undo: "step",
    surfaces: { ...TOOL, command: { id: "layout.facingPages", when: "doc", input: (app) => ({ facing: !app.doc.settings.facing }) } },
    examples: [{ says: "Show facing pages like in a book", input: { facing: true } }],
    run(ctx, a) {
      ctx.doc.setFacing(a.facing);
      return { summary: a.facing ? "Pages face each other now." : "Pages lie side by side now.", facing: a.facing };
    },
  },
];

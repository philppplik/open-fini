// Dialogs of the Office Studio: new document (page presets and templates), page setup, header & footer, link, table
// picker and borders, paragraph, styles, image properties, document properties, word count and export.
import { t, N_, locale, formatNumber, t as tr } from "../../i18n/index.js";
import { h, downloadName } from "../../core/util.js";
import * as M from "../../engine/office/model.js";
import * as D from "../../engine/office/design.js";
import { openDialog, promptDialog } from "../dialogs.js";
import { openOfficeModel } from "./open.js";

const field = (label, input) => h("label.of-ofield", h("span", label), input);
const num = (value, { min = 0, max = 2000, step = 0.1 } = {}) => h("input.of-oinput", { type: "number", value: String(Math.round(value * 100) / 100), min, max, step });
const text = (value = "", attrs = {}) => h("input.of-oinput", { type: "text", value, ...attrs });
const sel = (options, value) => {
  const s = h("select.of-oinput", options.map(([v, label]) => h("option", { value: v }, t(label))));
  s.value = value;
  return s;
};
const check = (label, on) => {
  const c = h("input", { type: "checkbox" });
  c.checked = !!on;
  return { el: h("label.of-ocheck", c, label), get: () => c.checked };
};
const UNITS = { mm: 72 / 25.4, cm: 72 / 2.54, in: 72, pt: 1 };

// ------------------------------------------------------------------------------------------------ new document

const TEMPLATES = [
  { id: "blank", label: N_("Blank document"), hint: N_("An empty page") },
  { id: "letter", label: N_("Letter"), hint: N_("Sender, recipient, date, subject and signature") },
  { id: "report", label: N_("Report"), hint: N_("Title, summary, headings and a table") },
  { id: "invoice", label: N_("Invoice"), hint: N_("Sender, customer, items table and totals") },
  { id: "memo", label: N_("Memo"), hint: N_("To, from, date, subject and body") },
  { id: "meeting", label: N_("Meeting notes"), hint: N_("Attendees, agenda, decisions and action items") },
  { id: "resume", label: N_("Resume"), hint: N_("Name, contact line and sections") },
  { id: "newsletter", label: N_("Newsletter"), hint: N_("Masthead, two columns, a text box and a styled table") },
  { id: "proposal", label: N_("Project proposal"), hint: N_("Cover, table of contents, sections and a budget table") },
  { id: "paper", label: N_("Academic paper"), hint: N_("Abstract, table of contents, numbered sections, results table, references") },
  { id: "flyer", label: N_("Event flyer"), hint: N_("Big title, details box and three columns") },
];

export function templateModel(id, size, orientation) {
  const d = M.createDocument({ size, orientation });
  const P = (t, s = "Normal", extra) => M.para(t, s, extra);
  if (id === "letter") {
    d.blocks = [P("Your Name"), P("Street and number"), P("City, ZIP"), P(""), P("Recipient Name"), P("Company"), P("Street and number"), P("City, ZIP"), P(""), P(new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }), "Normal", { props: { align: "right" } }), P(""), P([{ text: tr("Subject: "), b: true }, { text: tr("Your subject"), b: true }]), P(""), P("Dear Ms. / Mr. …,"), P("Write your letter here."), P(""), P("Sincerely,"), P(""), P("Your Name")];
  } else if (id === "report") {
    const t = M.createTable(3, 3, d.page.width - d.page.margins.left - d.page.margins.right, { header: true });
    ["Item", "Value", "Notes"].forEach((v, i) => (t.rows[0].cells[i].blocks = [P([{ text: v, b: true }])]));
    d.blocks = [P("Report Title", "Title"), P("Subtitle or date", "Subtitle"), M.heading(1, "Summary"), P("State the main finding in one or two sentences."), M.heading(1, "Background"), P("Context and goals."), M.heading(2, "Details"), P("Supporting points:"), P("First point", "List", { list: { kind: "bullet", level: 0, id: "l1" } }), P("Second point", "List", { list: { kind: "bullet", level: 0, id: "l1" } }), t, M.heading(1, "Next steps"), P("What happens next.")];
    d.footer = [P([{ text: tr("Page ") }, { type: "field", field: "page" }, { text: " of " }, { type: "field", field: "pages" }], "Normal", { props: { align: "center" } })];
  } else if (id === "invoice") {
    const w = d.page.width - d.page.margins.left - d.page.margins.right;
    const t = M.createTable(5, 4, w, { header: true });
    const cell = (r, c, v, b) => (t.rows[r].cells[c].blocks = [P(b ? [{ text: v, b: true }] : v, "Normal", c ? { props: { align: "right" } } : undefined)]);
    ["Description", "Quantity", "Unit price", "Amount"].forEach((v, i) => cell(0, i, v, true));
    [["Service or product", "1", "0.00", "0.00"], ["", "", "", ""], ["", "", "", ""]].forEach((row, r) => row.forEach((v, c) => cell(r + 1, c, v)));
    ["Total", "", "", "0.00"].forEach((v, i) => cell(4, i, v, true));
    d.blocks = [P("Invoice", "Title"), P("Your Company · Street · City · email@example.com"), P(""), P([{ text: tr("Bill to: "), b: true }, { text: tr("Customer name, address") }]), P([{ text: tr("Invoice no.: "), b: true }, { text: "2026-001" }]), P([{ text: tr("Date: "), b: true }, { text: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) }]), P(""), t, P(""), P("Payment due within 14 days. Bank details: …"), P("Thank you for your business.")];
  } else if (id === "memo") {
    const L = (k, v) => P([{ text: `${k}: `, b: true }, { text: v }]);
    d.blocks = [P("Memo", "Title"), L("To", "Recipients"), L("From", "Your Name"), L("Date", new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })), L("Subject", "Topic"), P(""), M.heading(1, "Summary"), P("The key message in two sentences."), M.heading(1, "Details"), P("Background, options and the recommendation.")];
  } else if (id === "meeting") {
    const B = (t, id) => P(t, "List", { list: { kind: "bullet", level: 0, id } });
    d.blocks = [P("Meeting Notes", "Title"), P(new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }), "Subtitle"), M.heading(1, "Attendees"), B("Name", "a1"), M.heading(1, "Agenda"), P("First topic", "List", { list: { kind: "number", level: 0, id: "g1" } }), P("Second topic", "List", { list: { kind: "number", level: 0, id: "g1" } }), M.heading(1, "Decisions"), B("Decision", "d1"), M.heading(1, "Action items"), B("Owner: task, due date", "t1")];
  } else if (id === "resume") {
    d.blocks = [P("Your Name", "Title"), P("City · email@example.com · +1 555 0100 · linkedin.com/in/you", "Subtitle"), M.heading(1, "Experience"), P([{ text: tr("Job Title, Company"), b: true }, { text: tr(" — 2021 to today") }]), P("Achievement with a measurable result", "List", { list: { kind: "bullet", level: 0, id: "e1" } }), P("Another achievement", "List", { list: { kind: "bullet", level: 0, id: "e1" } }), M.heading(1, "Education"), P([{ text: tr("Degree, School"), b: true }, { text: " — 2017 to 2021" }]), M.heading(1, "Skills"), P("Skill one · Skill two · Skill three")];
  }
  if (["newsletter", "proposal", "paper", "flyer"].includes(id)) return designedTemplate(id, d);
  return polishTemplate(id, M.normalizeDoc(d));
}

/** The starter templates get a theme and gallery table styles (blank stays plain). */
function polishTemplate(id, doc) {
  const look = { letter: ["classic"], report: ["office", "accent", { total: false }], invoice: ["office", "blue", { total: true, banded: true }], memo: ["minimal"], meeting: ["modern"], resume: ["minimal"] }[id];
  if (!look) return doc;
  doc = D.applyTheme(doc, look[0]);
  if (look[1]) doc = { ...doc, blocks: doc.blocks.map((b) => (b.type === "table" ? D.applyTableStyle(b, look[1], { header: true, banded: true, ...look[2] }, doc.theme) : b)) };
  if (id === "report") {
    const at = doc.blocks.findIndex((b) => b.type === "paragraph" && b.style !== "Title" && b.style !== "Subtitle");
    doc = { ...doc, blocks: [...doc.blocks.slice(0, at), D.tocBlock({ levels: 2 }), ...doc.blocks.slice(at)] };
  }
  return doc;
}

/** Designed templates: themes, sections with columns, a text box, a table of contents and gallery table styles. */
function designedTemplate(id, d) {
  const P = (t, s = "Normal", extra) => M.para(t, s, extra);
  const w = d.page.width - d.page.margins.left - d.page.margins.right;
  const date = new Date().toLocaleDateString("en-US", { year: "numeric", month: "long" });
  const pageFooter = [P([{ text: tr("Page ") }, { type: "field", field: "page" }, { text: " of " }, { type: "field", field: "pages" }], "Normal", { props: { align: "center" } })];
  if (id === "newsletter") {
    const t = M.createTable(4, 3, (w - 36) / 2, { header: true });
    [["Date", "Event", "Where"], ["Mon", "Kickoff", "Hall A"], ["Wed", "Workshop", "Room 2"], ["Fri", "Social", "Garden"]].forEach((row, r) => row.forEach((v, c) => (t.rows[r].cells[c].blocks = [P(v)])));
    const box = D.textBox({ text: tr("In this issue\n• Feature story\n• News in brief\n• Upcoming events"), width: 120, wrap: "right", fill: "#e6f4f1", border: "#0d9488" });
    d.blocks = [
      P("Community Newsletter", "Title", { props: { align: "center" } }),
      P(`Issue 1 · ${date}`, "Subtitle", { props: { align: "center" } }),
      { type: "rule" },
      D.sectionBreak({ columns: 2, start: "continuous" }),
      M.heading(1, "Feature story"),
      P([box, { text: tr("Open with the most important story of the issue. Two or three sentences that make readers want to continue: who, what, when and why it matters to them.") }]),
      P("Add a second paragraph with details, a quote from someone involved and where readers can learn more."),
      M.heading(2, "News in brief"),
      P("Short item one: one or two sentences.", "List", { list: { kind: "bullet", level: 0, id: "nb" } }),
      P("Short item two: one or two sentences.", "List", { list: { kind: "bullet", level: 0, id: "nb" } }),
      M.heading(2, "Upcoming events"),
      t,
      P("Questions or ideas for the next issue? Reply to this newsletter."),
      D.sectionBreak({ columns: 1, start: "continuous" }),
      P("Your organization · Street · City · newsletter@example.com", "Normal", { props: { align: "center" } }),
    ];
    let doc = D.applyTheme(M.normalizeDoc(d), "modern");
    const ti = doc.blocks.findIndex((b) => b.type === "table");
    doc = M.replaceTop(doc, ti, D.applyTableStyle(doc.blocks[ti], "accent", { header: true, banded: true }, doc.theme));
    return doc;
  }
  if (id === "paper") {
    const fn = "ref1";
    d.blocks = [
      P("Title of the Paper", "Title", { props: { align: "center" } }),
      P("Author Name · Institution · author@example.edu", "Subtitle", { props: { align: "center" } }),
      P([{ text: tr("Abstract. "), b: true }, { text: tr("One paragraph of 150 to 250 words: the question, the method, the main result and why it matters.") }], "Normal", { props: { indentLeft: 36, indentRight: 36, align: "justify" } }),
      P([{ text: tr("Keywords: "), b: true }, { text: "first, second, third" }], "Normal", { props: { indentLeft: 36, indentRight: 36 } }),
      D.tocBlock({ levels: 2 }),
      M.heading(1, "1. Introduction"),
      P([{ text: tr("Context, the gap in existing work and the contribution of this paper.") }, { type: "footnote", id: fn }], "Normal", { props: { align: "justify" } }),
      M.heading(1, "2. Method"),
      P("Data, participants or materials and the procedure.", "Normal", { props: { align: "justify" } }),
      M.heading(1, "3. Results"),
      D.tableFromRows([["Condition", "n", "Mean", "SD"], ["A", "24", "3.42", "0.81"], ["B", "25", "2.97", "0.77"]], w, { header: true }),
      P("Table 1. Describe what the table shows.", "Normal", { props: { align: "center" } }),
      M.heading(1, "4. Discussion"),
      P("What the results mean, limitations and future work.", "Normal", { props: { align: "justify" } }),
      M.heading(1, "References"),
      P("Author, A. (2026). Title of the work. Publisher.", "Normal", { props: { indentLeft: 18, indentFirst: -18 } }),
    ];
    d.footnotes = { [fn]: [P("A footnote with an additional remark.")] };
    d.footer = pageFooter;
    let doc = D.applyStyleSet(D.applyTheme(M.normalizeDoc(d), "classic"), "formal");
    const ti = doc.blocks.findIndex((b) => b.type === "table");
    doc = M.replaceTop(doc, ti, D.applyTableStyle(doc.blocks[ti], "minimal", { header: true, banded: false }, doc.theme));
    return doc;
  }
  if (id === "flyer") {
    const box = D.textBox({ text: tr("Saturday, June 6\n10 am to 4 pm\nCity Park, Main Gate"), width: 170, wrap: "right", fill: "#fff1e6", border: "#ea580c" });
    d.blocks = [
      P([{ text: tr("SUMMER FAIR"), size: 54, b: true }], "Title", { props: { align: "center", spaceAfter: 0 } }),
      P("Music · Food · Games for all ages", "Subtitle", { props: { align: "center" } }),
      { type: "rule" },
      P([box, { text: tr("Join us for a day of live music, local food stands and activities for the whole family. Entry is free; bring friends and neighbors."), size: 14 }]),
      D.sectionBreak({ columns: 3, start: "continuous" }),
      M.heading(2, "Music"),
      P("Three local bands from noon."),
      M.heading(2, "Food"),
      P("Twelve stands, vegetarian options."),
      M.heading(2, "Games"),
      P("Treasure hunt at 2 pm."),
      D.sectionBreak({ columns: 1, start: "continuous" }),
      P([{ text: tr("More information: example.org/fair"), b: true }], "Normal", { props: { align: "center", spaceBefore: 18 } }),
    ];
    return D.applyStyleSet(D.applyTheme(M.normalizeDoc(d), "bold"), "airy");
  }
  const t = M.createTable(5, 3, w, { header: true });
  [["Item", "Description", "Cost"], ["Discovery", "Interviews and analysis", "0.00"], ["Delivery", "Design and build", "0.00"], ["Support", "Three months", "0.00"], ["Total", "", "0.00"]].forEach((row, r) => row.forEach((v, c) => (t.rows[r].cells[c].blocks = [P(v, "Normal", c === 2 ? { props: { align: "right" } } : undefined)])));
  d.blocks = [
    P("Project Proposal", "Title"),
    P(`Prepared for Client Name · ${date}`, "Subtitle"),
    D.tocBlock({ levels: 2 }),
    { type: "pageBreak" },
    M.heading(1, "Summary"),
    P("The problem, the proposed solution and the expected result in three sentences."),
    M.heading(1, "Goals"),
    P("Measurable goal one", "List", { list: { kind: "number", level: 0, id: "g" } }),
    P("Measurable goal two", "List", { list: { kind: "number", level: 0, id: "g" } }),
    M.heading(1, "Approach"),
    M.heading(2, "Phase 1: Discovery"),
    P("What happens, who is involved and what it delivers."),
    M.heading(2, "Phase 2: Delivery"),
    P("What happens, who is involved and what it delivers."),
    M.heading(1, "Timeline"),
    P("Start date, milestones and the end date."),
    M.heading(1, "Budget"),
    t,
    M.heading(1, "Next steps"),
    P("How to approve the proposal and who to contact."),
  ];
  d.footer = pageFooter;
  let doc = D.applyStyleSet(D.applyTheme(M.normalizeDoc(d), "ocean"), "airy");
  const ti = doc.blocks.findIndex((b) => b.type === "table");
  doc = M.replaceTop(doc, ti, D.applyTableStyle(doc.blocks[ti], "accent", { header: true, banded: true, total: true }, doc.theme));
  return doc;
}

export function newOfficeDocumentDialog(app) {
  const untitled = t("Untitled document");
  const st = { size: "A4", orientation: "portrait", template: "blank", name: untitled };
  const sizes = h("div.of-onew__sizes", { role: "radiogroup", "aria-label": t("Page size") });
  const renderSizes = () =>
    sizes.replaceChildren(
      ...["A4", "Letter", "Legal", "A5"].map((k) => {
        const p = M.PAGE_SIZES[k];
        const b = h("button.of-preset", { type: "button", role: "radio", "aria-checked": String(st.size === k), class: st.size === k ? "active" : "" }, h("strong", p.label), h("span", `${Math.round((p.width / 72) * 25.4)} × ${Math.round((p.height / 72) * 25.4)} mm`));
        b.addEventListener("click", () => {
          st.size = k;
          renderSizes();
        });
        return b;
      }),
    );
  renderSizes();
  const templates = h("div.of-onew__templates", { role: "radiogroup", "aria-label": t("Template") });
  const renderTemplates = () =>
    templates.replaceChildren(
      ...TEMPLATES.map((tpl) => {
        const b = h("button.of-preset", { type: "button", role: "radio", "aria-checked": String(st.template === tpl.id), class: st.template === tpl.id ? "active" : "" }, h("strong", t(tpl.label)), h("span", t(tpl.hint)));
        b.addEventListener("click", () => {
          st.template = tpl.id;
          if (st.name === untitled || TEMPLATES.some((x) => t(x.label) === st.name)) name.value = st.name = tpl.id === "blank" ? untitled : t(tpl.label);
          renderTemplates();
        });
        return b;
      }),
    );
  renderTemplates();
  const orient = sel([["portrait", t("Portrait")], ["landscape", t("Landscape")]], "portrait");
  orient.addEventListener("change", () => (st.orientation = orient.value));
  const name = text(st.name, { "aria-label": t("Name") });
  name.addEventListener("input", () => (st.name = name.value));
  const other = h("button.of-linkbtn", { type: "button" }, t("Other document types (design, photo, layout, website)…"));
  const body = h("div.of-onew", field(t("Name"), name), h("h3.of-onew__h", t("Template")), templates, h("h3.of-onew__h", t("Page size")), sizes, field(t("Orientation"), orient), other);
  const { close } = openDialog({
    title: t("New Document"),
    body,
    width: 640,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      {
        label: t("Create"),
        variant: "primary",
        onClick: async (c) => {
          c();
          let model = templateModel(st.template, st.size, st.orientation);
          if (st.template !== "blank") model = await (await import("../../office/template-language.js")).localizeTemplate(model, locale());
          model.meta.title = st.name || "";
          openOfficeModel(app, model, { name: st.name || untitled });
        },
      },
    ],
  });
  other.addEventListener("click", () => {
    close();
    import("../dialogs.js").then((m) => m.newDocumentDialog(app, { studio: "vector" }));
  });
}

// ------------------------------------------------------------------------------------------------ page setup

export function pageSetupDialog(app, ws) {
  const m = ws.prj.model;
  const pg = m.page;
  let unit = "mm";
  const conv = (v) => v / UNITS[unit];
  const size = sel([...Object.entries(M.PAGE_SIZES).map(([k, p]) => [k, p.label]), ["custom", t("Custom")]], pg.size);
  const orient = sel([["portrait", t("Portrait")], ["landscape", t("Landscape")]], pg.orientation);
  const unitSel = sel([["mm", t("Millimeters")], ["cm", t("Centimeters")], ["in", t("Inches")], ["pt", t("Points")]], unit);
  const w = num(conv(pg.width));
  const hgt = num(conv(pg.height));
  const mg = Object.fromEntries(["top", "bottom", "left", "right", "header", "footer"].map((k) => [k, num(conv(pg.margins[k]))]));
  const cols = sel([["1", t("One column")], ["2", t("Two columns")], ["3", t("Three columns")]], String(pg.columns || 1));
  const read = () => ({ w: Number(w.value) * UNITS[unit], h: Number(hgt.value) * UNITS[unit], m: Object.fromEntries(Object.entries(mg).map(([k, i]) => [k, Number(i.value) * UNITS[unit]])) });
  unitSel.addEventListener("change", () => {
    const cur = read();
    unit = unitSel.value;
    w.value = String(Math.round(conv(cur.w) * 100) / 100);
    hgt.value = String(Math.round(conv(cur.h) * 100) / 100);
    for (const [k, i] of Object.entries(mg)) i.value = String(Math.round(conv(cur.m[k]) * 100) / 100);
  });
  const applySize = () => {
    const p = M.PAGE_SIZES[size.value];
    if (!p) return;
    const land = orient.value === "landscape";
    w.value = String(Math.round(conv(land ? p.height : p.width) * 100) / 100);
    hgt.value = String(Math.round(conv(land ? p.width : p.height) * 100) / 100);
  };
  size.addEventListener("change", applySize);
  orient.addEventListener("change", () => {
    if (size.value === "custom") [w.value, hgt.value] = [hgt.value, w.value];
    else applySize();
  });
  const note = h("p.of-hint", t("Columns are stored in DOCX/ODT files and used by Word and LibreOffice; the editor and the PDF export show one column."));
  const body = h("div.of-oform",
    h("div.of-orow", field(t("Paper size"), size), field(t("Orientation"), orient), field(t("Units"), unitSel)),
    h("div.of-orow", field(t("Width"), w), field(t("Height"), hgt)),
    h("h3.of-onew__h", t("Margins")),
    h("div.of-orow", field(t("Top"), mg.top), field(t("Bottom"), mg.bottom), field(t("Left"), mg.left), field(t("Right"), mg.right)),
    h("div.of-orow", field(t("Header distance"), mg.header), field(t("Footer distance"), mg.footer), field(t("Columns"), cols)),
    note);
  openDialog({
    title: t("Page Setup"),
    body,
    width: 600,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      {
        label: t("Apply"),
        variant: "primary",
        onClick: (c) => {
          const v = read();
          if (!(v.w >= 72 && v.h >= 72)) return app.toast(t("The page must be at least 1 inch (25.4 mm) wide and high."), "warning");
          if (v.m.left + v.m.right > v.w - 36 || v.m.top + v.m.bottom > v.h - 36) return app.toast(t("The margins leave no room for text."), "warning");
          const page = { ...pg, size: size.value, orientation: v.w > v.h ? "landscape" : "portrait", width: v.w, height: v.h, margins: v.m, columns: Number(cols.value) };
          ws.editor.commit({ ...ws.prj.model, page }, { label: t("Page Setup") });
          c();
        },
      },
    ],
  });
}

// ------------------------------------------------------------------------------------------------ header and footer

const toFieldText = (paras) => paras.map((p) => p.runs.map((r) => (M.isText(r) ? r.text : r.type === "field" ? `{${r.field.toUpperCase()}}` : r.type === "break" ? "\n" : "")).join("")).join("\n");
const fromFieldText = (s, align) =>
  String(s)
    .split("\n")
    .filter((l, i, a) => l.trim() || a.length === 1)
    .map((line) => {
      const runs = [];
      for (const part of line.split(/(\{PAGE\}|\{PAGES\}|\{DATE\})/i)) {
        if (!part) continue;
        const f = /^\{(PAGE|PAGES|DATE)\}$/i.exec(part);
        runs.push(f ? { type: "field", field: f[1].toLowerCase() } : { text: part });
      }
      return M.para(runs, "Normal", align && align !== "left" ? { props: { align } } : {});
    })
    .filter((p) => p.runs.length);

/** Header and footer of all pages; own ones for the first page and for even pages appear once switched on. */
export function headerFooterDialog(app, ws, { page = 0 } = {}) {
  const m = ws.prj.model;
  const alignOf = (paras) => paras[0]?.props?.align || "left";
  // one pair of fields per kind of page; a text nobody touched keeps its formatting and pictures
  const pair = (v) => Object.fromEntries(["header", "footer"].map((k) => {
    const list = m[k + v] || (v === "Even" ? m[k] : []);
    const text = h("textarea.of-oinput", { rows: 2, "aria-label": k === "header" ? t("Header text") : t("Footer text") }, toFieldText(list));
    const align = sel([["left", t("Left")], ["center", t("Center")], ["right", t("Right")]], alignOf(list));
    const before = [text.value, align.value];
    return [k, { text, align, get: () => (text.value === before[0] && align.value === before[1] ? list : fromFieldText(text.value, align.value)) }];
  }));
  const parts = { "": pair(""), First: pair("First"), Even: pair("Even") };
  const first = check(t("Different first page"), !!m.headerFirst);
  const even = check(t("Different odd and even pages"), !!m.headerEven);
  const tabs = h("div.of-ohf__tabs", { role: "tablist", "aria-label": t("Pages") });
  const fields = h("div.of-oform", { role: "tabpanel" });
  let cur = page === 1 && m.headerFirst ? "First" : page && page % 2 === 0 && m.headerEven ? "Even" : "";
  const render = () => {
    const names = [["First", t("First page"), first.get()], ["", even.get() ? t("Odd pages") : first.get() ? t("Other pages") : t("All pages"), true], ["Even", t("Even pages"), even.get()]].filter((x) => x[2]);
    if (!names.some((x) => x[0] === cur)) cur = "";
    tabs.hidden = names.length < 2;
    tabs.replaceChildren(...names.map(([v, label]) => {
      const b = h("button.of-ohf__tab", { type: "button", role: "tab", "aria-selected": String(v === cur), tabindex: v === cur ? "0" : "-1" }, label);
      b.addEventListener("click", () => ((cur = v), render(), tabs.querySelector('[aria-selected="true"]').focus()));
      return b;
    }));
    const p = parts[cur];
    fields.replaceChildren(field(t("Header"), p.header.text), field(t("Header alignment"), p.header.align), field(t("Footer"), p.footer.text), field(t("Footer alignment"), p.footer.align));
  };
  tabs.addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const list = [...tabs.children];
    list[(list.findIndex((b) => b.getAttribute("aria-selected") === "true") + d + list.length) % list.length].click();
  });
  // switching one on shows its fields at once
  first.el.addEventListener("change", () => ((cur = first.get() ? "First" : ""), render()));
  even.el.addEventListener("change", () => ((cur = even.get() ? "Even" : ""), render()));
  render();
  openDialog({
    title: t("Header & Footer"),
    body: h("div.of-oform", h("div.of-orow", first.el, even.el), tabs, fields,
      h("p.of-hint", t("Use {PAGE} for the page number, {PAGES} for the number of pages and {DATE} for the date, for example: Page {PAGE} of {PAGES}."))),
    width: 560,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      {
        label: t("Apply"),
        variant: "primary",
        onClick: (c) => {
          const next = { ...ws.prj.model };
          for (const [v, on] of [["", true], ["First", first.get()], ["Even", even.get()]])
            for (const k of ["header", "footer"]) {
              if (on) next[k + v] = parts[v][k].get();
              else delete next[k + v];
            }
          ws.editor.commit(next, { label: t("Header & Footer") });
          c();
        },
      },
    ],
  });
}

export { fromFieldText };

// ------------------------------------------------------------------------------------------------ links

export async function linkDialog(app, ws) {
  const cur = ws.editor.linkAt();
  const v = await promptDialog({ title: cur ? t("Edit link") : t("Insert link"), label: t("Web address (https://…, mailto:… or #heading). Leave empty to remove the link."), value: cur || "https://", ok: t("Apply") });
  if (v === null) return;
  const href = v.trim() && v.trim() !== "https://" ? M.safeHref(/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(v.trim()) ? `https://${v.trim()}` : v.trim()) : null;
  if (v.trim() && v.trim() !== "https://" && !href) return app.toast(t("Only web (https), email (mailto) and phone (tel) links are allowed."), "warning");
  ws.editor.setLink(href);
  ws.editor.focus();
}

// ------------------------------------------------------------------------------------------------ table picker

export function tablePicker(app, anchor, onPick) {
  document.querySelector(".of-otable-pop")?.remove();
  const N = 10;
  let hr = 0;
  let hc = 0;
  const label = h("div.of-otable-pop__label", t("Insert table"));
  const grid = h("div.of-otable-pop__grid", { role: "grid", "aria-label": t("Table size") });
  const cells = [];
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const b = h("button.of-otable-pop__cell", { type: "button", role: "gridcell", tabindex: r === 0 && c === 0 ? "0" : "-1", "aria-label": t("{rows} by {cols} table", { rows: r + 1, cols: c + 1 }) });
      b.addEventListener("mouseenter", () => mark(r, c));
      b.addEventListener("focus", () => mark(r, c));
      b.addEventListener("click", () => pick(r, c));
      cells.push(b);
      grid.append(b);
    }
  const custom = h("button.of-linkbtn", { type: "button" }, t("Custom size…"));
  const pop = h("div.of-otable-pop", { role: "dialog", "aria-label": t("Insert table") }, label, grid, custom);
  function mark(r, c) {
    hr = r;
    hc = c;
    cells.forEach((b, i) => b.classList.toggle("on", Math.floor(i / N) <= r && i % N <= c));
    label.textContent = t("{rows} × {cols} table", { rows: r + 1, cols: c + 1 });
  }
  function done() {
    pop.remove();
    document.removeEventListener("mousedown", outside, true);
  }
  function pick(r, c) {
    done();
    onPick(r + 1, c + 1);
  }
  const outside = (e) => !pop.contains(e.target) && done();
  grid.addEventListener("keydown", (e) => {
    const moves = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] };
    if (moves[e.key]) {
      e.preventDefault();
      const r = Math.max(0, Math.min(N - 1, hr + moves[e.key][0]));
      const c = Math.max(0, Math.min(N - 1, hc + moves[e.key][1]));
      cells[r * N + c].focus();
    } else if (e.key === "Escape") done();
  });
  custom.addEventListener("click", async () => {
    done();
    const v = await promptDialog({ title: t("Insert table"), label: t("Rows × columns (for example 4 x 3)"), value: "4 x 3", ok: t("Insert") });
    const m = v && /(\d+)\s*[x×*,]\s*(\d+)/i.exec(v);
    if (m) onPick(Math.min(200, Math.max(1, +m[1])), Math.min(40, Math.max(1, +m[2])));
  });
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 260, r.left))}px`;
  pop.style.top = `${r.bottom + 6}px`;
  setTimeout(() => document.addEventListener("mousedown", outside, true));
  mark(0, 0);
  cells[0].focus();
}

export function bordersDialog(app, ws) {
  const ctx = ws.editor.tableContext();
  if (!ctx) return app.toast(t("Put the caret in a table first."), "warning");
  const b = ctx.t.borders;
  const style = sel([["single", t("Solid lines")], ["none", t("No borders")]], b.style);
  const width = num(b.width, { min: 0.25, max: 6, step: 0.25 });
  const color = h("input.of-oinput", { type: "color", value: b.color });
  openDialog({
    title: t("Table Borders"),
    body: h("div.of-oform", h("div.of-orow", field(t("Borders"), style), field(t("Width (pt)"), width), field(t("Color"), color))),
    width: 460,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      { label: t("Apply"), variant: "primary", onClick: (c) => (ws.editor.tableOp("borders", { style: style.value, width: Number(width.value) || 0.5, color: color.value }), c()) },
    ],
  });
}

export function shadingDialog(app, ws) {
  if (!ws.editor.tableContext()) return app.toast(t("Put the caret in a table first."), "warning");
  const color = h("input.of-oinput", { type: "color", value: "#fff2cc" });
  openDialog({
    title: t("Cell Shading"),
    body: h("div.of-oform", field(t("Fill color of the selected cells"), color)),
    width: 420,
    buttons: [
      { label: t("No fill"), onClick: (c) => (ws.editor.tableOp("shading", null), c()) },
      { label: t("Cancel"), onClick: (c) => c() },
      { label: t("Apply"), variant: "primary", onClick: (c) => (ws.editor.tableOp("shading", color.value), c()) },
    ],
  });
}

// ------------------------------------------------------------------------------------------------ paragraph / styles

export function paragraphDialog(app, ws) {
  const ed = ws.editor;
  const p = ed.currentPara();
  if (!p) return;
  const pp = M.effectivePara(ws.prj.model, p);
  const align = sel([["left", t("Left")], ["center", t("Center")], ["right", t("Right")], ["justify", t("Justified")]], pp.align || "left");
  const before = num(pp.spaceBefore || 0);
  const after = num(pp.spaceAfter || 0);
  const line = num(pp.lineHeight || 1.15, { min: 0.5, max: 10, step: 0.05 });
  const left = num(pp.indentLeft || 0, { min: -500 });
  const right = num(pp.indentRight || 0, { min: -500 });
  const first = num(pp.indentFirst || 0, { min: -500 });
  const keep = check(t("Keep with next paragraph"), pp.keepWithNext);
  const brk = check(t("Page break before"), pp.pageBreakBefore);
  openDialog({
    title: t("Paragraph"),
    body: h("div.of-oform", h("div.of-orow", field(t("Alignment"), align), field(t("Line spacing (×)"), line)), h("div.of-orow", field(t("Space before (pt)"), before), field(t("Space after (pt)"), after)), h("div.of-orow", field(t("Indent left (pt)"), left), field(t("Indent right (pt)"), right), field(t("First line (pt, negative = hanging)"), first)), keep.el, brk.el),
    width: 560,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      {
        label: t("Apply"),
        variant: "primary",
        onClick: (c) => {
          ed.setParagraph({ align: align.value, spaceBefore: Number(before.value), spaceAfter: Number(after.value), lineHeight: Number(line.value), indentLeft: Number(left.value) || null, indentRight: Number(right.value) || null, indentFirst: Number(first.value) || null, keepWithNext: keep.get() || null, pageBreakBefore: brk.get() || null });
          c();
        },
      },
    ],
  });
}

/** Modify a named style (id) or create a new one from the paragraph at the caret (id = null). */
export function styleDialog(app, ws, id) {
  const m = ws.prj.model;
  const ed = ws.editor;
  const isNew = !id;
  const base = isNew ? ed.currentPara()?.style || "Normal" : id;
  const st = M.resolveStyle(m, base);
  const own = isNew ? { para: {}, run: {} } : m.styles[id];
  const marks = isNew ? ed.activeMarks()._own || {} : {};
  const name = text(isNew ? "" : own.name || id, { "aria-label": t("Style name") });
  const parentIds = Object.keys(m.styles).filter((k) => k !== id && m.styles[k].type !== "character");
  const basedOn = sel([["", "(none)"], ...parentIds.map((k) => [k, m.styles[k].name || k])], isNew ? base : own.basedOn || "");
  const nextSel = sel([["", "(same style)"], ...parentIds.map((k) => [k, m.styles[k].name || k])], isNew ? "" : own.next || "");
  const font = text((isNew ? marks.font : own.run?.font) || "", { list: "of-office-fonts", placeholder: st.run.font || "inherit" });
  const size = num((isNew ? marks.size : own.run?.size) || st.run.size || 11, { min: 1, max: 400, step: 0.5 });
  const color = h("input.of-oinput", { type: "color", value: (isNew ? marks.color : own.run?.color) || st.run.color || "#000000" });
  const bold = check(t("Bold"), isNew ? marks.b ?? st.run.b : own.run?.b ?? st.run.b);
  const ital = check(t("Italic"), isNew ? marks.i ?? st.run.i : own.run?.i ?? st.run.i);
  const align = sel([["", "(inherit)"], ["left", t("Left")], ["center", t("Center")], ["right", t("Right")], ["justify", t("Justified")]], own.para?.align || "");
  const before = num(own.para?.spaceBefore ?? st.para.spaceBefore ?? 0);
  const after = num(own.para?.spaceAfter ?? st.para.spaceAfter ?? 0);
  const line = num(own.para?.lineHeight ?? st.para.lineHeight ?? 1.15, { min: 0.5, max: 10, step: 0.05 });
  const outline = sel([["0", t("Body text")], ...[1, 2, 3, 4, 5, 6].map((n) => [String(n), t("Level {n} (outline)", { n })])], String(own.outline || 0));
  openDialog({
    title: isNew ? t("New Style") : t("Modify Style: {name}", { name: own.name || id }),
    body: h("div.of-oform",
      h("div.of-orow", field(t("Name"), name), field(t("Based on"), basedOn), field(t("Next paragraph"), nextSel)),
      h("div.of-orow", field(t("Font"), font), field(t("Size (pt)"), size), field(t("Color"), color)),
      h("div.of-orow", bold.el, ital.el),
      h("div.of-orow", field(t("Alignment"), align), field(t("Space before (pt)"), before), field(t("Space after (pt)"), after), field(t("Line spacing"), line)),
      field(t("Outline level"), outline),
      h("p.of-hint", t("Changes apply to every paragraph with this style. Styles are saved in DOCX, ODT and RTF files."))),
    width: 640,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      {
        label: isNew ? t("Create") : t("Apply"),
        variant: "primary",
        onClick: (c) => {
          const nm = name.value.trim();
          if (!nm) return app.toast(t("Enter a style name."), "warning");
          const sid = isNew ? M.styleIdFor(m, nm) : id;
          const run = { ...(own.run || {}), size: Number(size.value) || undefined, color: color.value, b: bold.get() || undefined, i: ital.get() || undefined };
          if (font.value.trim()) run.font = font.value.trim();
          else delete run.font;
          const para = { ...(own.para || {}), spaceBefore: Number(before.value), spaceAfter: Number(after.value), lineHeight: Number(line.value) };
          if (align.value) para.align = align.value;
          else delete para.align;
          const entry = { name: nm, type: "paragraph", para, run, ...(basedOn.value && sid !== "Normal" ? { basedOn: basedOn.value } : {}), ...(nextSel.value ? { next: nextSel.value } : {}), ...(Number(outline.value) ? { outline: Number(outline.value) } : {}) };
          const next = M.normalizeDoc({ ...ws.prj.model, styles: { ...ws.prj.model.styles, [sid]: entry } });
          // keep block identity: only the styles change
          let model = { ...ws.prj.model, styles: next.styles };
          if (isNew) {
            const [a, b] = ed.range;
            model = M.setParagraphStyle(model, a, b, sid);
          }
          ed.commit(model, { label: isNew ? "New Style" : "Modify Style" });
          c();
        },
      },
    ],
  });
}

// ------------------------------------------------------------------------------------------------ image / properties / count

export function imagePropertiesDialog(app, ws) {
  const ed = ws.editor;
  const [a, b] = ed.range;
  const p = M.getBlock(ws.prj.model, a.path);
  const r = p && M.samePath(a.path, b.path) && b.offset - a.offset === 1 ? M.sliceRuns(p.runs, a.offset, b.offset)[0] : null;
  if (r?.type !== "image") return app.toast(t("Click an image first."), "warning");
  const media = ws.prj.model.media[r.media];
  const ratio = r.height / r.width;
  const w = num(r.width, { min: 4, max: 2000, step: 1 });
  const hh = num(r.height, { min: 4, max: 2000, step: 1 });
  const lock = check(t("Keep proportions"), true);
  w.addEventListener("input", () => lock.get() && (hh.value = String(Math.round(Number(w.value) * ratio * 10) / 10)));
  hh.addEventListener("input", () => lock.get() && (w.value = String(Math.round((Number(hh.value) / ratio) * 10) / 10)));
  const alt = h("textarea.of-oinput", { rows: 2, "aria-label": t("Alternative text") }, r.alt || "");
  const wrap = sel([["", t("In line with text")], ["left", t("Float left, text wraps right")], ["right", t("Float right, text wraps left")]], r.wrap || "");
  openDialog({
    title: t("Image"),
    body: h("div.of-oform", h("p.of-hint", `${media?.name || r.media} · ${media?.w || "?"} × ${media?.h || "?"} px`), h("div.of-orow", field(t("Width (pt)"), w), field(t("Height (pt)"), hh)), lock.el, field(t("Text wrapping"), wrap), field(t("Alternative text (read by screen readers, kept in DOCX/ODT/HTML)"), alt)),
    width: 520,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      {
        label: t("Apply"),
        variant: "primary",
        onClick: (c) => {
          const nr = { ...r, width: Math.max(4, Number(w.value) || r.width), height: Math.max(4, Number(hh.value) || r.height) };
          if (alt.value.trim()) nr.alt = alt.value.trim();
          else delete nr.alt;
          if (wrap.value) nr.wrap = wrap.value;
          else delete nr.wrap;
          const runs = [...M.sliceRuns(p.runs, 0, a.offset), nr, ...M.sliceRuns(p.runs, b.offset, Infinity)];
          ed.commit(M.setBlock(ws.prj.model, a.path, { ...p, runs }), { label: t("Image Properties"), sel: ed.sel });
          c();
        },
      },
    ],
  });
}

export function propertiesDialog(app, ws) {
  const meta = ws.prj.model.meta;
  const inputs = Object.fromEntries(["title", "author", "subject", "keywords", "lang"].map((k) => [k, text(meta[k] || "")]));
  openDialog({
    title: t("Document Properties"),
    body: h("div.of-oform", field(t("Title"), inputs.title), field(t("Author"), inputs.author), field(t("Subject"), inputs.subject), field(t("Keywords (comma separated)"), inputs.keywords), field(t("Language (for example en-US)"), inputs.lang)),
    width: 520,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      { label: t("Apply"), variant: "primary", onClick: (c) => (ws.editor.commit({ ...ws.prj.model, meta: { ...meta, ...Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])) } }, { label: t("Document Properties") }), c()) },
    ],
  });
}

export function wordCountDialog(app, ws) {
  const s = M.stats(ws.prj.model);
  const selText = ws.editor.collapsed ? "" : ws.editor.selectedText();
  const rows = [[t("Pages (approximate)"), ws.editor.pages], [t("Words"), s.words], [t("Characters (with spaces)"), s.chars], [t("Characters (no spaces)"), s.charsNoSpaces], [t("Paragraphs"), s.paragraphs]];
  if (selText) rows.push([t("Words in the selection"), (selText.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu) || []).length]);
  openDialog({ title: t("Word Count"), body: h("table.of-otable-stats", rows.map(([k, v]) => h("tr", h("th", { scope: "row" }, k), h("td", formatNumber(Number(v)))))), width: 420, buttons: [{ label: t("Close"), variant: "primary", onClick: (c) => c() }] });
}

// ------------------------------------------------------------------------------------------------ export

const EXPORT_INFO = {
  docx: N_("Microsoft Word. Opens in Word, LibreOffice, Google Docs and Pages."),
  odt: N_("OpenDocument Text (LibreOffice, Collabora, Word)."),
  pdf: N_("For printing and sharing. Uses standard PDF fonts (Helvetica, Times, Courier); links are not clickable."),
  rtf: N_("Rich Text for older word processors. SVG images are converted to PNG."),
  html: N_("A web page with embedded images and styles."),
  md: N_("Markdown for wikis and docs sites. Colors, fonts and page setup are not kept."),
  txt: N_("Plain text only."),
};

export function exportOfficeDialog(app, ws, preset = "docx") {
  const fmt = sel([["docx", t("Word document (.docx)")], ["odt", t("OpenDocument text (.odt)")], ["pdf", t("PDF (.pdf)")], ["rtf", t("Rich Text (.rtf)")], ["html", t("Web page (.html)")], ["md", t("Markdown (.md)")], ["txt", t("Plain text (.txt)")]], preset);
  const info = h("p.of-hint", t(EXPORT_INFO[preset]));
  fmt.addEventListener("change", () => (info.textContent = t(EXPORT_INFO[fmt.value])));
  openDialog({
    title: t("Export Document"),
    body: h("div.of-oform", field(t("Format"), fmt), info, h("p.of-hint", t("The OpenFini document (.ofini, File ▸ Save) keeps everything; exports are copies in other formats."))),
    width: 500,
    buttons: [
      { label: t("Cancel"), onClick: (c) => c() },
      { label: t("Export…"), variant: "primary", onClick: (c) => (c(), exportOffice(app, ws, fmt.value)) },
    ],
  });
}

/** Browsers decode SVG only through an image element, not with createImageBitmap. */
async function decodeSvg(m) {
  const url = URL.createObjectURL(new Blob([m.bytes], { type: m.mime }));
  try {
    const img = new Image(m.w || 300, m.h || 200);
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Renders SVG / non-JPEG images to PNG or RGBA for writers that need them (DOCX fallback, RTF, PDF). */
export async function rasterize(media, { rgba = false } = {}) {
  const out = {};
  for (const [id, m] of Object.entries(media || {})) {
    if (!m.bytes) continue;
    if (!rgba && m.mime !== "image/svg+xml") continue;
    if (rgba && m.mime === "image/jpeg") continue;
    try {
      const svg = m.mime === "image/svg+xml";
      const bmp = await (svg ? decodeSvg(m) : createImageBitmap(new Blob([m.bytes], { type: m.mime })));
      // vectors: sharp in print
      const scale = Math.min(svg ? 3 : 1, 2400 / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * scale));
      const hh = Math.max(1, Math.round(bmp.height * scale));
      const c = new OffscreenCanvas(w, hh);
      const ctx = c.getContext("2d");
      ctx.drawImage(bmp, 0, 0, w, hh);
      if (rgba) out[id] = { width: w, height: hh, rgba: ctx.getImageData(0, 0, w, hh).data };
      else out[id] = new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer());
    } catch {
      /* undecodable image: the writer uses a placeholder */
    }
  }
  return out;
}

/** Writes the document in a format and asks where to save it. Returns the result of platform.saveFile. */
export async function exportOffice(app, ws, format) {
  const { platform } = await import("../../platform/index.js");
  const model = ws.prj.model;
  const base = (ws.doc.name || "Document").replace(/\.(docx|odt|rtf|html?|md|txt|pdf)$/i, "");
  app.status(t("Exporting {format}…", { format: format.toUpperCase() }));
  try {
    let bytes;
    let mime;
    let ext = format;
    if (format === "pdf") {
      const images = await rasterize(model.media, { rgba: true });
      const { exportPdf } = await import("../../engine/office/pdf.js");
      bytes = exportPdf(model, { images, title: model.meta.title || base });
      mime = "application/pdf";
    } else {
      const svgFallbacks = format === "docx" || format === "rtf" ? await rasterize(model.media) : {};
      const { exportOffice: write } = await import("../../engine/office/index.js");
      const { commentsForFile } = await import("../../engine/office/comments.js");
      const { pagesFor } = await import("../../engine/office/pdf.js");
      const out = write(model, format, { ...pagesFor(model), svgFallbacks, comments: commentsForFile(ws.doc.comments), title: model.meta.title || base });
      bytes = out.bytes;
      mime = out.mime;
      ext = out.ext;
    }
    const res = await platform.saveFile({ suggestedName: downloadName(base, ext), bytes, mime, filters: [{ name: format.toUpperCase(), extensions: [ext] }] });
    if (res) app.toast(t("Exported {name}.", { name: res.name }), "success", 2200);
    return res;
  } finally {
    app.status("");
  }
}

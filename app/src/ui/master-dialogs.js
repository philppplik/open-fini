// Dialogs for master pages. They only collect the input of a capability (surfaces.command.ask, see
// capabilities/adapters/command-run.js): each function returns the missing input, or null when the person cancels.
// Called with complete arguments (a script, a menu entry that knows them) they return {} without asking.
import { h } from "../core/util.js";
import { t, tm } from "../i18n/index.js";
import { openDialog } from "./dialogs.js";
import { selectField } from "./controls.js";
import { resolvePages } from "../capabilities/refs.js";
import { MASTER_PRESETS } from "../capabilities/defs/layout/masters.js";
import { masterName, usersOf, wouldLoop } from "../engine/layout/master-ops.js";

const N_ = (s) => s; // marks texts for the i18n catalog; the dialog and its fields translate them

/** Shows a small form. `read()` returns the input, or throws an Error whose message is shown in the dialog. */
function form(title, rows, ok, read, { danger = false } = {}) {
  return new Promise((resolve) => {
    const problem = h("p.of-hint", { role: "alert" });
    let result = null;
    const submit = (close) => {
      try {
        result = read();
      } catch (err) {
        problem.textContent = tm(err.message);
        return;
      }
      close();
    };
    const body = h("div.of-master-form", ...rows, problem);
    const { dlg, close } = openDialog({
      title,
      body,
      width: 440,
      buttons: [{ label: "Cancel", onClick: (c) => c() }, { label: ok, variant: danger ? "danger" : "primary", onClick: submit }],
      onClose: () => resolve(result),
    });
    body.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.tagName === "SL-INPUT") submit(close);
    });
    dlg.addEventListener("sl-after-show", () => body.querySelector("sl-input:not([hidden])")?.focus());
  });
}

const nameInput = (value) => h("sl-input", { label: t("Name"), value, size: "small", maxlength: 80, autofocus: true });

/** "Pages" with the usual choices; a text field appears only for a range of its own. */
function pagesField(app, value, { nothing = false } = {}) {
  const { doc } = app;
  const n = doc.pages.length;
  const current = doc.pages.includes(app.page) ? app.page : null;
  let choice = value;
  const range = h("sl-input", { size: "small", placeholder: "2-5, 8", "aria-label": t("Page range"), hidden: true });
  const options = [
    ...(nothing ? [{ value: "none", label: "No page yet" }] : []),
    { value: "all", label: "All pages" },
    ...(current ? [{ value: current.id, label: "This page" }] : []),
    ...(n > 2 ? [{ value: "inner", label: "All except the first and last" }] : []),
    ...(n > 1 ? [{ value: "all,!first", label: "All except the first" }, { value: "odd", label: "Right-hand pages (odd)" }, { value: "even", label: "Left-hand pages (even)" }, { value: "range", label: "Page range…" }] : []),
  ];
  const field = selectField({
    label: "Pages",
    value,
    options,
    onChange: (v) => {
      choice = v;
      range.hidden = v !== "range";
      if (v === "range") range.focus();
    },
  });
  const read = () => {
    if (choice === "none") return undefined;
    const ref = choice === "range" ? range.value : choice;
    if (!resolvePages(doc, ref).length) throw new Error(t("These pages do not exist."));
    return ref;
  };
  return { rows: [field.el, range], read };
}

function masterField(app, label, value, { nothing, filter = () => true } = {}) {
  let choice = value;
  const field = selectField({
    label,
    value,
    options: [...(nothing ? [{ value: "", label: nothing }] : []), ...app.doc.masters.filter(filter).map((m) => ({ value: m.id, label: m.name }))],
    onChange: (v) => (choice = v),
  });
  return { el: field.el, read: () => choice };
}
const given = (args, ...keys) => args && keys.some((k) => args[k] !== undefined);
const startMaster = (app, input) => app.doc.masters.find((m) => m.id === input.master) || app.doc.masters.find((m) => m === app.page) || app.doc.masters[0];

export async function createMaster(app, input, args) {
  if (given(args, "name", "preset", "header", "footer", "pageNumber", "basedOn", "applyTo")) return {};
  const fromPage = given(args, "from");
  const { doc } = app;
  const name = nameInput(masterName(doc));
  let start = fromPage ? "page" : "header-footer";
  const content = selectField({
    label: "Start with",
    value: start,
    options: [...MASTER_PRESETS.list().map((p) => ({ value: p.id, label: p.name })), { value: "empty", label: "Empty" }, ...(doc.pages.includes(app.page) ? [{ value: "page", label: "The content of this page" }] : [])],
    onChange: (v) => (start = v),
  });
  const pages = pagesField(app, fromPage ? "none" : doc.pages.length > 2 ? "inner" : "all", { nothing: true });
  return form(N_("Add master page"), [name, content.el, ...pages.rows], N_("Create"), () => {
    const applyTo = pages.read();
    return { name: name.value.trim() || masterName(doc), ...(start === "page" ? { from: args?.from ?? app.page.id } : start !== "empty" && { preset: start }), ...(applyTo && { applyTo }) };
  });
}

export async function pickMaster(app, input) {
  if (input.master) return {};
  const which = masterField(app, N_("Master page"), startMaster(app, input).id);
  return form(N_("Duplicate master page"), [which.el], N_("Duplicate"), () => ({ master: which.read() }));
}

export async function applyMaster(app, input, args) {
  if (given(args, "pages")) return {};
  const which = masterField(app, N_("Master page"), startMaster(app, input).id, { nothing: N_("None") });
  const pages = pagesField(app, app.doc.pages.length > 2 ? "inner" : "all");
  return form(N_("Apply master page"), [which.el, ...pages.rows], N_("Apply"), () => ({ master: which.read() || "none", pages: pages.read() }));
}

export async function masterOptions(app, input, args) {
  if (given(args, "name", "basedOn", "sides", "header", "footer", "pageNumber")) return {};
  const m = startMaster(app, input);
  const name = nameInput(m.name);
  const on = masterField(app, N_("Based on"), m.masterId || "", { nothing: N_("Nothing"), filter: (x) => !wouldLoop(app.doc, m, x) });
  let sides = m.spread ? "spread" : "single";
  const side = selectField({ label: "Sides", value: sides, options: [{ value: "single", label: "The same on every page" }, { value: "spread", label: "Left and right pages differ" }], onChange: (v) => (sides = v) });
  return form(N_("Master page options"), [name, on.el, side.el], N_("OK"), () => ({ master: m.id, ...(name.value.trim() && { name: name.value.trim() }), basedOn: on.read() || "none", sides }));
}

export async function deleteMaster(app, input) {
  const { doc } = app;
  const m = startMaster(app, input);
  const used = usersOf(doc, m).filter((p) => doc.pages.includes(p)).length;
  let then = "none";
  const rows = [h("p", used ? t("Pages that use “{name}”: {count}", { name: m.name, count: used }) : t("Delete “{name}”?", { name: m.name }))];
  if (used) {
    rows.push(selectField({
      label: "These pages get",
      value: then,
      options: [{ value: "none", label: "No master page" }, { value: "keep", label: "Copies of its items" }, ...doc.masters.filter((x) => x !== m).map((x) => ({ value: x.id, label: x.name }))],
      onChange: (v) => (then = v),
    }).el);
  }
  return form(N_("Delete master page"), rows, N_("Delete"), () => ({ master: m.id, ...(then === "keep" ? { keepItems: true } : then !== "none" && { replacement: then }) }), { danger: true });
}

// Caption and cross-reference dialogs of the Document app. Loaded on first use by office.insertCaption and
// office.insertCrossReference (commands/office.js); numbers and targets come from engine/office/refs.js.
import { t } from "../../i18n/index.js";
import { h } from "../../core/util.js";
import * as M from "../../engine/office/model.js";
import * as R from "../../engine/office/refs.js";
import { openDialog } from "../dialogs.js";

const field = (label, input) => h("label.of-ofield", h("span", label), input);
const select = (options, value) => {
  const s = h("select.of-oinput", options.map(([v, label]) => h("option", { value: v }, t(label))));
  if (value !== undefined) s.value = value;
  return s;
};
const focusSoon = (dlg, el) => dlg.addEventListener("sl-initial-focus", (e) => (e.preventDefault(), el.focus()));
const onEnter = (el, fn) => el.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && (e.preventDefault(), fn()));

export function captionDialog(app, ws) {
  const ed = ws.editor;
  const m = ws.prj.model;
  const path = ed.range[0].path;
  const picture = M.getBlock(m, path)?.runs?.some((r) => r.type === "image");
  const table = !picture && m.blocks[path[0]]?.type === "table";
  const used = R.usedLabels(m);
  const usual = [t("Figure"), t("Table"), t("Equation")];
  const labels = [...new Set([...usual, ...used])];
  // the document's own word for it wins ("Figure" in an English document on a German screen)
  const first = table ? used.find((l) => /^tab/i.test(l)) || usual[1] : used.find((l) => !/^tab/i.test(l)) || usual[0];
  const label = select([...labels.map((l) => [l, l]), ["", t("Other label…")]], first);
  const own = h("input.of-oinput", { type: "text", maxlength: 40 });
  const ownRow = field(t("Label"), own);
  const text = h("input.of-oinput", { type: "text", maxlength: 500 });
  const preview = h("p.of-ocaption", { "aria-live": "polite" });
  const name = () => label.value || own.value.trim();
  const make = () => R.insertCaption(m, path, name() || "…", text.value);
  const update = () => {
    ownRow.hidden = !!label.value;
    const r = make();
    preview.textContent = R.shownText(r.doc, r.pos.path);
  };
  for (const el of [label, own, text]) el.addEventListener("input", update);
  let close;
  const insert = () => {
    if (!name()) return own.focus();
    const r = R.insertCaption(ws.prj.model, path, name(), text.value);
    ed.commit(ed.trackedEdit(r.doc), { label: "Insert Caption", sel: r.pos });
    close();
    ed.focus();
  };
  for (const el of [own, text]) onEnter(el, insert);
  const d = openDialog({
    title: t("Insert Caption"),
    body: h("div.of-oform", h("div.of-orow", field(t("Label"), label), ownRow), field(t("Caption text"), text), preview,
      h("p.of-hint", table ? t("The caption goes above the table. Its number updates itself.") : t("The caption goes below. Its number updates itself."))),
    width: 480,
    buttons: [{ label: t("Cancel"), onClick: (c) => c() }, { label: t("Insert"), variant: "primary", onClick: insert }],
  });
  close = d.close;
  focusSoon(d.dlg, text);
  update();
}

const SHOW_LABELS = () => ({ label: t("Label and number"), number: t("Number only"), text: t("Text"), full: t("Whole caption"), page: t("Page number") });

/** Inserts a reference to a heading, caption or numbered paragraph; with a reference selected, changes it. */
export function crossReferenceDialog(app, ws) {
  const ed = ws.editor;
  const m = ws.prj.model;
  const [a, b] = ed.range;
  const cur = M.samePath(a.path, b.path) && b.offset - a.offset === 1 ? M.sliceRuns(M.getBlock(m, a.path).runs, a.offset, b.offset)[0] : null;
  const old = cur?.field === "ref" ? cur : null;
  const index = R.refIndex(m);
  const all = R.refTargets(m);
  const names = SHOW_LABELS();
  let pick = old && all.find((x) => x.bm === old.to);
  const search = h("input.of-oinput", { type: "search", placeholder: t("Search headings, captions and numbered paragraphs"), "aria-label": t("Search") });
  const list = h("div.of-orefs", { role: "listbox", tabindex: "0", "aria-label": t("Refer to") });
  const show = select([]);
  const showRow = field(t("Show"), show);
  const preview = h("p.of-ocaption", { "aria-live": "polite" });
  const kind = (x) => (x.kind === "heading" ? t("Heading") : x.kind === "caption" ? x.seq : t("Numbered paragraph"));
  let shown = [];
  let wanted = old?.show;
  const sample = () => {
    preview.textContent = !pick ? "" : show.value === "page" ? String(ed.pageOf(pick.path) || "") : pick[show.value] || pick.text;
  };
  const choose = (x) => {
    pick = x;
    for (const el of list.children) {
      const on = !!x && shown[Number(el.dataset.i)] === x;
      el.setAttribute("aria-selected", String(on));
      if (on) {
        list.setAttribute("aria-activedescendant", el.id);
        el.scrollIntoView?.({ block: "nearest" });
      }
    }
    showRow.hidden = !x;
    if (x) {
      const opts = R.showsFor(x);
      show.replaceChildren(...opts.map((o) => h("option", { value: o }, names[o])));
      show.value = opts.includes(wanted) ? wanted : opts[0];
    }
    sample();
  };
  const render = () => {
    const q = search.value.trim().toLowerCase();
    shown = all.filter((x) => !q || `${kind(x)} ${x.number} ${x.full}`.toLowerCase().includes(q)).slice(0, 500);
    list.replaceChildren(...shown.map((x, i) => h("div.of-orefs__item", { role: "option", id: `of-oref-${i}`, "data-i": String(i), style: x.kind === "heading" ? `padding-left:${8 + (x.level - 1) * 14}px` : "" }, h("span", x.kind === "item" ? `${x.number}. ${x.text}` : x.number && x.kind === "heading" ? `${x.number} ${x.text}` : x.full), h("small", kind(x)))));
    if (!shown.length) list.append(h("p.of-oside__empty", all.length ? t("Nothing found.") : t("Nothing to refer to yet. Give headings a heading style or insert a caption first.")));
    choose(shown.includes(pick) ? pick : shown[0] || null);
  };
  let close;
  const insert = () => {
    if (!pick) return;
    ed.insertReference(pick.path, show.value);
    close();
    ed.focus();
  };
  search.addEventListener("input", render);
  show.addEventListener("input", () => ((wanted = show.value), sample()));
  list.addEventListener("click", (e) => {
    const el = e.target.closest("[data-i]");
    if (el) choose(shown[Number(el.dataset.i)]);
  });
  list.addEventListener("dblclick", (e) => e.target.closest("[data-i]") && insert());
  for (const el of [search, list])
    el.addEventListener("keydown", (e) => {
      const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!d || !shown.length) return;
      e.preventDefault();
      choose(shown[Math.max(0, Math.min(shown.length - 1, shown.indexOf(pick) + d))]);
    });
  onEnter(search, insert);
  onEnter(list, insert);
  const d = openDialog({
    title: old ? t("Change Cross-Reference") : t("Insert Cross-Reference"),
    body: h("div.of-oform", old && !index.byId.has(old.to) ? h("p.of-hint", t("The text this reference pointed to was deleted. Choose a new target.")) : null, search, list, h("div.of-orow", showRow, preview)),
    width: 560,
    buttons: [{ label: t("Cancel"), onClick: (c) => c() }, { label: old ? t("Apply") : t("Insert"), variant: "primary", onClick: insert }],
  });
  close = d.close;
  focusSoon(d.dlg, search);
  render();
}

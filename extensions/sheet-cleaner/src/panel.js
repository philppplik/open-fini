const { h } = openfini.kit;

/** The first rows as they will be; changed cells are marked. */
function table(r) {
  const cell = { padding: "2px 6px", border: "1px solid var(--of-border-soft,#ddd)", "white-space": "nowrap", "max-width": "140px", overflow: "hidden", "text-overflow": "ellipsis" };
  return h("div", { style: { overflow: "auto", width: "100%", "max-height": "150px" }, tabindex: "0", role: "region", "aria-label": tr("Result") }, h("table", { style: { "border-collapse": "collapse", "font-size": "11px" } }, r.rows.slice(0, 30).map((row, i) => h("tr", {}, row.slice(0, 20).map((x, c) => h("td", { style: { ...cell, ...(typeof x === "number" && { "text-align": "right" }), ...(r.before && r.rows.length === r.before.length && (r.before[i]?.[c] ?? "") !== (x ?? "") && { background: "var(--of-accent-soft,#e6e2ff)" }) }, text: x === null ? "" : String(x) }))))));
}

const controls = localControls(CONTROLS.filter((c) => c.name !== "look"));
const ui = toolPanel(openfini, TOOLS.run, {
  intro: tr("Tidies a table: spaces, empty and double rows, numbers that are only text."),
  delay: 250,
  controls,
  preview: async (v) => {
    const r = await run({ ...v, look: true }, openfini);
    return h("div", { class: "k-result" }, table(r), notesList(openfini.kit, r.notes));
  },
  actions: [
    { label: tr("Clean up"), primary: true, undo: tr("Clean up"), when: (v) => v.source === "sheet", run: async (v) => {
      const r = await run({ ...v, look: false }, openfini);
      return r.data.cellsWritten ? tr("{n, plural, one {# cell} other {# cells}} changed.", { n: r.data.cellsWritten }) : tr("There was nothing to clean.");
    } },
    { label: tr("Copy result"), primary: true, when: (v) => v.source === "text", run: async (v) => ((await openfini.ui.copyText((await run(v, openfini)).text)) ? tr("Copied.") : tr("Select the text and copy it.")) },
  ],
});
let timer = 0;
for (const e of ["documentChanged", "studioChanged"]) openfini.events.on(e, () => (clearTimeout(timer), (timer = setTimeout(ui.refresh, 500))));

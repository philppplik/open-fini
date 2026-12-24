const { h } = openfini.kit;
const controls = localControls(CONTROLS);
controls.find((c) => c.name === "example").change = (id, ui) => id && ui.set({ pattern: PRESETS.find((p) => p.id === id).pattern });
controls.find((c) => c.name === "pattern").change = (_, ui) => (ui.values.example && ui.set({ example: "" }));

/** The text with its matches marked; long texts are cut around the first matches. */
function marked(text, matches) {
  const out = h("pre", { class: "k-text", tabindex: "0", style: { "max-height": "130px" } });
  let at = 0;
  for (const [i, m] of matches.slice(0, 400).entries()) {
    out.append(text.slice(at, m.index), h("mark", { text: m.text || "·", title: m.groups.length ? m.groups.map((g, k) => `$${k + 1}: ${g ?? "–"}`).join("\n") : null, style: { background: i % 2 ? "#ffd27a" : "#9fe0c6", color: "#111", "border-radius": "2px" } }));
    at = m.index + m.text.length;
  }
  out.append(text.slice(at, at + 5000));
  return out;
}

openfini.kit.panel({
  intro: tr("Finds text by a pattern. Try it here before you use it."),
  delay: 200,
  controls,
  preview: (v) => {
    const r = test(v);
    const table = r.matches.some((m) => m.groups.length) && h("details", { style: { width: "100%" } }, h("summary", { text: tr("Groups") }), h("ul", { class: "k-list" }, r.matches.slice(0, 20).map((m) => h("li", {}, h("span", { text: `${m.text} → ${m.groups.map((g, k) => `$${k + 1} ${g ?? "–"}`).join("  ·  ")}` })))));
    const words = h("details", { style: { width: "100%" } }, h("summary", { text: tr("What it means") }), h("ul", { class: "k-list" }, r.words.slice(0, 60).map((w) => h("li", { style: { "padding-left": `${w.depth * 14}px` } }, h("span", { text: w.text })))));
    return h("div", { class: "k-result" }, v.text && marked(v.text, r.matches), v.replace && !r.data.tooSlow && h("pre", { class: "k-text", tabindex: "0", text: r.text.slice(0, 5000), "aria-label": tr("Result") }), notesList(openfini.kit, r.notes), table, words);
  },
  actions: [
    { label: tr("Copy result"), primary: true, run: async (v) => ((await openfini.ui.copyText(test(v).text)) ? tr("Copied.") : tr("Select the text and copy it.")) },
    { label: tr("Copy expression"), run: async (v) => ((await openfini.ui.copyText(test(v).data.code)) ? tr("Copied.") : tr("Select the text and copy it.")) },
  ],
});

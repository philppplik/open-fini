const { h } = openfini.kit;

/** The effect on a sample. The CSS is applied as style properties, never as markup. */
function sample(v, r) {
  const box = h(v.kind === "button" ? "span" : "div", { style: { width: v.kind === "type" || v.kind === "button" ? null : "180px", height: v.kind === "type" || v.kind === "button" ? null : "100px", background: v.kind === "shape" ? "linear-gradient(135deg,#5b4be0,#ffb25e)" : "#ffffff", color: "#1b1f24" }, text: v.kind === "button" ? tr("Order now") : v.kind === "type" ? "Aa" : "" });
  for (const [k, x] of Object.entries(r.data.css)) box.style.setProperty(k, x.replace(/\s*\n\s*/g, " "));
  if (v.kind !== "type") return h("div", { style: { padding: "28px", display: "grid", "place-items": "center", width: "100%", "box-sizing": "border-box", "border-radius": "6px", background: v.kind === "glass" ? "conic-gradient(#e0559a,#ffb25e,#2f9e8f,#5b4be0,#e0559a)" : "#eef1f5" } }, box);
  return h("div", { style: { display: "flex", gap: "18px", "align-items": "baseline", padding: "8px 16px", background: "#fff", color: "#1b1f24", "border-radius": "6px", "max-width": "100%", overflow: "hidden" } }, [v.small, v.large].map((s) => h("span", { style: { "font-size": `${Math.min(110, s)}px`, "line-height": "1.1" }, text: "Aa" })));
}

toolPanel(openfini, TOOLS.run, {
  copy: "",
  intro: tr("Sets up an effect by eye and writes the CSS for it."),
  preview: (v) => {
    const r = run(v);
    return h("div", { class: "k-result" }, sample(v, r), h("pre", { class: "k-text", tabindex: "0", text: r.text }), notesList(openfini.kit, r.notes));
  },
  actions: [{ label: tr("Add to style sheet"), title: tr("Adds the class at the end of the style sheet of your website"), undo: tr("Add to style sheet"), run: async (v) => {
    const files = (await projectPaths(openfini)).filter((p) => /\.css$/i.test(p) && !/\.min\.css$/i.test(p));
    if (!files.length) throw new Error(tr("Your website has no style sheet yet. Copy the CSS instead."));
    const path = files.find((p) => /(^|\/)(style|styles|main|index)\.css$/i.test(p)) || files[0];
    const old = await readProject(openfini, path);
    const name = v.name.trim().replace(/^\./, "");
    if (new RegExp(`\\.${name}(?![\\w-])`).test(old)) throw new Error(tr("{file} already has a class with this name. Choose another name under More options.", { file: path }));
    await writeProject(openfini, path, `${old.replace(/\s+$/, "")}\n\n${run(v).text}\n`);
    return tr("Added to {file}. Give an element the class “{name}”.", { file: path, name });
  } }],
});

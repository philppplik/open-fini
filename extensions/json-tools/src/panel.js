const ui = toolPanel(openfini, TOOLS.run, {
  copy: "", save: "", delay: 200,
  intro: tr("Repairs JSON, looks into it and turns it into tables, types and back."),
  actions: [{ label: tr("Open file…"), run: async () => {
    const [f] = await openfini.files.open({ extensions: ["json", "csv", "tsv", "txt", "geojson", "webmanifest"] });
    if (f) ui.set({ text: new TextDecoder().decode(f.data), ...(/\.(csv|tsv)$/i.test(f.name) ? { to: "fromcsv" } : ui.values.to === "fromcsv" && { to: "format" }) });
  } }],
});

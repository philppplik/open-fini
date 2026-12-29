const ui = toolPanel(openfini, TOOLS.make, { save: tr("Save icons…"), needs: "document", delay: 250, intro: tr("Turns one design into every icon file you need.") });
let timer = 0;
for (const e of ["documentChanged", "selectionChanged"]) openfini.events.on(e, () => (clearTimeout(timer), (timer = setTimeout(ui.refresh, 600))));

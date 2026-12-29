const ui = toolPanel(openfini, TOOLS.make, { insert: tr("Make mockup"), needs: "document", delay: 250, intro: tr("Puts your design on a screen or into a frame, for presentations and shops.") });
let timer = 0;
for (const e of ["documentChanged", "selectionChanged"]) openfini.events.on(e, () => (clearTimeout(timer), (timer = setTimeout(ui.refresh, 600))));

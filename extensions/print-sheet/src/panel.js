const ui = toolPanel(openfini, TOOLS.make, { insert: tr("Make sheet"), needs: "document", intro: tr("Prints many cards, labels or badges on one sheet and shows where to cut.") });
openfini.events.on("documentChanged", () => ui.refresh());
openfini.events.on("studioChanged", () => ui.refresh());

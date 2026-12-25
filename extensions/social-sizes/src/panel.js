const ui = toolPanel(openfini, TOOLS.make, { save: tr("Save pictures…"), needs: "document", delay: 200, intro: tr("Your page in every format you post, in one go.") });
let timer = 0;
openfini.events.on("documentChanged", () => (clearTimeout(timer), (timer = setTimeout(ui.refresh, 600))));

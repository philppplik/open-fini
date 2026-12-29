// Lorem & Data Filler: commands. lib.js (prepended by the packer) holds the logic.
const t = (key, vars) => tr(STRINGS[key] ?? key, vars);

const BLOCK_TITLES = { list: N_("Insert a list with sample data"), table: N_("Insert a table with sample data"), cards: N_("Insert a card grid with sample data") };

async function activate(openfini) {
  await openfini.commands.register("fill", async (args) => {
    const v = args?.kind
      ? args
      : await openfini.ui.form({
          title: tr("Fill selected text layers"),
          ok: tr("Fill"),
          fields: [
            { name: "kind", label: tr("Content"), type: "select", default: "auto", options: [{ value: "auto", label: tr("Smart (by layer name)") }, ...Object.entries(KINDS).map(([value, d]) => ({ value, label: tr(d[0]) }))] },
            { name: "seed", label: tr("Seed"), type: "number", default: 1, min: 0, max: 99999, hint: tr("The same seed always gives the same text.") },
          ],
        });
    if (!v) return null;
    const n = await fillSelection(openfini, v);
    if (!n) return openfini.ui.showMessage(t("noText"), "warning");
    await openfini.ui.showMessage(t("filled", { n }), "success");
    return { filled: n };
  });

  await openfini.commands.register("avatars", async (args) => {
    const v = args?.count ? args : await openfini.ui.form({ title: tr("Insert initials avatars"), ok: tr("Insert"), fields: [{ name: "count", label: tr("How many"), type: "number", default: 4, min: 1, max: 12 }, { name: "seed", label: tr("Seed"), type: "number", default: 1, min: 0, max: 99999 }] });
    if (!v) return null;
    return { inserted: await insertAvatars(openfini, v) };
  });

  for (const block of Object.keys(HTML_BLOCKS)) {
    await openfini.commands.register(`html-${block}`, async (args) => {
      const v = args?.count ? args : await openfini.ui.form({ title: tr(BLOCK_TITLES[block]), ok: tr("Insert"), fields: [{ name: "count", label: tr("Items"), type: "number", default: block === "cards" ? 6 : 8, min: 1, max: 60 }, { name: "seed", label: tr("Seed"), type: "number", default: 1, min: 0, max: 99999 }] });
      if (!v) return null;
      const n = await insertHtmlBlock(openfini, { block, count: v.count, seed: v.seed });
      await openfini.ui.showMessage(t("inserted", { n }), "success");
      return { inserted: n };
    });
  }
}

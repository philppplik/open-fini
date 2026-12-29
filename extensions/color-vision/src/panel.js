let last = null;
const { h } = openfini.kit;
const dot = (color) => h("i", { class: "k-swatch", title: color, style: { background: color } });

const ui = openfini.kit.panel({
  intro: tr("Shows your page as people with a color vision deficiency see it."),
  needs: "document",
  delay: 150,
  controls: localControls(CONTROLS.filter((c) => c.panel !== false)),
  preview: async (v, panel) => {
    const [seen, r] = [await view(v, openfini), await check(v, openfini)];
    last = r;
    const { label, share } = TYPES[seen.type];
    const pic = shown(openfini.kit, seen.c, tr(label), { "max-height": "170px" });
    const list = h("ul", { class: "k-list" }, r.pairs.slice(0, 8).map((p) => h("li", {}, dot(p.a), dot(p.b), h("span", { text: p.change ? tr("Better:") : tr("No similar color works. Add a pattern, a label or an outline.") }), p.change && dot(p.change), p.change && openfini.kit.button(tr("Change"), () => apply([p]), { title: tr("Gives all layers with the second color the better one") }))));
    return [h("div", { class: "k-result" }, pic, share && h("small", { text: tr(share) }), notesList(openfini.kit, r.notes), r.pairs.length > 0 && list)];
  },
  actions: [{ label: tr("Fix all"), primary: true, run: () => (last?.pairs.some((p) => p.change) ? apply(last.pairs) : tr("There is nothing to change.")) }],
});

async function apply(pairs) {
  const n = await openfini.document.group(tr("Better Colors"), () => fix(openfini, pairs));
  ui.note(tr("{n, plural, one {# layer} other {# layers}} changed.", { n }), "success");
  ui.refresh();
}
let timer = 0;
openfini.events.on("documentChanged", () => (clearTimeout(timer), (timer = setTimeout(ui.refresh, 600))));

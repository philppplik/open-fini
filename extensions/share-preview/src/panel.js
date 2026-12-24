const { h } = openfini.kit;
const cut = (s, n) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);
let current = { page: null, html: "" };

const card = (m) => {
  let host = "example.com";
  try {
    host = new URL(m.url).hostname;
  } catch {
    /* no address yet */
  }
  const box = { width: "100%", "box-sizing": "border-box", padding: "10px 12px", background: "#fff", color: "#202124", "border-radius": "8px", border: "1px solid #d9dce1" };
  return h("div", { style: { display: "grid", gap: "8px", width: "100%" } },
    h("figure", { style: { margin: "0" } }, h("figcaption", { text: tr("In search results") }), h("div", { style: box }, h("div", { style: { "font-size": "11px", color: "#4d5156" }, text: host }), h("div", { style: { "font-size": "16px", color: "#1a0dab", "line-height": "1.3" }, text: cut(m.title || tr("No title"), 60) }), h("div", { style: { "font-size": "12px", color: "#4d5156" }, text: cut(m.description, 160) }))),
    h("figure", { style: { margin: "0" } }, h("figcaption", { text: tr("As a shared link") }), h("div", { style: { ...box, padding: "0", overflow: "hidden" } }, h("div", { style: { height: "84px", display: "grid", "place-items": "center", background: m.image ? "#cfd8e6" : "#eceff3", color: "#4d5156", "font-size": "11px", padding: "0 10px", "text-align": "center", "overflow-wrap": "anywhere" }, text: m.image ? cut(m.image, 90) : tr("No picture") }), h("div", { style: { padding: "8px 12px" } }, h("div", { style: { "font-size": "10px", color: "#4d5156" }, text: host.toUpperCase() }), h("div", { style: { "font-weight": "600" }, text: cut(m.title || tr("No title"), 70) }), h("div", { style: { "font-size": "11px", color: "#4d5156" }, text: cut(m.description, 100) })))));
};

const controls = localControls(CONTROLS.filter((c) => !["html", "write", "page"].includes(c.name)));
controls.unshift({ name: "page", label: tr("Page"), type: "select", options: [{ value: "", label: "–" }], change: () => load() });
const ui = openfini.kit.panel({
  intro: tr("Shows how your page looks in search results and as a shared link, and writes the tags for it."),
  delay: 200,
  controls,
  ready: () => load(),
  preview: (v) => {
    if (!current.page) return openfini.kit.empty(tr("No website is open"), tr("Open or create a website in Code to use this panel."));
    const p = readPage(current.html);
    return h("div", { class: "k-result" }, card(merged(v, p)), notesList(openfini.kit, check(p, current.html)));
  },
  actions: [
    { label: tr("Write into the page"), primary: true, undo: tr("Write into the page"), when: () => !!current.page, run: async (v) => {
      await load(true);
      await writeProject(openfini, current.page, writeTags(current.html, tagsFor(merged(v, readPage(current.html)))));
      await load();
      return tr("Written into {name}.", { name: current.page });
    } },
    { label: tr("Copy tags"), when: () => !!current.page, run: async (v) => ((await openfini.ui.copyText(tagsFor(merged(v, readPage(current.html))).map((t) => t.tag).join("\n"))) ? tr("Copied.") : tr("Select the text and copy it.")) },
  ],
});

async function load(quiet) {
  try {
    const list = await pages(openfini);
    ui.options("page", list.map((p) => ({ value: p, label: p })));
    current = { page: ui.values.page, html: await readProject(openfini, ui.values.page) };
  } catch {
    current = { page: null, html: "" };
  }
  if (!quiet) ui.refresh();
}
let timer = 0;
for (const e of ["documentChanged", "studioChanged"]) openfini.events.on(e, () => (clearTimeout(timer), (timer = setTimeout(load, 500))));

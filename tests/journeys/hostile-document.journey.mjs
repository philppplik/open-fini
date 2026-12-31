// A document from someone else holds data, not code: a name that is not text but looks like the attributes of an element
// never becomes HTML in the app's page, where it could reach the files and programs of the computer.
export const journeys = [
  {
    name: "hostile-document-runs-nothing",
    async run(j) {
      const seen = await j.eval(async () => {
        const mark = (who) => `parent.ran=${JSON.stringify(who)}`;
        const evil = (who) => ({ innerHTML: `<img src=x onerror='${mark(who)}'><iframe srcdoc="<script src='data:text/javascript,${encodeURIComponent(mark(who)).replaceAll("'", "%27")}'></script>"></iframe>`, onclick: mark(who), ONMOUSEOVER: mark(who), srcdoc: "x", href: " java\nscript:0", style: "background:url(https://example.org/seen)" });
        const { Doc } = await import("/src/core/doc.js");
        const { createNode } = await import("/src/core/nodes.js");
        const { saveOfini, loadOfini } = await import("/src/core/ofini.js");
        const doc = new Doc({ name: "Poster" });
        const node = createNode("rect", { w: 100, h: 100 });
        node.name = evil("a layer");
        doc.pages[0].root.children.push(node);
        doc.pages[0].name = evil("a page");
        doc.relink();
        window.openfini.openDoc(await loadOfini(await saveOfini(doc)));
        return true;
      });
      j.equal(seen, true, "the document opens");
      await j.until(() => document.querySelector(".of-layer__name"), "the Layers panel");
      await new Promise((r) => setTimeout(r, 1000)); // a script in a frame would need a moment
      j.equal(await j.eval(() => window.ran ?? null), null, "nothing of the document ran");
      j.equal(await j.eval(() => document.querySelectorAll(".of-layer__name iframe, .of-layer__name img, .of-layer__name[style]").length), 0, "elements made from a name");
    },
  },
];

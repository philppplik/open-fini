// Objects, pictures and guides land on the page under the pointer, not on the page that was active before.
import { newLayout, onPage, reopen } from "./layout-lib.mjs";

const where = (j) => j.eval(() => window.openfini.doc.pages.map((p) => p.root.children.map((n) => `${n.type} ${Math.round(n.m[4])},${Math.round(n.m[5])}`).join(" + ")));
const shape = (j, page, o) => j.eval(async (i, a) => {
  const { createNode, solid } = await import("/src/core/nodes.js");
  const { doc } = window.openfini;
  const n = createNode("rect", { w: a.w, h: a.h, fill: solid("#2563eb"), m: [1, 0, 0, 1, a.x, a.y], ...(a.frame && { imageFrame: true }) });
  doc.insert(n, doc.pages[i].root);
  return n.id;
}, page, o);
const drop = (j, at) => j.eval(async (p) => {
  const c = new OffscreenCanvas(40, 30);
  c.getContext("2d").fillRect(0, 0, 40, 30);
  const files = new DataTransfer();
  files.items.add(new File([await c.convertToBlob()], "photo.png", { type: "image/png" }));
  document.elementFromPoint(p.x, p.y).dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, dataTransfer: files }));
}, at);

export const journeys = [{
  name: "layout-pages-drag",
  options: { studio: "layout", lang: "en" },
  async run(j) {
    await newLayout(j, 2);
    await j.run("view.fitAll");
    await j.eval(() => { window.openfini.doc.settings.snap = false; });
    await shape(j, 0, { x: 100, y: 100, w: 200, h: 100 });
    await j.key("V");
    await j.drag(await onPage(j, 0, 200, 150), await onPage(j, 1, 300, 450));
    const [a, b] = await where(j);
    j.equal(a, "", "the first page is empty");
    const [x, y] = b.split(" ")[1].split(",").map(Number);
    j.ok(Math.abs(x - 200) < 5 && Math.abs(y - 400) < 5, `the object is under the pointer on page 2: ${b}`);
    await j.shot("moved");
    await j.run("edit.undo");
    j.equal(await where(j), ["rect 100,100", ""], "one undo step brings it back");
    await j.run("edit.redo");

    // Alt+drag leaves a copy behind
    await j.drag(await onPage(j, 1, 300, 450), await onPage(j, 0, 300, 650), { modifiers: 1 });
    j.equal((await where(j)).map((s) => s.split(" + ").filter(Boolean).length), [1, 1], "Alt copies to the other page");

    // a picture dropped on a frame of the page that is not active
    await shape(j, 1, { x: 50, y: 600, w: 160, h: 120, frame: true });
    await j.click(await onPage(j, 0, 20, 20));
    await drop(j, await onPage(j, 1, 100, 650));
    await j.until(() => window.openfini.doc.pages[1].root.children.some((n) => n.imageFrame && n.children?.[0]?.type === "image"), "the frame on page 2 takes the picture");
    j.equal(await j.eval(() => window.openfini.doc.pages[0].root.children.some((n) => n.type === "image")), false, "nothing lands on page 1");

    // a double-click selects the picture inside its frame, Escape leads out
    await j.click(await onPage(j, 1, 100, 650), { count: 2 });
    j.equal(await j.eval(() => [window.openfini.tool.id, window.openfini.selection[0]?.type]), ["move", "image"], "the picture inside is selected and can be moved");
    await j.shot("picture-inside");
    await j.key("Escape");
    await j.key("Escape");

    // a guide belongs to the page it is dropped on
    const ruler = await j.eval(() => { const r = window.openfini.cv.vRuler.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await j.click(await onPage(j, 0, 20, 20));
    await j.drag(ruler, await onPage(j, 1, 300, 300));
    j.equal(await j.eval(() => window.openfini.doc.pages.map((p) => p.guides.v.map((g) => Math.abs(g - 300) < 5))), [[], [true]], "the guide is on page 2");
    const before = await where(j);
    await reopen(j);
    j.equal(await where(j), before, "after saving and reopening");
  },
}];

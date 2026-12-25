// The whiteboard, used with mouse and keyboard as in a workshop: write notes and text, pick things inside a frame,
// connect them, take a gesture back with Escape, and scroll while writing.
import { installState, officeFixture } from "./lib.mjs";

const look = () => {
  const ui = window.openfini.officeUI;
  const els = Object.values(window.openfini.doc.office.model.elements);
  const by = (type) => els.filter((e) => e.type === type);
  const ta = document.querySelector(".of-board__editor");
  const r = ta?.getBoundingClientRect();
  return {
    tool: ui.tool,
    writing: !!ta,
    at: r && { x: Math.round(r.left), y: Math.round(r.top), padding: Math.round(parseFloat(getComputedStyle(ta).paddingTop)), size: Math.round(parseFloat(ta.style.fontSize)) },
    selected: ui.selection.map((id) => els.find((e) => e.id === id)?.type),
    texts: by("text").map((e) => e.text),
    notes: by("sticky").map((e) => ({ text: e.text, x: e.x, y: e.y, inFrame: !!e.frame })),
    rects: by("rect").length,
    arrows: by("arrow").map((e) => ({ x: Math.round(e.x), start: els.find((x) => x.id === e.start?.id)?.type || null, end: els.find((x) => x.id === e.end?.id)?.type || null, inFrame: !!e.frame })),
    ring: ((c) => c.boxShadow !== "none" || c.outlineStyle !== "none")(getComputedStyle(document.querySelector(".of-board__stage"))),
  };
};

export const journeys = [{
  name: "office-board",
  options: { studio: "office", lang: "en" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "board");
    await j.until(() => document.querySelector(".of-board__stage")?.clientWidth > 300, "whiteboard");
    const r = await j.eval(() => {
      const b = document.querySelector(".of-board__stage").getBoundingClientRect();
      return { x: b.left, y: b.top };
    });
    const at = (x, y) => ({ x: r.x + x, y: r.y + y });
    const writing = () => j.until(() => document.activeElement?.matches(".of-board__editor"), "text field");

    await j.key("f");
    await j.drag(at(40, 60), at(600, 500));
    await j.key("Escape");
    let v = await j.eval(look);
    j.ok(!v.ring, "no focus frame around the board after a shortcut");

    // a note: the text is centered while it is written, a click into it places the caret, long text gets smaller
    await j.key("n");
    await j.click(at(160, 200));
    await writing();
    await j.type("Short");
    v = await j.eval(look);
    j.ok(v.at.padding > 50, `the text stays in the middle of the note while writing (${v.at.padding} px from the top)`);
    await j.click(at(160, 200));
    v = await j.eval(look);
    j.ok(v.writing, "a click into the text does not end writing");
    await j.key("End");
    await j.type(" note that grows into a long one, with far more words than a note of this size can ever hold in the usual size of its letters, so they get smaller");
    v = await j.eval(look);
    j.ok(v.at.size < 20, `long text gets smaller (${v.at.size} px)`);
    const before = v.at;
    await j.eval(() => document.querySelector(".of-board__stage").dispatchEvent(new WheelEvent("wheel", { deltaY: 40, deltaX: 0, bubbles: true, cancelable: true })));
    await j.until((y) => Math.abs(document.querySelector(".of-board__editor").getBoundingClientRect().top - (y - 40)) < 2, "text field follows the board", 3000, before.y);
    await j.eval(() => document.querySelector(".of-board__stage").dispatchEvent(new WheelEvent("wheel", { deltaY: -40, deltaX: 0, bubbles: true, cancelable: true })));
    await j.shot("note");
    await j.key("Escape");

    // text: the click that ends it does not begin another
    await j.key("t");
    await j.click(at(700, 100));
    await writing();
    await j.type("Workshop");
    await j.click(at(900, 420));
    v = await j.eval(look);
    j.equal([v.tool, v.writing, v.texts], ["select", false, ["Workshop"]], "one text, then the selection tool");

    // a frame is selected: a click on the note in it picks the note
    await j.eval(() => {
      const app = window.openfini;
      app.officeUI.select(Object.values(app.doc.office.model.elements).filter((e) => e.type === "frame").map((e) => e.id));
    });
    await j.click(at(160, 200));
    v = await j.eval(look);
    j.equal(v.selected, ["sticky"], "the note inside the selected frame");

    // an arrow from empty space in the frame to a rectangle keeps its start
    await j.key("Escape");
    await j.key("r");
    await j.drag(at(700, 200), at(860, 300));
    await j.key("Escape");
    await j.key("a");
    await j.drag(at(330, 420), at(710, 250));
    v = await j.eval(look);
    j.equal(v.arrows, [{ x: 270, start: null, end: "rect", inFrame: true }], "arrow starts where it was drawn");

    // Escape during a drag puts the thing back
    const note = v.notes[0];
    await j.s("Input.dispatchMouseEvent", { type: "mousePressed", ...at(160, 200), button: "left", clickCount: 1 });
    await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", ...at(300, 260), button: "left", buttons: 1 });
    await j.key("Escape");
    await j.s("Input.dispatchMouseEvent", { type: "mouseReleased", ...at(300, 260), button: "left", clickCount: 1 });
    v = await j.eval(look);
    j.equal(v.notes[0], note, "Escape takes the drag back");
    await j.shot("board");

    // beside an open panel the style controls are still in the bar
    await j.eval(() => window.openfini.officeUI.showSidebar("properties"));
    await j.until(() => document.querySelector(".of-board").clientWidth < 1100, "side panel");
    await j.until(() => document.querySelector('.of-board .of-tk-ribbon > [data-group="style"]')?.offsetWidth > 0, "style controls in the bar");
    await j.shot("panel");
  },
}];

// Markdown that a model writes becomes real content in every Office app; pasted Markdown is offered, never forced.
import { installState, officeFixture } from "./lib.mjs";

const blocks = () => {
  const m = window.openfini.doc.office.model;
  return m.blocks.map((b) => (b.type === "paragraph" ? `${b.style}${b.list ? `/${b.list.kind}` : ""}: ${b.runs.map((r) => r.text ?? `<${r.type}>`).join("")}` : b.type));
};

export const journeys = [{
  name: "office-ai-text",
  options: { studio: "office", lang: "en" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    const tool = (name, input) => j.eval((n, i) => window.jt.tool(n, i), name, input);

    await tool("office_insert_blocks", { markdown: "```markdown\n## Goals\\n\\nWe want **growth**[^1].\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | *2* |\n\n[^1]: Source\n```" });
    let list = await j.eval(blocks);
    j.ok(list.includes("Heading2: Goals") && list.includes("Normal: We want growth<footnote>.") && list.includes("List/bullet: one") && list.includes("table"), `Markdown: ${JSON.stringify(list)}`);
    await tool("office_insert_blocks", { blocks: [{ type: "heading", level: 1, text: "# **Plan**" }, { type: "paragraph", text: "## Costs\n\nRent and *staff*" }, { type: "bullet", text: "- red\n- blue" }] });
    list = await j.eval(blocks);
    j.ok(["Heading1: Plan", "Heading2: Costs", "Normal: Rent and staff", "List/bullet: red", "List/bullet: blue"].every((x) => list.includes(x)), `blocks: ${JSON.stringify(list)}`);
    await tool("office_replace_text", { find: "Rent and staff", replace: "Rent is **high**.\n\n1. pay\n2. move" });
    list = await j.eval(blocks);
    j.ok(["Normal: Rent is high.", "List/number: pay", "List/number: move"].every((x) => list.includes(x)), `replace: ${JSON.stringify(list)}`);
    await tool("office_replace_text", { find: "high", replace: "**very** high in C#" });
    j.ok((await j.eval(blocks)).includes("Normal: Rent is very high in C#."), "a part of a line");
    await j.shot("document");

    // by hand: the text stays, the message formats it
    await j.eval(() => {
      const ed = window.openfini.officeUI.editor;
      const i = ed.model.blocks.length - 1;
      ed.setSelection({ anchor: { path: [i], offset: 0 }, focus: { path: [i], offset: 0 } });
      const dt = new DataTransfer();
      dt.setData("text/plain", "## Pasted\n\n**Bold** words");
      ed.flow.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    j.ok((await j.eval(blocks)).some((x) => x.includes("## Pasted")), "pasted as typed");
    await j.until(() => [...document.querySelectorAll("sl-alert")].some((a) => a.textContent.includes("Markdown")), "the offer");
    await j.shot("offer");
    await j.eval(() => [...document.querySelectorAll("sl-alert button, sl-alert sl-button")].find((b) => b.textContent.trim() === "Format it").click());
    await j.until(() => window.openfini.doc.office.model.blocks.some((b) => b.style === "Heading2" && b.runs[0]?.text === "Pasted"), "the formatted text");
    list = await j.eval(blocks);
    j.ok(!list.some((x) => x.includes("##")) && list.includes("Normal: Bold words") && list.includes("List/bullet: blue"), `no marks are left, the line below stays: ${JSON.stringify(list)}`);

    await j.eval(officeFixture, "slides");
    await tool("slides_add_slide", { title: "**Market**", body: "- **Goal:** sales\n  - online\n- costs" });
    const el = await j.eval(() => window.openfini.doc.office.model.slides.at(-1).elements.map((e) => ({ ph: e.ph, text: e.text, levels: e.levels, spans: e.spans })));
    j.equal(el.find((e) => e.ph === "title").text, "Market", "slide title");
    const body = el.find((e) => e.ph === "body");
    j.equal([body.text, body.levels, body.spans], ["Goal: sales\nonline\ncosts", [0, 1], [{ start: 0, end: 5, bold: true }]], "slide body");

    await j.eval(officeFixture, "sheet");
    await tool("sheet_write_range", { start: "H1", values: [["**Total**", "=2*3*4", "a*b*c"]] });
    const cells = await j.eval(() => {
      const c = window.openfini.doc.office.model.sheets[0].cells;
      return { h: c.H1, i: c.I1, j: c.J1 };
    });
    j.ok(/Total/.test(JSON.stringify(cells.h)) && !/\*/.test(JSON.stringify(cells.h)) && cells.h.s?.b && JSON.stringify(cells.i).includes("2*3*4") && JSON.stringify(cells.j).includes("a*b*c"), `cells: ${JSON.stringify(cells)}`);

    await j.eval(officeFixture, "board");
    const note = await tool("board_add_sticky", { text: "## Idea\\n- fast\\n- **cheap**", x: 0, y: 0 });
    j.ok(note, "sticky note");
    j.ok(await j.eval(() => Object.values(window.openfini.doc.office.model.elements).some((e) => e.text === "Idea\n• fast\n• cheap")), "the note shows no marks");
  },
}];

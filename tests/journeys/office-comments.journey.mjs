// Comments in Document, Spreadsheet and Presentation: written with the keyboard, seen at their place and in the panel,
// answered, resolved, and still there after the document went through a Word, Excel or PowerPoint file.
import { installState, officeFixture } from "./lib.mjs";

const KINDS = { document: "docx", sheet: "xlsx", slides: "pptx" };

/** Puts text or a selection into the fresh document. */
async function prepare(kind) {
  const app = window.openfini;
  const ui = app.officeUI;
  if (kind === "document") {
    const M = await import("/src/engine/office/model.js");
    const { commitOffice } = await import("/src/core/office.js");
    commitOffice(app.doc, "Text", { ...app.doc.office.model, blocks: [M.para("First line"), M.para("The quick brown fox")] });
    await window.jt.quiet();
    ui.editor.setSelection({ anchor: { path: [1], offset: 4 }, focus: { path: [1], offset: 15 } });
    ui.editor.el.querySelector("[contenteditable]")?.focus?.();
  } else if (kind === "sheet") {
    ui.goTo("B3");
    ui.scroller.focus();
  } else {
    ui.select([ui.slide.elements[0].id]);
    ui.stage.focus();
  }
  await window.jt.quiet();
}

const look = () => {
  const app = window.openfini;
  const pin = document.querySelector(".of-cmarks .of-cpin");
  const r = pin?.getBoundingClientRect();
  const side = document.querySelector(".of-suite__comments");
  const s = side?.getBoundingClientRect();
  return {
    pin: r ? [Math.round(r.left), Math.round(r.top)] : null,
    marks: document.querySelectorAll(".of-cmarks .of-chl").length,
    side: !!s?.width,
    rows: [...document.querySelectorAll(".of-suite__comments .of-cpanel__row")].map((x) => x.querySelector(".of-cpanel__where")?.textContent.split("\n")[0]),
    overlap: !!(r && s && r.right > s.left && r.left < s.right),
    popover: document.querySelector(".of-cpop")?.getAttribute("aria-label") || null,
    threads: app.doc.comments.map((t) => ({ item: t.anchor.item, resolved: !!t.resolved, messages: t.messages.map((m) => m.text) })),
  };
};
const until = async (j, ok, what) => {
  let v;
  for (let i = 0; i < 40; i++) {
    v = await j.eval(look);
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${what}: ${JSON.stringify(v)}`);
};

export const journeys = Object.entries(KINDS).map(([kind, format]) => ({
  name: `office-comments-${kind}`,
  options: { studio: "office", lang: "de" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, kind);
    await j.eval(prepare, kind);
    j.equal((await j.eval(look)).side, false, "no panel without comments");

    await j.key("Ctrl+Alt+M");
    await until(j, (v) => v.popover, "the comment field opens");
    await j.type("Bitte prüfen");
    await j.key("Ctrl+Enter");
    const one = await until(j, (v) => v.pin && v.side && v.rows.length === 1 && !v.overlap, "mark and panel side by side");
    j.equal(one.threads[0].messages, ["Bitte prüfen"], "comment");
    if (kind === "document") j.ok(one.marks > 0, "the text is highlighted");
    await j.shot("comment");

    if (kind === "sheet") {
      await j.eval(() => window.openfini.officeUI.insert("row"));
      const moved = await until(j, (v) => /!B4$/.test(v.threads[0].item), "the comment moves with its cell");
      j.ok(moved.pin[1] > one.pin[1], "and so does its mark");
    }

    // the keyboard way back to the comment, and an answer
    await j.key("Mod+Alt+PageDown");
    await until(j, (v) => v.popover && !!v.pin, "the thread opens");
    await j.type("Erledigt");
    await j.key("Enter");
    await until(j, (v) => v.threads[0].messages.length === 2, "the answer");
    j.equal(await j.eval(() => document.querySelector(".of-cpop textarea[data-role=reply]").value), "", "the reply field is empty again");
    await j.shot("thread");
    await j.key("Escape");

    // through a file of the other office programs
    const back = await j.eval(async (fmt) => {
      const app = window.openfini;
      const { renderOfficeFile } = await import("/src/office/services/export.js");
      const { openOfficeFile } = await import("/src/ui/office/open.js");
      const out = await renderOfficeFile(app.doc, fmt);
      await openOfficeFile(app, { name: `back.${fmt}`, bytes: out.bytes });
      return app.doc.name;
    }, format);
    j.equal(back, "back", "opened");
    const again = await until(j, (v) => v.pin && v.side && v.rows.length === 1, "mark and panel in the opened file");
    j.equal(again.threads[0].messages, ["Bitte prüfen", "Erledigt"], "messages");

    // resolved: the panel leaves again
    await j.eval(() => [...document.querySelectorAll(".of-suite__comments .of-cpanel__tools button")][0].click());
    const done = await until(j, (v) => !v.side && !v.pin, "nothing left to show");
    j.equal(done.threads[0].resolved, true, "resolved");
    await j.eval(() => window.openfini.run("comments.panel"));
    await until(j, (v) => v.side, "the panel opens on request");
  },
}));

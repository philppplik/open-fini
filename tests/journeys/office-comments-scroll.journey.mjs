// Comments stay on their text while a long document scrolls: in every frame, at any zoom, after resizing and in a
// narrow window. The drift is the distance between a pin (highlight, open card) and its line, compared with standing still.
import { installState, officeFixture } from "./lib.mjs";

async function fill(count) {
  const app = window.openfini;
  const M = await import("/src/engine/office/model.js");
  const { commitOffice } = await import("/src/core/office.js");
  const words = "The quick brown fox jumps over the lazy dog and writes a long report about it. ";
  commitOffice(app.doc, "Text", { ...app.doc.office.model, blocks: Array.from({ length: 600 }, (_, i) => M.para(`${i + 1}. ${words.repeat(3)}`)) });
  await window.jt.quiet();
  const { getComments } = await import("/src/ui/collab/comments-host.js");
  const host = getComments(app);
  for (let i = 0; i < count; i++) {
    const p = Math.floor((i * 600) / count);
    host.addThread(app.doc, { kind: "text", path: JSON.stringify([p]), from: 4, to: 24, quote: "text" }, `Comment ${i + 1}`);
  }
  await new Promise((r) => setTimeout(r, 700));
}

/** Scrolls for 90 frames and returns how far pins, highlights and the open card moved away from their lines. */
async function scrollAndMeasure(card) {
  const ui = window.openfini.officeUI;
  const sc = ui.scroller;
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  sc.scrollTop = 0;
  await new Promise((r) => setTimeout(r, 600));
  const near = (el) => el.getBoundingClientRect().top > 220 && el.getBoundingClientRect().top < 700;
  const pin = [...document.querySelectorAll(".of-cmarks .of-cpin")].find(near);
  const mark = [...document.querySelectorAll(".of-cmarks .of-chl")].find(near);
  if (card) pin.click();
  await new Promise((r) => setTimeout(r, 300));
  const line = ui.editor.flow.querySelector('[data-bi="0"]');
  const top = (el) => el?.getBoundingClientRect().top ?? NaN;
  const watch = { pin, mark, ...(card ? { card: document.querySelector(".of-cpop") } : {}) };
  const rest = Object.fromEntries(Object.entries(watch).map(([k, el]) => [k, top(el) - top(line)]));
  const drift = { pin: 0, mark: 0, card: 0 };
  const times = [];
  let last = performance.now();
  for (let i = 0; i < 90; i++) {
    sc.scrollTop += 9;
    await frame(); // the scroll event and its handlers ran before this callback's frame is painted
    await new Promise((r) => {
      const c = new MessageChannel();
      c.port1.onmessage = r;
      c.port2.postMessage(0);
    }); // after the paint
    for (const [k, el] of Object.entries(watch)) drift[k] = Math.max(drift[k], el?.isConnected ? Math.abs(top(el) - top(line) - rest[k]) : 9999);
    const now = performance.now();
    times.push(now - last);
    last = now;
  }
  times.sort((a, b) => a - b);
  for (const k in drift) drift[k] = Math.round(drift[k] * 10) / 10;
  document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); // closes the card
  return { drift, median: Math.round(times[45] * 10) / 10, p95: Math.round(times[85] * 10) / 10 };
}

/** Distance between each visible pin and its own line. */
const misplaced = () => {
  const app = window.openfini;
  const ed = app.officeUI.editor;
  const view = app.officeUI.scroller.getBoundingClientRect();
  const out = [];
  let seen = 0;
  for (const pin of document.querySelectorAll(".of-cmarks .of-cpin")) {
    const r = pin.getBoundingClientRect();
    if (r.top < view.top || r.bottom > view.bottom) continue;
    seen++;
    const th = app.doc.comments.find((x) => x.id === pin.dataset.thread);
    const line = ed.paraEl(JSON.parse(th.anchor.path)).getBoundingClientRect();
    if (r.bottom < line.top - 2 || r.top > line.top + 30 || r.right > view.right + 1) out.push([th.anchor.path, Math.round(r.top - line.top), Math.round(r.right - view.right)]);
  }
  return { seen, out };
};

export const journeys = [{
  name: "office-comments-scroll",
  options: { studio: "office", lang: "en" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "document");
    await j.eval(fill, 200);
    const wrong = [];
    const check = async (what, card = false) => {
      const r = await j.eval(scrollAndMeasure, card);
      if (process.env.JOURNEY_NUMBERS) console.log(`${what}: ${JSON.stringify(r)}`);
      if (Math.max(...Object.values(r.drift)) > 1) wrong.push(`${what}, moved against the page: ${JSON.stringify(r)}`);
      const m = await j.eval(misplaced);
      if (!m.seen || m.out.length) wrong.push(`${what}, pins away from their lines: ${JSON.stringify(m).slice(0, 300)}`);
    };
    await check("100 %");
    await check("with an open card", true);
    await j.eval(() => window.openfini.officeUI.editor.setZoom(0.6));
    await check("60 %");
    await j.eval(() => window.openfini.officeUI.editor.setZoom(1.5));
    await check("150 %");
    await j.eval(() => window.openfini.officeUI.editor.setZoom(1));
    await j.s("Emulation.setDeviceMetricsOverride", { width: 640, height: 700, deviceScaleFactor: 1, mobile: false });
    await check("narrow window", true);
    await j.shot("narrow");
    if (wrong.length) throw new Error(wrong.join("\n  "));
  },
}, {
  name: "code-comments-scroll",
  options: { studio: "code", lang: "en" },
  async run(j) {
    await installState(j);
    await j.run("file.newBlank.code");
    await j.until(() => !!window.openfini.codeUI?.editors?.view, "the code editor");
    const drift = await j.eval(async () => {
      const app = window.openfini;
      const { view, active } = app.codeUI.editors;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: Array.from({ length: 400 }, (_, i) => `<p>${i + 1}</p>`).join("\n") } });
      const { getComments } = await import("/src/ui/collab/comments-host.js");
      for (const line of [4, 14, 24, 34]) getComments(app).addThread(app.doc, { kind: "line", path: active, line, to: line, quote: `<p>${line}</p>` }, `Line ${line}`);
      await new Promise((r) => setTimeout(r, 900));
      let worst = 0;
      let seen = 0;
      for (let i = 0; i < 40; i++) {
        view.scrollDOM.scrollTop += 9;
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
        for (const pin of document.querySelectorAll(".of-cmarks .of-cpin")) {
          const line = app.doc.comments.find((x) => x.id === pin.dataset.thread).anchor.line;
          const at = view.coordsAtPos(view.state.doc.line(line).from);
          if (at) (seen++, (worst = Math.max(worst, Math.abs(pin.getBoundingClientRect().top - at.top))));
        }
      }
      return { seen, worst };
    });
    j.ok(drift.seen > 20 && drift.worst < 30, `pins stay at their lines: ${JSON.stringify(drift)}`);
    await j.shot("code");
  },
}];

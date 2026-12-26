// Editing a real presentation stays fluent: 20 slides with large pictures, charts, tables and shapes. Measured are the
// time the main thread works for one change and for a change of slide, how much is built again, and, in recorded
// frames, that a picture never disappears for a moment.
import { installState, officeFixture } from "./lib.mjs";

/** 20 slides; every slide has a picture at the same place, in a color of its own. */
async function deck20() {
  const app = window.openfini;
  const M = await import("/src/office/slides/model.js");
  const { commitOffice } = await import("/src/core/office.js");
  const colors = ["#d01040", "#1060d0", "#0a8f3c", "#b05a00", "#7a20c0", "#008a9a", "#c0208a", "#5a7a00"];
  let d = app.doc.office.model;
  const media = [];
  for (const [i, color] of colors.entries()) {
    const c = new OffscreenCanvas(2400, 1600);
    const x = c.getContext("2d");
    x.fillStyle = color;
    x.fillRect(0, 0, 2400, 1600);
    // fine detail around the middle, so that the file is as heavy to decode as a photo
    for (let k = 0; k < 6000; k++) {
      x.fillStyle = `hsl(${(k * 37) % 360} 60% 50%)`;
      x.fillRect((k * 7919) % 2400, ((k * 104729) % 500) + (k % 2) * 1100, 30, 14);
    }
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: "image/jpeg", quality: 0.9 })).arrayBuffer());
    const m = M.addMedia(d, { bytes, mime: "image/jpeg", name: `photo-${i}.jpg`, w: 2400, h: 1600 });
    d = m.deck;
    media.push(m.id);
  }
  const chart = { type: "column", title: "Visitors", data: { categories: ["May", "June", "July", "August"], series: [{ name: "Coffee", values: [18, 26, 41, 44] }, { name: "Breakfast", values: [4, 8, 13, 15] }] } };
  const slides = Array.from({ length: 20 }, (_, i) => ({
    ...M.makeSlide(d, "title-only", { title: `Slide number ${i + 1}` }), ord: undefined,
    elements: [
      ...M.makeSlide(d, "title-only", { title: `Slide number ${i + 1}` }).elements,
      { id: `pic${i}`, type: "image", media: media[i % media.length], x: 60, y: 150, w: 420, h: 280 },
      { id: `box${i}`, type: "shape", shape: "roundRect", x: 520, y: 440, w: 200, h: 70, fill: d.theme.accent, text: "A label", style: { size: 18, align: "center", valign: "middle", color: "#ffffff" } },
      i % 2 ? { id: `data${i}`, type: "chart", x: 520, y: 150, w: 380, h: 270, chart }
        : { id: `data${i}`, type: "table", x: 520, y: 150, w: 380, h: 270, rows: Array.from({ length: 6 }, (_r, r) => ["Product", "Price", "Amount", "Sum"].map((c, n) => (r ? String(r * (n + 1)) : c))), style: { size: 14 } },
    ].map((e) => ({ ...e, z: undefined })),
  }));
  commitOffice(app.doc, "Deck", M.normalizeDeck({ ...d, slides }));
  const v = app.officeUI;
  v.goTo(v.deck.slides[0].id);
  await new Promise((r) => setTimeout(r, 1500));
}

/** Runs changes and changes of slide; the milliseconds are the work of the main thread, layout included. */
async function measure() {
  const v = window.openfini.officeUI;
  const M = await import("/src/office/slides/model.js");
  const median = (a) => +[...a].sort((x, y) => x - y)[a.length >> 1].toFixed(1);
  const long = [];
  const po = new PerformanceObserver((l) => long.push(...l.getEntries().map((e) => Math.round(e.duration))));
  po.observe({ entryTypes: ["longtask"] });
  const built = { stage: 0, thumbs: 0 };
  const mo = new MutationObserver((l) => {
    for (const m of l) {
      const where = v.stage.contains(m.target) ? "stage" : v.thumbs.contains(m.target) ? "thumbs" : null;
      // a node that only moved is the same picture still
      if (where) for (const n of m.addedNodes) if (n.nodeType === 1) built[where] += n.matches(".of-sl-el") ? 1 : n.querySelectorAll(".of-sl-el").length;
    }
  });
  mo.observe(v.stage, { childList: true, subtree: true });
  mo.observe(v.thumbs, { childList: true, subtree: true });
  const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  const run = async (n, fn, pause) => {
    built.stage = built.thumbs = 0;
    const ms = [];
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      fn(i);
      void v.stage.offsetWidth;
      ms.push(performance.now() - t0);
      await frame();
      await new Promise((r) => setTimeout(r, pause));
    }
    await frame();
    return { ms: median(ms), max: +Math.max(...ms).toFixed(1), stage: Math.round(built.stage / n), thumbs: Math.round(built.thumbs / n) };
  };
  const i = M.slideIndex(v.deck, v.cur);
  const edit = await run(12, (k) => v.commit("Move", M.updateElements(v.deck, v.cur, [`box${i}`], { x: 520 + k })), 60);
  const text = await run(12, (k) => v.commit("Text", M.updateElements(v.deck, v.cur, [`box${i}`], { text: `A label ${k}` })), 60);
  const other = await run(8, (k) => v.commit("Assistant", M.updateElements(v.deck, v.deck.slides[10 + k].id, [`box${10 + k}`], { text: `New ${k}` })), 60);
  const change = await run(12, (k) => v.goTo(v.deck.slides[(k * 3 + 1) % 20].id), 120);
  v.goTo(v.deck.slides[0].id);
  po.disconnect();
  mo.disconnect();
  return { edit, text, other, change, long: long.length, longest: Math.max(0, ...long) };
}

/** Records what the screen shows while `act` runs and returns the color in the middle of the picture, frame by frame. */
async function record(j, act) {
  const frames = [];
  let on = true;
  j.page.on((method, p) => {
    if (method !== "Page.screencastFrame" || !on) return;
    frames.push(p.data);
    j.s("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
  });
  const at = await j.eval(() => {
    const r = window.openfini.officeUI.canvas.querySelector('[data-id^="pic"]').getBoundingClientRect();
    return [(r.left + r.width / 2) / innerWidth, (r.top + r.height / 2) / innerHeight];
  });
  await j.s("Page.startScreencast", { format: "png", everyNthFrame: 1, maxWidth: 640, maxHeight: 400 });
  await act();
  await new Promise((r) => setTimeout(r, 300));
  on = false;
  await j.s("Page.stopScreencast");
  const colors = [];
  for (const f of frames) {
    colors.push(await j.eval(async (data, x, y) => {
      const b = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const c = new OffscreenCanvas(1, 1).getContext("2d");
      c.drawImage(b, Math.round(x * b.width), Math.round(y * b.height), 1, 1, 0, 0, 1, 1);
      return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
    }, f, ...at));
  }
  return colors;
}
const SLOWER = process.env.CI ? 3 : 1; // shared build machines
const blank = (colors) => colors.filter((c) => Math.min(...c) > 200).length;

export const journeys = [{
  name: "slides-speed",
  options: { studio: "office" },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "slides");
    await j.eval(deck20);
    // the same work on a busy or slow computer takes longer, so the best of three counts
    let fast, tries = 0;
    do fast = await j.eval(measure);
    while (++tries < 3 && (Math.max(fast.edit.ms, fast.text.ms, fast.other.ms) >= 16 * SLOWER || fast.change.ms >= 100 * SLOWER));
    console.log(`     one change ${fast.edit.ms} ms, text ${fast.text.ms} ms, on another slide ${fast.other.ms} ms, change of slide ${fast.change.ms} ms`);
    for (const k of ["edit", "text", "other"]) j.ok(fast[k].ms < 16 * SLOWER, `one change (${k}) stays under 16 ms, took ${fast[k].ms}`);
    j.ok(fast.change.ms < 100 * SLOWER, `a change of slide stays under 100 ms, took ${fast.change.ms}`);
    j.equal([fast.edit.stage, fast.edit.thumbs], [0, 0], "moving an object builds nothing again");
    j.ok(fast.text.stage <= 1 && fast.text.thumbs <= 1, "new text builds one object again");

    // with the Format panel and its layout suggestions open, too
    await j.run("slides.formatPanel");
    await new Promise((r) => setTimeout(r, 1500));
    let open;
    tries = 0;
    do open = await j.eval(measure);
    while (++tries < 3 && open.edit.ms >= 16 * SLOWER);
    console.log(`     Format panel open: one change ${open.edit.ms} ms, change of slide ${open.change.ms} ms`);
    j.ok(open.edit.ms < 16 * SLOWER, `one change with the Format panel open stays under 16 ms, took ${open.edit.ms}`);
    j.ok(open.change.ms < 100 * SLOWER, `a change of slide with the panel open stays under 100 ms, took ${open.change.ms}`);
    await j.run("slides.formatPanel");

    // a picture keeps its node, or shows its small copy until the large one is decoded
    const kept = await j.eval(async () => {
      const v = window.openfini.officeUI;
      const M = await import("/src/office/slides/model.js");
      const img = () => v.canvas.querySelector("img.of-sl-img");
      const a = img(), all = [];
      v.commit("Text", M.updateElements(v.deck, v.cur, ["box0"], { text: "Again" }));
      all.push(img() === a);
      v.commit("Resize", M.updateElements(v.deck, v.cur, ["pic0"], { w: 400 }));
      all.push(img() === a);
      v.editText("box0");
      v.finishEditing();
      all.push(img() === a);
      const covered = [];
      for (const n of [3, 11, 6, 0]) {
        v.goTo(v.deck.slides[n].id);
        covered.push(!!img().style.backgroundImage || "ready" in img().dataset);
      }
      return { all, covered };
    });
    j.equal(kept, { all: [true, true, true], covered: [true, true, true, true] }, "no picture is decoded again, none starts empty");

    // a picture as the background fills the slide and goes with it
    j.equal(await j.eval(async () => {
      const v = window.openfini.officeUI;
      const M = await import("/src/office/slides/model.js");
      v.commit("Background", M.updateSlide(v.deck, v.deck.slides[1].id, { background: { media: Object.keys(v.deck.media)[0] } }));
      const seen = [];
      for (const n of [1, 0]) {
        v.goTo(v.deck.slides[n].id);
        const css = getComputedStyle(v.canvas);
        seen.push(css.backgroundImage.includes("blob:"), css.backgroundSize.split(", ").every((x) => x === "100% 100%"));
      }
      return seen;
    }), [true, true, false, true], "the background picture");

    const edits = await record(j, () => j.eval(async () => {
      const v = window.openfini.officeUI;
      const M = await import("/src/office/slides/model.js");
      for (let k = 0; k < 10; k++) {
        v.commit("Move", M.updateElements(v.deck, v.cur, ["box0"], { x: 520 + 8 * k }));
        await new Promise((r) => setTimeout(r, 60));
      }
    }));
    const switches = await record(j, () => j.eval(async () => {
      const v = window.openfini.officeUI;
      for (let k = 0; k < 12; k++) {
        v.goTo(v.deck.slides[(k * 7 + 5) % 20].id);
        await new Promise((r) => setTimeout(r, 120));
      }
    }));
    j.ok(edits.length > 3 && switches.length > 5, "frames were recorded");
    j.equal([blank(edits), blank(switches)], [0, 0], "no recorded frame without the picture");
    await j.shot("end");
  },
}];

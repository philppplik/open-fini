// The export dialog of the Pixel studio: goals, settings, the preview that is the file, and every window size.
import { picture, openExport, ready, sum, nav } from "./export-lib.mjs";
import { installState } from "./lib.mjs";

const PRESETS = [{ name: "Shop pictures", settings: { format: "jpeg", quality: 75, sizeMode: "width", width: 900 } }, { name: "Newsletter header", settings: { format: "png", sizes: "1x, 2x" } }];
const pictures = [];
for (const theme of ["light", "dark"]) {
  for (const [size, width, height] of [["1280", 1280, 800], ["1024", 1024, 700], ["720", 720, 800], ["390", 390, 844]]) {
    pictures.push({
      name: `export-look-${size}-${theme}`,
      timeout: 120000,
      options: { studio: "pixel", theme, view: { width, height }, prefs: { exportPresets: PRESETS } },
      async run(j) {
        await picture(j);
        await openExport(j);
        await j.eval(() => new Promise((r) => setTimeout(r, 1500)));
        await j.shot("web");
        // nothing sticks out of the window, nothing is cut off sideways
        const faults = () => j.eval(() => {
          const root = document.querySelector(".of-exp");
          const out = [];
          for (const e of root.querySelectorAll("button, sl-select, sl-input, sl-range, .of-num, h2, p, small, strong")) {
            if (!e.getClientRects().length || e.closest(".of-set__status") || e.classList.contains("of-exp__name")) continue;
            const r = e.getBoundingClientRect();
            if (r.left < -1 || r.right > innerWidth + 1) out.push(`${e.localName}.${e.className} ${e.textContent.trim().slice(0, 30)}`);
          }
          for (const s of [".of-exp__options", ".of-set__tabs", ".of-exp__foot"]) { const e = root.querySelector(s); if (e.scrollWidth > e.clientWidth + 1) out.push(`${s} scrolls sideways`); }
          return out;
        });
        j.equal(await faults(), [], "the goal");
        if (width <= 720) {
          await j.click(".of-exp .of-set__back");
          await j.shot("list");
          j.equal(await faults(), [], "the list");
        }
        await nav(j, "page:size");
        await ready(j);
        await j.shot("size");
        j.equal(await faults(), [], "the page Size");
      },
    });
  }
}

/** The bytes of the first saved file against those the preview shows on its label and in the size below. */
const saved = (j) => j.eval(() => window.exported.map((f) => ({ name: f.name, size: f.bytes.length, head: [...f.bytes.slice(0, 12)] })));
const choose = async (j, key, value) => {
  await j.eval(async (k, v) => {
    const el = document.querySelector(`.of-exp__row[data-key="${k}"] sl-select`);
    el.value = v;
    el.dispatchEvent(new CustomEvent("sl-change"));
  }, key, value);
  await j.eval(() => new Promise((r) => setTimeout(r, 400)));
  await ready(j);
};

/** The German texts are longer: nothing is cut off or sticks out, on every goal and page. */
const german = [1280, 390].map((width) => ({
  name: `export-german-${width}`,
  timeout: 150000,
  options: { studio: "pixel", lang: "de", view: { width, height: width === 390 ? 844 : 800, mobile: width === 390 } },
  async run(j) {
    await picture(j, { width: 1200, holes: true });
    await openExport(j);
    if (width === 1280) await nav(j, "more-goals");
    const ids = await j.eval(() => [...document.querySelectorAll('.of-set__tab[data-nav^="goal:"], .of-set__tab[data-nav^="page:"]')].map((b) => b.dataset.nav));
    j.ok(ids.length >= 8, `only ${ids}`);
    for (const id of ids) {
      if (width === 390) await j.click(".of-exp__options .of-set__back");
      await nav(j, id);
      await ready(j);
      const bad = await j.eval(() => {
        const root = document.querySelector(".of-exp");
        const box = root.getBoundingClientRect();
        const out = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push("the page scrolls sideways");
        for (const e of root.querySelectorAll("button, h2, h3, p, small, label, .of-exp__row, .of-exp__note")) {
          if (!e.offsetParent) continue;
          const r = e.getBoundingClientRect();
          if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`sticks out: ${e.textContent.slice(0, 40)}`);
          if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== "visible") out.push(`cut off: ${e.textContent.slice(0, 40)}`);
        }
        return out;
      });
      await j.shot(id.replace(":", "-"));
      j.equal(bad, [], `${id} at ${width}`);
    }
  },
}));

export const journeys = [
  ...pictures,
  ...german,
  {
    name: "export-pixel-flow",
    timeout: 120000,
    options: { studio: "pixel", view: { width: 1280, height: 800 } },
    async run(j) {
      await installState(j);
      await picture(j, { width: 1800 });
      // 1. what is shown is what is saved: the preview's bytes are taken as they are
      await openExport(j);
      await j.eval(async () => {
        // the file is the same as one made without any preview, except for nothing
        window.fresh = await (await import("/src/core/export-run.js")).renderExport(window.openfini, { format: "webp", quality: 82, sizeMode: "width", width: 1600, keepSmall: true, metadata: false });
      });
      const tag = await j.eval(() => [...document.querySelectorAll(".of-exp__tag")].map((x) => x.textContent));
      j.equal(tag[0], "Original · 1,800 × 1,200", "the label of the original");
      const label = await sum(j);
      // 2. the same goal as last time: open, Export
      await j.click(".of-exp__go");
      await j.until(() => window.exported.length === 1, "the file");
      const same = await j.eval(() => { const [a, b] = [window.exported[0].bytes, window.fresh.files[0].bytes]; return a.length === b.length && a.every((v, i) => v === b[i]); });
      j.ok(same, "the saved file is not the one a plain export makes");
      j.ok(label.endsWith(`${Math.round((await saved(j))[0].size / 1024)} KB`), `the size below said ${label}`);
      // 3. another goal: open, goal, Export; the choice is remembered for this document
      await openExport(j);
      await nav(j, "goal:print");
      await ready(j);
      await j.click(".of-exp__go");
      await j.until(() => window.exported.length === 2, "the file for print");
      j.equal((await saved(j))[1].name, "hibiscus-valley.tif", "the file for print");
      await openExport(j);
      j.equal(await j.eval(() => document.querySelector('.of-set__tab[aria-current="page"]').dataset.nav), "goal:print", "the last goal is open");
      // 4. a change marks its page and can be taken back
      await nav(j, "goal:web");
      await ready(j);
      await nav(j, "page:color");
      await choose(j, "colorMode", "gray");
      j.ok(await j.eval(() => !!document.querySelector('[data-nav="page:color"] .of-exp__dot')), "no mark at the changed page");
      j.ok(await j.eval(() => !!document.querySelector('[data-nav="goal:web"] b sl-icon')), "the goal keeps its check mark");
      const gray = await j.eval(() => { const c = document.querySelector(".of-exp__b"); const d = c.getContext("2d").getImageData(300, 300, 1, 1).data; return Math.abs(d[0] - d[1]) < 6 && Math.abs(d[1] - d[2]) < 6; });
      j.ok(gray, "the preview does not show the change");
      await j.click("text=Back to the goal");
      await ready(j);
      j.ok(await j.eval(() => !document.querySelector(".of-exp__dot")), "the mark stays after Back to the goal");
      // a button that is pressed while the preview finishes still gets its click
      const b = await j.eval(() => { const r = document.querySelector('[data-nav="page:size"]').getBoundingClientRect(); return [r.x + 20, r.y + 10]; });
      await j.eval(async ([x, y]) => {
        const at = () => document.elementFromPoint(x, y).closest("button");
        const down = at();
        down.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        document.querySelector('.of-exp__row[data-key="background"] sl-select').value = "white";
        document.querySelector('.of-exp__row[data-key="background"] sl-select').dispatchEvent(new CustomEvent("sl-change"));
        await new Promise((r) => setTimeout(r, 1500));
        window.kept = at() === down;
        at().dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      }, b);
      j.ok(await j.eval(() => window.kept), "the pressed button was replaced before its click");
      await j.click("text=Back to the goal");
      await ready(j);
      // 5. the search knows other words
      await j.key("Mod+f");
      await j.type("exif");
      await j.shot("search");
      await j.key("Enter");
      j.equal(await j.eval(() => document.querySelector('.of-set__tab[aria-current="page"]').dataset.nav), "page:info", "the page of the setting");
      // 6. keyboard: arrows in the list, Mod+Enter exports, Escape closes
      await j.eval(() => document.querySelector('.of-set__tab[aria-current="page"]').focus());
      await j.key("Home");
      await j.key("ArrowDown");
      await j.key("Enter");
      j.equal(await j.eval(() => document.querySelector('.of-set__tab[aria-current="page"]').dataset.nav), "goal:instagram", "chosen by keyboard");
      await ready(j);
      await j.key("Mod+Enter");
      await j.until(() => window.exported.length === 3, "the file for Instagram");
      const jpg = await j.eval(async () => { const f = window.exported[2]; const b = await createImageBitmap(new Blob([f.bytes])); return [f.name, b.width, b.height]; });
      j.equal(jpg, ["hibiscus-valley.jpg", 1080, 720], "the file for Instagram");
      // the assistant's tool makes the same picture for the same goal
      const tool = await j.eval(async () => {
        const list = await window.jt.tool("list_export_options", { goal: "instagram" });
        const r = await window.jt.tool("export_document", { goal: "instagram" });
        const [a, b] = [window.exported[2].bytes, window.exported.pop().bytes];
        return { goals: list.goals.map((g) => g.id), format: list.format, r, same: a.length === b.length && a.every((v, i) => v === b[i]) };
      });
      j.ok(tool.same && tool.format === "jpeg" && tool.goals.includes("print") && tool.r.files === 1, JSON.stringify(tool));
      await openExport(j);
      await j.key("Escape");
      await j.until(() => !document.querySelector("sl-dialog.of-exportframe"), "Escape to close");
      j.equal((await saved(j)).length, 3, "closing saves nothing");
    },
  },
  {
    name: "export-pixel-more",
    timeout: 120000,
    options: { studio: "pixel", view: { width: 1280, height: 800 }, prefs: { exportLast: { pixel: { format: "png", scale: 0.5, metadata: false } }, exportPresets: [{ name: "Shop", settings: { format: "jpeg", quality: 60 } }] } },
    async run(j) {
      await picture(j, { width: 900, holes: true });
      // settings of an older version open as the person's own
      await openExport(j);
      j.equal(await j.eval(() => [document.querySelector('.of-set__tab[aria-current="page"]').dataset.nav, document.querySelector(".of-exp__name").textContent]), ["page:format", "hibiscus-valley.png"], "the old settings");
      // see-through parts: said, and repaired with one click
      await nav(j, "goal:instagram");
      await ready(j);
      await j.shot("holes");
      j.ok(await j.eval(() => /turn white in JPEG/.test(document.querySelector(".of-exp__notes").textContent)), "nothing says that see-through parts turn white");
      await j.click("text=Use PNG");
      await j.eval(() => new Promise((r) => setTimeout(r, 400)));
      await ready(j);
      j.equal(await j.eval(() => document.querySelector(".of-exp__name").textContent), "hibiscus-valley.png", "the repaired format");
      j.ok(await j.eval(() => !/turn white/.test(document.querySelector(".of-exp__notes").textContent)), "the note stays after the repair");
      // presets: chosen, renamed, deleted; the settings stay
      await nav(j, "preset:Shop");
      await ready(j);
      await j.shot("preset");
      await j.click("text=Delete", { within: ".of-exp__actions" });
      await j.until(() => [...document.querySelectorAll("sl-dialog[open]")].length === 2, "the question");
      await j.eval(() => [...document.querySelectorAll('sl-dialog[open] sl-button[variant="danger"]')].pop().click());
      await j.until(() => window.openfini.prefs.exportPresets.length === 0, "the preset to go");
      await ready(j);
      j.ok(await j.eval(() => document.querySelector(".of-exp__name").textContent.endsWith(".jpg")), "the settings of a deleted preset are lost");
      // several files: paged through, counted, measured
      await nav(j, "more-goals");
      await nav(j, "goal:icon");
      await ready(j);
      await j.shot("icon");
      await j.click('.of-exp__formats [data-format="png"]');
      await j.eval(() => new Promise((r) => setTimeout(r, 400)));
      await j.until(() => /^8 files · [\d.]+ [KM]B$/.test(document.querySelector(".of-exp__sum strong").textContent), "eight measured files", 30000);
      j.equal(await j.eval(() => document.querySelector(".of-exp__page").textContent), "1 of 8", "the pager");
      await j.shot("icons");
      const text = await sum(j);
      await j.click(".of-exp__go");
      await j.until(() => window.exported.length === 1, "the ZIP");
      const zip = await j.eval(async () => { const { unzipSync } = await import("/vendor/fflate/fflate.js"); const z = unzipSync(window.exported[0].bytes); return { names: Object.keys(z).sort(), size: Object.values(z).reduce((a, b) => a + b.length, 0) }; });
      j.equal(zip.names.length, 8, "files in the ZIP");
      j.ok(text.includes(` ${Math.round(zip.size / 1024)} KB`) || text.includes((zip.size / 1048576).toFixed(1)), `the size said ${text}, the files have ${zip.size}`);
      // the other studios keep the common dialog
      await j.eval(() => { window.openfini.setStudio("vector"); window.openfini.run("file.export"); });
      await j.until(() => document.querySelector("sl-dialog.of-exportdialog[open]"), "the common dialog in Vector");
    },
  },
  {
    name: "export-pixel-formats",
    timeout: 180000,
    options: { studio: "pixel", view: { width: 1280, height: 800 } },
    async run(j) {
      await picture(j, { width: 1200 });
      await openExport(j, "png");
      const ids = await j.eval(() => [...document.querySelectorAll(".of-exp__formats button")].map((b) => b.dataset.format));
      j.equal(ids, ["png", "jpeg", "webp", "tiff", "ico", "svg", "pdf", "psd", "ora"], "the formats");
      for (const id of ids) {
        await j.click(`.of-exp__formats [data-format="${id}"]`);
        await j.eval(() => new Promise((r) => setTimeout(r, 400)));
        await ready(j);
        const r = await j.eval(() => {
          const c = document.querySelector(".of-exp__b");
          const d = c?.getContext("2d").getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data;
          return { file: document.querySelector(".of-exp__name").textContent, sum: document.querySelector(".of-exp__sum strong").textContent, message: document.querySelector(".of-exp__message").hidden, alpha: d?.[3], side: c?.width, label: c?.getAttribute("aria-label") };
        });
        j.ok(r.message && (r.alpha > 0 || id === "ico") && /1 file · [\d.]+ [KM]B$/.test(r.sum), `${id}: ${JSON.stringify(r)}`);
        await j.shot(id);
        if (id === "psd") {
          const notes = (bg) => j.eval(async (c) => { const { doc, page } = window.openfini; doc.tx("Color", () => { page.bg = c; }); await new Promise((r) => setTimeout(r, 500)); }, bg).then(() => ready(j)).then(() => j.eval(() => document.querySelector(".of-exp__notes").textContent));
          j.ok(!(await notes(null)).includes("page color"), "a note about a page color that is not there");
          j.ok((await notes("#ffcc00")).includes("The page color is not part of a PSD"), "nothing says that a PSD leaves out the page color");
          await notes(null);
        }
      }
      // CMYK looks like the picture, not like a formula
      await j.click('.of-exp__formats [data-format="tiff"]');
      await nav(j, "page:color");
      await choose(j, "colorMode", "cmyk");
      await j.shot("cmyk");
    },
  },
];

/** Runs only when asked for (EXPORT_BIG=1): it needs about 1.5 GB of memory. */
if (process.env.EXPORT_BIG) journeys.push({
  name: "export-big",
  timeout: 400000,
  options: { studio: "pixel", view: { width: 1280, height: 800 } },
  async run(j) {
    await picture(j, { width: 12288 }); // 12288 × 8192 = 100.7 megapixels
    const heap = () => j.eval(() => { let n = 0; for (const c of document.querySelectorAll("canvas")) n += c.width * c.height * 4; return Math.round(n / 1e6); });
    const before = await heap();
    // the longest time in which the page does not answer
    await j.eval(() => { window.gap = 0; let last = performance.now(); window.beat = setInterval(() => { const n = performance.now(); window.gap = Math.max(window.gap, n - last); last = n; }, 20); });
    const t0 = Date.now();
    await openExport(j, "png");
    j.ok(await j.eval(() => /smaller version/.test(document.querySelector(".of-exp__notes").textContent)), "nothing says that this is a smaller version");
    const about = await sum(j);
    j.ok(/^1 file · about /.test(about), `the size said ${about}`);
    console.log(`first preview ${Date.now() - t0} ms, longest pause ${await j.eval(() => Math.round(window.gap))} ms, ${about}`);
    await j.shot("small");
    // the whole file, stopped
    await j.eval(() => (window.gap = 0));
    await j.click("text=Make the real file");
    await j.until(() => !document.querySelector(".of-exp__busy").hidden, "the busy sign", 60000);
    await j.shot("busy");
    const t1 = Date.now();
    await j.click("text=Stop");
    await j.until(() => /was stopped/.test(document.querySelector(".of-exp__notes").textContent), "the stop", 60000);
    console.log(`stopped after ${Date.now() - t1} ms, longest pause ${await j.eval(() => Math.round(window.gap))} ms`);
    await j.click("text=Show again");
    await ready(j, 120000);
    const t2 = Date.now();
    await j.eval(() => (window.gap = 0));
    await j.click("text=Make the real file");
    await j.until(() => /^1 file · [\d.,]+ MB$/.test(document.querySelector(".of-exp__sum strong").textContent), "the whole file", 240000);
    console.log(`whole file ${Date.now() - t2} ms, longest pause ${await j.eval(() => Math.round(window.gap))} ms, ${await sum(j)}`);
    await j.shot("real");
    await j.click(".of-exp__go");
    await j.until(() => window.exported.length === 1, "the file", 240000);
    const size = await j.eval(async () => { const b = await createImageBitmap(new Blob([window.exported[0].bytes])); const r = [b.width, b.height, window.exported[0].bytes.length]; b.close(); return r; });
    const said = Number(/about ([\d.]+) MB/.exec(about)[1]) * 1048576;
    j.ok(said > size[2] * 0.7 && said < size[2] * 1.4, `the estimate was ${about}, the file has ${size[2]} bytes`);
    j.equal(size.slice(0, 2), [12288, 8192], "the exported picture");
    const after = await heap();
    console.log(`canvas memory before ${before} MB, after ${after} MB`);
    j.ok(after <= before + 1, `canvases of the dialog are still there: ${before} MB before, ${after} MB after`);
  },
});

// The Office apps in small windows and in German (longer labels): nothing may be cut off, out of reach or in two rows.
import { installState, officeFixture } from "./lib.mjs";

const KINDS = ["document", "sheet", "slides", "board"];
const options = { studio: "office", lang: "de" };
const resize = async (j, width, height) => {
  await j.s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await j.eval(() => new Promise((r) => setTimeout(r, 150))); // ResizeObserver and the frame after it
  await j.settle();
};

/** What is wrong with the window right now: header, toolbars and controls outside of it. */
function pageProblems() {
  const out = [];
  const W = document.documentElement.clientWidth;
  const header = document.querySelector(".of-header");
  if (header.scrollWidth > header.clientWidth + 1) out.push(`the header is ${header.scrollWidth - header.clientWidth} px too wide`);
  for (const bar of document.querySelectorAll(".of-officearea .of-tk-ribbon")) {
    if (!bar.offsetParent) continue;
    if (bar.scrollWidth > bar.clientWidth + 1) out.push(`the toolbar is ${bar.scrollWidth - bar.clientWidth} px too wide`);
    if (bar.offsetHeight > 48) out.push(`the toolbar is ${bar.offsetHeight} px high`);
    for (const b of bar.querySelectorAll(".of-tk-btn")) if (b.offsetParent && b.offsetHeight && b.scrollHeight > b.clientHeight + 3) out.push(`“${b.ariaLabel || b.textContent}” is higher than its button`);
  }
  for (const el of document.querySelectorAll(".of-header button, .of-officearea button, .of-officearea select")) {
    const r = el.getBoundingClientRect();
    if (!r.width || getComputedStyle(el).visibility === "hidden" || el.closest(".of-tk-ribbon__overflow, .of-tk-tabs, [role=tablist], .of-sheet__tabs")) continue;
    if (r.right > W + 1 || r.left < -1) out.push(`“${(el.ariaLabel || el.textContent).trim().slice(0, 40)}” is outside the window`);
  }
  return out;
}

/** Runs a command and measures the dialog it opens; null when it opens none. */
async function pageDialog(id) {
  const app = window.openfini;
  for (const d of document.querySelectorAll("sl-dialog")) d.remove();
  Promise.resolve(app.run(id)).catch(() => {});
  let dlg = null;
  for (let i = 0; i < 24 && !dlg; i++) {
    await new Promise((r) => setTimeout(r, 25));
    dlg = document.querySelector("sl-dialog[open]");
  }
  if (!dlg) return null;
  await dlg.updateComplete;
  await new Promise((r) => setTimeout(r, 60));
  const out = [];
  const panel = dlg.shadowRoot.querySelector('[part="panel"]').getBoundingClientRect();
  const body = dlg.shadowRoot.querySelector('[part="body"]');
  if (panel.top < -1 || panel.bottom > innerHeight + 1 || panel.left < -1 || panel.right > innerWidth + 1) out.push(`the dialog (${Math.round(panel.width)} × ${Math.round(panel.height)}) does not fit into the window`);
  if (body.scrollWidth > body.clientWidth + 2) out.push(`its content is ${body.scrollWidth - body.clientWidth} px too wide`);
  for (const b of dlg.querySelectorAll('[slot="footer"] sl-button')) {
    const r = b.getBoundingClientRect();
    if (r.width && (r.right > panel.right + 1 || r.left < panel.left - 1 || r.bottom > innerHeight + 1)) out.push(`the button “${b.textContent.trim()}” is outside`);
  }
  const title = dlg.label;
  dlg.remove();
  return { title, out };
}

export const journeys = [
  ...KINDS.map((kind) => ({
    name: `office-fits-${kind}`,
    options,
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, kind);
      const bad = [];
      for (const [w, h] of [[1280, 800], [1024, 700], [800, 600], [560, 640]]) {
        await resize(j, w, h);
        await j.shot(`${w}`);
        for (const p of await j.eval(pageProblems)) bad.push(`${w}: ${p}`);
        if (kind === "document") {
          const cut = await j.eval(() => {
            const area = document.querySelector(".of-office__scroll");
            return Math.round(area.getBoundingClientRect().left - area.scrollLeft - document.querySelector(".of-oed__pages").getBoundingClientRect().left);
          });
          if (cut > 0) bad.push(`${w}: ${cut} px of the page cannot be scrolled into view`);
        }
      }
      j.equal(bad, [], "problems");
    },
  })),
  ...KINDS.map((kind) => ({
    name: `office-dialogs-${kind}`,
    options,
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, kind);
      await resize(j, 640, 480);
      const ids = await j.eval(async (k) => {
        const { paletteEntries } = await import("/src/ui/command-palette.js");
        const own = { document: "office", sheet: "sheet", slides: "slides", board: "board" }[k];
        return paletteEntries(window.openfini).filter((e) => e.id.startsWith(`${own}.`) && /…$/.test(e.label)).map((e) => e.id);
      }, kind);
      const bad = [];
      let seen = 0;
      for (const id of ids) {
        const r = await j.eval(pageDialog, id);
        if (!r) continue;
        seen++;
        for (const p of r.out) bad.push(`${id} (${r.title}): ${p}`);
      }
      j.ok(seen > 0, "the app has dialogs");
      j.equal(bad, [], "problems");
    },
  })),
  {
    name: "office-palette-opens",
    options,
    async run(j) {
      await installState(j);
      for (const kind of KINDS) {
        await j.eval(officeFixture, kind);
        const ids = await j.eval(async () => (await import("/src/ui/command-palette.js")).paletteEntries(window.openfini).map((e) => e.id));
        j.ok(ids.length > 40, `the palette of ${kind} lists commands`);
        j.equal(ids.filter((id) => /^(layer|doc|pixel|shape)\./.test(id)), [], `${kind} offers no commands for hidden pages`);
        j.equal(ids.includes("office.bold"), kind === "document", `the word processor's commands belong to it (${kind})`);
      }
    },
  },
  {
    name: "office-sheet-local-numbers",
    options,
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "sheet");
      for (const text of ["3,5", "1.234,50", "1,500", "50 %", "28.10.2026", "Text, mehr", "=SUMME(A1:A3;1,5)", "=WENN(A1>3,4;WAHR;FALSCH)"]) {
        await j.key("F2");
        await j.type(text);
        await j.key("Enter");
      }
      const cells = () => j.eval(() => Object.values(window.openfini.doc.office.model.sheets[0].cells).map((c) => c.v ?? `=${c.f}`));
      const stored = [3.5, 1234.5, 1.5, 0.5, 46323, "Text, mehr", "=SUM(A1:A3,1.5)", "=IF(A1>3.4,TRUE,FALSE)"];
      j.equal(await cells(), stored, "stored values");
      const bar = (a1) => j.eval((ref) => {
        const v = window.openfini.officeUI;
        v.goTo(ref);
        return [v.bar.input.value, v.live.textContent];
      }, a1);
      j.equal(await bar("A1"), ["3,5", "A1: 3,5"], "a number");
      j.equal(await bar("A5"), ["28.10.2026", "A5: 28.10.2026"], "a date");
      j.equal(await bar("A7"), ["=SUMME(A1:A3;1,5)", "A7: 1241 (=SUMME(A1:A3;1,5))"], "a formula");
      // open and close the editor of every cell: nothing may change
      for (let r = 1; r <= stored.length; r++) {
        await bar(`A${r}`);
        await j.key("F2");
        await j.key("Enter");
      }
      j.equal(await cells(), stored, "stored values after editing without a change");
      await j.eval(() => window.openfini.setPref("sheetLanguage", "en"));
      await j.settle();
      j.equal((await bar("A7"))[0], "=SUM(A1:A3,1.5)", "with English notation");
      await j.eval(() => window.openfini.setPref("sheetLanguage", "auto"));
      await bar("A1:B3");
      await j.eval(() => window.openfini.officeUI.chartDialog());
      await j.until(() => !!document.querySelector("sl-dialog[open]"), "the chart dialog");
      await j.eval(() => document.querySelector("sl-dialog[open] sl-button[variant=primary]").click());
      await j.settle();
      await j.shot("sheet");
    },
  },
  {
    name: "office-document-in-german",
    options,
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "document");
      j.equal(await j.eval(() => window.openfini.doc.name), "Unbenanntes Dokument", "the name of a new document");
      const english = await j.eval(() => {
        const text = [...document.querySelectorAll(".of-office button, .of-office select:not([aria-label=Design]) option, .of-office input, .of-office select, .of-oside__panel *, .of-status__mid, .of-status__left")]
          .flatMap((el) => [el.childElementCount ? "" : el.textContent, el.getAttribute("aria-label"), el.getAttribute("placeholder")]).filter(Boolean);
        return [...new Set(text)].filter((s) => /\b(Bold|Heading|Page|Print|Style|Align|Insert|words?|Show|Find|Replace|Theme|Font|the|and)\b/.test(s));
      });
      j.equal(english, [], "English texts");
    },
  },
];

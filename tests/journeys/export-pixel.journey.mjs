// The export dialog of the Pixel studio: goals, settings, the preview that is the file, and every window size.
import { picture, openExport, ready, sum, nav } from "./export-lib.mjs";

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
export const journeys = pictures;
void sum;

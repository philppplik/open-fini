// Light and dark mode: every text of the panels stands out from its background, and no icon is missing.
import { installState, officeFixture, pageDesignFixture } from "./lib.mjs";
import { codeProject } from "./code.journey.mjs";

/** Visible texts with a contrast below 3:1 and icons without a picture, as "ratio text (class)". */
export const unreadable = () => {
  const rgba = (c) => {
    const srgb = /color\(srgb ([^)]+)\)/.exec(c);
    const n = (srgb ? srgb[1] : /\(([^)]+)\)/.exec(c)?.[1] || "").split(/[ ,/]+/).filter(Boolean).map(Number);
    return n.length < 3 ? null : [...n.slice(0, 3).map((v) => (srgb ? v * 255 : v)), n[3] ?? 1];
  };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = (c) => [0.2126, 0.7152, 0.0722].reduce((sum, k, i) => sum + k * (c[i] / 255 <= 0.03928 ? c[i] / 255 / 12.92 : ((c[i] / 255 + 0.055) / 1.055) ** 2.4), 0);
  const up = (e) => e.assignedSlot || e.parentElement || e.getRootNode().host || null;
  const found = new Set();
  for (const e of document.querySelectorAll(".of-layout *, sl-dialog[open] *")) {
    const box = e.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || e.closest(".cm-editor, .of-oed__flow, [disabled], .is-disabled") || !e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    if (e.localName === "sl-icon") {
      if (!e.shadowRoot?.querySelector("svg")?.childElementCount) found.add(`no icon ${e.name || e.src}`);
      continue;
    }
    const text = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").trim();
    if (!text || e.localName === "option") continue;
    const layers = [];
    let alpha = 1;
    let picture = false;
    for (let n = e; n; n = up(n)) {
      const cs = getComputedStyle(n);
      alpha *= +cs.opacity;
      picture ||= cs.backgroundImage !== "none";
      const bg = rgba(cs.backgroundColor);
      if (bg?.[3]) layers.unshift(bg);
      if (picture || bg?.[3] >= 0.99) break;
    }
    const fg = rgba(getComputedStyle(e).color);
    if (picture || !fg) continue;
    const back = layers.reduce((b, layer) => over(layer, b), [255, 255, 255, 1]);
    const [hi, lo] = [lum(over([...fg.slice(0, 3), fg[3] * alpha], back)), lum(back)].sort((a, b) => b - a);
    const ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < 3) found.add(`${ratio.toFixed(2)} ${text.slice(0, 40)} (${e.className})`);
  }
  return [...found];
};

const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const PAGE = '<!doctype html>\n<html><head><title>T</title></head><body>\n<h1 class="x">Hello</h1>\n</body></html>\n';

const areas = {
  drawing: {
    studio: "vector",
    make: (j) => j.eval(pageDesignFixture, "vector"),
    // the icon of a layer has the color of the layer, which may be the color of the panel
    also: async (j) => j.ok(await j.eval(() => getComputedStyle(document.querySelector(".of-thumb.icon sl-icon")).filter.startsWith("drop-shadow")), "layer icons have an outline"),
  },
  code: {
    studio: "code",
    tabs: ["Navigator", "Settings", "Add"],
    async make(j) {
      await j.eval(codeProject, { "index.html": PAGE, "main.js": "const a = (;\n" });
      await j.eval(settle, 1000);
      await j.eval(() => window.ws.selectElement(window.ws.model.html("index.html").elements.find((e) => e.tag === "h1").id));
    },
  },
  scene: { studio: "scene", make: (j) => j.eval(officeFixture, "scene") },
  slides: { studio: "office", make: (j) => j.eval(officeFixture, "slides") },
  proto: { studio: "proto", make: (j) => j.eval(officeFixture, "proto"), also: async (j) => j.ok(await j.eval(() => ((c) => parseFloat(c.marginLeft) + parseFloat(c.paddingLeft))(getComputedStyle(document.querySelector(".of-proto-design__sec + .of-proto-design__note")))) >= 8, "the hint keeps a distance to the edge") },
  vibe: {
    studio: "vibe",
    make: (j) => j.eval(settle, 1500),
    also: async (j) => j.equal(await j.eval(() => [...document.querySelectorAll(".of-vside__body")].map((e) => getComputedStyle(e).backgroundColor)).then((l) => l.filter((c) => c !== "rgba(0, 0, 0, 0)")), [], "panels have one background from top to bottom"),
  },
};

export const journeys = Object.entries(areas).flatMap(([name, area]) => ["light", "dark"].map((theme) => ({
  name: `appearance-${name}-${theme}`,
  options: { studio: area.studio, theme, prefs: { labsProto: true } },
  async run(j) {
    await installState(j);
    await area.make(j);
    await j.eval(settle, 400);
    j.equal(await j.eval(unreadable), [], "unreadable at first");
    if (area.also) await area.also(j);
    for (const tab of area.tabs || []) {
      await j.click(`text=${tab}`);
      await j.eval(settle, 400);
      j.equal(await j.eval(unreadable), [], `unreadable in ${tab}`);
    }
  },
})));

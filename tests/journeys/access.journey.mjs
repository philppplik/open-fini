// Every studio, light and dark: controls have a name a screen reader can say, and text is readable (WCAG 2.1 AA:
// 4.5:1, large text and icons 3:1). Looks at what is on screen after opening the studio with something selected.
import { installState, officeFixture } from "./lib.mjs";

/** Runs in the page. Returns { names: [...], contrast: [...] } of what is wrong. */
function audit() {
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true });
  };
  const where = (el) => {
    const id = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${typeof e.className === "string" && e.className ? `.${e.className.trim().split(/\s+/).slice(0, 2).join(".")}` : ""}`;
    return `${el.parentElement ? `${id(el.parentElement)} > ` : ""}${id(el)}`;
  };
  const textOf = (id) => id.split(/\s+/).map((x) => document.getElementById(x)?.textContent || "").join(" ").trim();
  const name = (el) => {
    // Shoelace: what counts is the control in its shadow root
    const inner = el.shadowRoot && !el.matches("sl-button, sl-icon-button, sl-switch, sl-checkbox");
    const own = (inner ? el.shadowRoot.querySelector("input, button")?.getAttribute("aria-label") : el.getAttribute("aria-label")) || textOf(el.getAttribute("aria-labelledby") || "") || el.getAttribute("title") || el.label || "";
    const labels = [...(el.labels || [])].map((l) => l.textContent).join(" ");
    const content = /^(INPUT|SELECT|TEXTAREA|SL-INPUT|SL-SELECT|SL-RANGE|SL-COLOR-PICKER)$/.test(el.tagName) ? el.getAttribute("placeholder") || "" : `${el.textContent} ${[...el.querySelectorAll("[aria-label],[alt],[label]")].map((x) => x.getAttribute("aria-label") || x.getAttribute("alt") || x.getAttribute("label")).join(" ")}`;
    return `${own}${labels}${content}`.trim();
  };
  const names = new Set();
  for (const el of document.querySelectorAll("button, a[href], input:not([type=hidden]), select, textarea, sl-input, sl-select, sl-switch, sl-checkbox, sl-range, sl-color-picker, sl-icon-button, sl-button, [role=button], [role=slider], [role=tab], [role=menuitem], [role=spinbutton], [role=textbox], canvas[tabindex]")) {
    if (el.closest("[aria-hidden=true], sl-input, sl-select") && !el.matches("sl-input, sl-select")) continue;
    if (shown(el) && !name(el)) names.add(where(el));
  }

  const rgba = (() => {
    const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const seen = new Map();
    return (v) => {
      if (!seen.has(v)) {
        c.clearRect(0, 0, 1, 1);
        c.fillStyle = v;
        c.fillRect(0, 0, 1, 1);
        const d = c.getImageData(0, 0, 1, 1).data;
        seen.set(v, [d[0], d[1], d[2], d[3] / 255]);
      }
      return seen.get(v);
    };
  })();
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
  const lum = (c) => c.slice(0, 3).map((v) => ((v /= 255), v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const parent = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host || null;
  const backdrop = (el) => {
    const layers = [];
    for (let e = el; e; e = parent(e)) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== "none") return null; // pictures and gradients are not judged
      const c = rgba(s.backgroundColor);
      if (c[3]) layers.push(c);
      if (c[3] === 1) break;
    }
    return layers.reverse().reduce((under, c) => over(c, under), [255, 255, 255, 1]);
  };
  const contrast = new Set();
  const judge = (el, need) => {
    if (!shown(el) || el.closest("[disabled], [aria-disabled=true], [aria-hidden=true], .of-tt, .is-disabled")) return;
    let opacity = 1;
    for (let e = el; e; e = parent(e)) opacity *= Number(getComputedStyle(e).opacity);
    const bg = backdrop(el);
    if (!bg) return;
    const color = rgba(getComputedStyle(el).color);
    const fg = over([...color.slice(0, 3), color[3] * opacity], bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < need) contrast.add(`${ratio.toFixed(2)} < ${need} ${where(el)} "${(el.textContent || el.getAttribute("name") || "").trim().slice(0, 24)}"`);
  };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const done = new Set();
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    if (!walk.currentNode.data.trim() || done.has(el) || el.closest("script, style, svg, select, .of-oed__pages, .of-ob__page")) continue;
    done.add(el);
    const s = getComputedStyle(el);
    const px = parseFloat(s.fontSize);
    judge(el, px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5);
  }
  for (const el of document.querySelectorAll("button sl-icon, sl-icon-button")) judge(el, 3);
  return { names: [...names], contrast: [...contrast] };
}

/** The panels show their fields only for a selection; Pixel also gets selected pixels (the pill with Deselect). */
async function selectSomething(studio) {
  const app = window.openfini;
  if (/^(vector|pixel|layout)$/.test(studio)) await window.jt.tool("add_shape", { type: "rect", x: 60, y: 60, w: 200, h: 120, fill: "#cc3355" });
  if (/^(vector|pixel|layout)$/.test(studio)) await app.run("edit.selectAll");
  if (studio === "pixel") await app.run("select.all");
  await window.jt.quiet();
  await window.jt.frames(5);
}

const STUDIOS = ["vector", "pixel", "layout", "code", "vibe", "scene", "proto", "document", "sheet", "slides", "board"];

export const journeys = ["light", "dark"].map((theme) => ({
  name: `access-${theme}`,
  options: { studio: "vector", lang: "en", theme, prefs: { labsProto: true } },
  async run(j) {
    await installState(j);
    const wrong = [];
    for (const studio of STUDIOS) {
      if (/^(document|sheet|slides|board|scene|proto)$/.test(studio)) await j.eval(officeFixture, studio);
      else {
        await j.run(`file.newBlank.${studio}`);
        await j.eval(() => window.jt.quiet());
      }
      await j.eval(selectSomething, studio);
      if (studio === "pixel") await j.shot("pixel-selected");
      const r = await j.eval(audit);
      for (const [kind, list] of Object.entries(r)) wrong.push(...list.map((x) => `${studio} ${kind}: ${x}`));
    }
    if (wrong.length) throw new Error(`controls without a name, or hard to read:\n  ${wrong.join("\n  ")}`);
  },
}));

journeys.push({
  name: "access-keyboard",
  options: { studio: "proto", lang: "en", prefs: { labsProto: true } },
  async run(j) {
    await installState(j);
    await j.eval(officeFixture, "proto");
    await j.eval(async () => {
      const { ctl } = window.openfini.protoUI;
      ctl?.clear?.();
      window.openfini.run("proto.deselect");
    });
    const enter = () => j.eval(() => document.querySelector(".of-proto [role=application], .of-proto [tabindex='0']").focus());
    const inside = () => j.eval(() => ({ canvas: document.activeElement?.getAttribute("aria-label") === "Design canvas", selected: window.openfini.protoUI.selection.length }));
    // Tab: the first layer, ... the last one, then the next control
    await enter();
    j.ok((await inside()).canvas, "the canvas has the focus");
    await j.key("Tab");
    j.equal(await inside(), { canvas: true, selected: 1 }, "Tab selects the first layer");
    await j.key("Tab", 3);
    j.ok(!(await inside()).canvas, "Tab leaves after the last layer");
    // Shift+Tab the other way
    await enter();
    await j.key("Shift+Tab", 3);
    j.ok(!(await inside()).canvas, "Shift+Tab leaves before the first layer");
    // Escape until nothing is selected, then Tab
    await enter();
    await j.key("Tab");
    await j.key("Escape", 2);
    await j.key("Tab");
    j.ok(!(await inside()).canvas, "Escape, then Tab leaves from anywhere");

    // every workspace studio with panels has the Window menu
    for (const kind of ["document", "sheet", "slides", "board", "scene"]) {
      await j.eval(officeFixture, kind);
await j.click("text=Window", { within: ".of-menubar" });
      await j.until(() => [...document.querySelectorAll(".of-menubar sl-menu-item")].some((x) => x.value === "window.popout" && x.checkVisibility()), `entries in the Window menu of ${kind}`);
      await j.key("Escape");
    }
  },
});

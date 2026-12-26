// The panel with sounds: drum kits and patterns. A click takes one over and plays it, one undo brings the old one back.
//
//   mountLibrary(ws) → { el, destroy }
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { segmented, selectField } from "../../ui/controls.js";
import { KITS, PATTERNS, STYLES, kitPreset } from "../presets/index.js";
import { beatOf } from "./state.js";
import { chooseKit, choosePattern } from "./actions.js";

export function mountLibrary(ws) {
  const beat = beatOf(ws);
  let tab = "patterns";
  let style = "";
  const tabs = segmented([{ value: "patterns", label: N_("Patterns") }, { value: "kits", label: N_("Drum kits") }], tab, (v) => ((tab = v), render()));
  const styles = selectField({ label: N_("Style"), value: "", options: [{ value: "", label: N_("All styles") }, ...STYLES.map((s) => ({ value: s.id, label: s.name }))], onChange: (v) => ((style = v), render()) });
  const list = h("div.of-library__list", { role: "group" });
  const el = h("div.of-library", h("div.of-library__head", tabs.el, styles.el), list);
  let shown = "";
  let items = []; // [{ el, chosen() }]

  const item = (name, about, run, chosen) => {
    const b = h("button.of-library__item", { type: "button", onclick: run }, h("b", name), h("span", about));
    items.push({ el: b, chosen });
    return b;
  };
  const lanesKey = (p) => JSON.stringify(Object.keys(p.lanes).sort().map((n) => [n, p.lanes[n].map((x) => [x[0], x[1]])]));
  const keys = new Map(PATTERNS.map((p) => [p.id, lanesKey(p.pattern)]));

  function render() {
    const next = `${tab}/${style}`;
    if (next !== shown) {
      shown = next;
      items = [];
      styles.el.hidden = tab !== "patterns";
      list.setAttribute("aria-label", tab === "kits" ? t("Drum kits") : t("Patterns"));
      if (tab === "kits") list.replaceChildren(...KITS.map((k) => item(t(k.name), t(k.about), () => chooseKit(ws, k), () => beat.kit()?.preset === kitPreset(k))));
      else
        list.replaceChildren(
          ...STYLES.filter((s) => !style || s.id === style).flatMap((s) => [
            h("h4", t(s.name)),
            ...PATTERNS.filter((p) => p.style === s.id).map((p) => item(t(p.name), `${p.bpm} BPM`, () => choosePattern(ws, p), (now) => now === keys.get(p.id))),
          ]),
        );
      list.scrollTop = 0;
    }
    const p = beat.pattern();
    const now = p && lanesKey(p);
    for (const i of items) i.el.setAttribute("aria-pressed", String(!!i.chosen(now)));
  }
  const offs = [ws.on("model", render), ws.on("session", render)];
  render();
  return { el, destroy: () => offs.forEach((off) => off()) };
}

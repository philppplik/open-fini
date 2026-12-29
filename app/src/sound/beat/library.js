// The panel with sounds: drum kits and patterns. A click takes one over and plays it, one undo brings the old one back.
// The small play button only lets it be heard (preview.js).
//
//   mountLibrary(ws) → { el, destroy }
import { h } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { iconButton, segmented, selectField } from "../../ui/controls.js";
import { KITS, PATTERNS, STYLES, kitPreset } from "../presets/index.js";
import { beatOf } from "./state.js";
import { chooseKit, choosePattern } from "./actions.js";
import { mountPreview } from "./preview.js";

export function mountLibrary(ws) {
  const beat = beatOf(ws);
  let tab = "patterns";
  let style = "";
  const tabs = segmented([{ value: "patterns", label: N_("Patterns") }, { value: "kits", label: N_("Drum kits") }], tab, (v) => ((tab = v), render()));
  const styles = selectField({ label: N_("Style"), value: "", options: [{ value: "", label: N_("All styles") }, ...STYLES.map((s) => ({ value: s.id, label: s.name }))], onChange: (v) => ((style = v), render()) });
  const list = h("div.of-library__list", { role: "group" });
  const again = iconButton({ icon: "repeat", label: N_("Repeat the preview"), shortcut: "L", onClick: () => preview.turn() });
  const el = h("div.of-library", h("div.of-library__head", h("div.of-library__top", tabs.el, again), styles.el), list);
  let shown = "";
  let items = []; // [{ id, name, el, listen, chosen() }]
  const preview = mountPreview(ws, () => heard());

  const item = (id, name, about, what, run, chosen) => {
    const b = h("button.of-library__item", { type: "button", onclick: () => (preview.stop(), run()) }, h("b", name), h("span", about));
    const listen = iconButton({ icon: "anim-play", lib: "of", label: t("Listen to {name}", { name }), cls: "of-library__listen", onClick: () => preview.toggle(id, what) });
    listen.tabIndex = -1; // reached with Tab from its row only, so the list does not get twice as long
    items.push({ id, name, el: b, listen, chosen });
    return h("div.of-library__row", b, listen);
  };
  function heard() {
    again.style.visibility = preview.playing ? "" : "hidden"; // only with something to hear; it keeps its place
    again.setAttribute("aria-pressed", String(preview.loop));
    again.classList.toggle("active", preview.loop);
    for (const i of items) {
      const on = preview.playing === i.id;
      i.listen.classList.toggle("active", on);
      i.listen.querySelector("sl-icon").name = on ? "anim-pause" : "anim-play";
      const label = on ? t("Stop the preview") : t("Listen to {name}", { name: i.name });
      i.listen.setAttribute("aria-label", label);
      i.listen.dataset.tip = label;
    }
  }
  const reach = (on) => (e) => {
    const b = e.target.closest(".of-library__row")?.querySelector(".of-library__listen");
    if (b && (on || !b.parentElement.contains(e.relatedTarget))) b.tabIndex = on ? 0 : -1;
  };
  list.addEventListener("focusin", reach(true));
  list.addEventListener("focusout", reach(false));
  const lanesKey = (p) => JSON.stringify(Object.keys(p.lanes).sort().map((n) => [n, p.lanes[n].map((x) => [x[0], x[1]])]));
  const keys = new Map(PATTERNS.map((p) => [p.id, lanesKey(p.pattern)]));

  function render() {
    const next = `${tab}/${style}`;
    if (next !== shown) {
      shown = next;
      items = [];
      styles.el.hidden = tab !== "patterns";
      list.setAttribute("aria-label", tab === "kits" ? t("Drum kits") : t("Patterns"));
      if (tab === "kits") list.replaceChildren(...KITS.map((k) => item(`kit/${k.id}`, t(k.name), t(k.about), { kit: k }, () => chooseKit(ws, k), () => beat.kit()?.preset === kitPreset(k))));
      else
        list.replaceChildren(
          ...STYLES.filter((s) => !style || s.id === style).flatMap((s) => [
            h("h4", t(s.name)),
            ...PATTERNS.filter((p) => p.style === s.id).map((p) => item(`pattern/${p.id}`, t(p.name), `${p.bpm} BPM`, { pattern: p }, () => choosePattern(ws, p), (now) => now === keys.get(p.id))),
          ]),
        );
      list.scrollTop = 0;
      heard();
    }
    const p = beat.pattern();
    const now = p && lanesKey(p);
    for (const i of items) i.el.setAttribute("aria-pressed", String(!!i.chosen(now)));
  }
  const offs = [ws.on("model", render), ws.on("session", render)];
  render();
  return { el, destroy: () => (preview.destroy(), offs.forEach((off) => off())) };
}

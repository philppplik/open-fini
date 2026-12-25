// The pointer of the assistant: it goes to the object, panel or button the assistant is really acting on, with a few words
// (live-view.js moves it). Decoration only: it never touches the mouse, the focus or the selection of the person.
//   const c = createAiCursor()     c.point(x, y, label, over)  window coordinates of the tip; `over`: on a button or panel
//                                  c.tap()  something was done here      c.hide()
//   anchorOf(name) → HTMLElement | null      the visible button or panel of the app that a call is about, when it has no
//                                            place on the canvas
import { h } from "../../core/util.js";

const SVG = '<svg viewBox="0 0 20 22" width="20" height="22"><path d="M2 1.6 17.4 11l-7 1.5-3.6 6.6z" fill="var(--of-accent)" stroke="var(--of-on-accent, #fff)" stroke-width="1.6" stroke-linejoin="round"/></svg>';

const ANCHORS = [
  [/^(set_studio|\w+_to_(scene|slides|sheet|document))$/, ".of-studios .of-studio[aria-pressed=true], .of-studios .of-studio[aria-selected=true]"],
  [/^(new_document|create_website|create_app|\w+_new(_document)?|open_attachment)$/, ".of-doctabs .of-doctab.active, .of-doctabs [aria-selected=true]"],
  [/^undo$/, "[data-cmd='edit.undo']"],
  [/^redo$/, "[data-cmd='edit.redo']"],
];

export function anchorOf(name) {
  const sel = ANCHORS.find(([re]) => re.test(name))?.[1];
  const el = sel && document.querySelector(sel);
  const r = el?.getBoundingClientRect();
  return r?.width && r.height && r.right > 0 && r.left < innerWidth ? el : null;
}

export function createAiCursor() {
  const arrow = h("span.of-aicursor__arrow");
  arrow.innerHTML = SVG;
  const text = h("span.of-aicursor__label");
  const ring = h("span.of-aicursor__ring");
  const el = h("div.of-aicursor", { "aria-hidden": "true" }, ring, arrow, text);
  let at = "";
  return {
    el,
    get shown() {
      return el.isConnected && el.classList.contains("is-in");
    },
    point(x, y, label, over = false) {
      if (!el.isConnected) {
        // it appears in place; only later moves are seen as moves
        el.style.transition = "none";
        document.body.append(el);
      }
      const to = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      if (to !== at) el.style.transform = at = to;
      if (el.style.transition === "none") void el.offsetWidth, (el.style.transition = "");
      if (text.textContent !== label) text.textContent = label;
      el.classList.toggle("is-left", x > innerWidth - 240); // room for the words
      el.classList.toggle("is-over", over);
      el.classList.add("is-in");
    },
    tap() {
      ring.classList.remove("is-on");
      void ring.offsetWidth;
      ring.classList.add("is-on");
    },
    hide() {
      if (!el.isConnected || !el.classList.contains("is-in")) return;
      el.classList.remove("is-in");
      setTimeout(() => !el.classList.contains("is-in") && (el.remove(), (at = "")), 250);
    },
  };
}

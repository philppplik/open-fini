// The place in the status bar that says what the app is busy with (core/activity.js, docs/activity.md): label, bar, time,
// Cancel, and a list when several things run. Loaded a moment after the start or with the first long piece of work.
//   createActivityBar(app, el) → { painted() }      `el`: the empty element in the status bar (ui/statusbar.js)
// The bar of unmeasured work is a transform animation: the browser moves it even while the page itself is blocked.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { activity } from "../core/activity.js";
import { iconEl } from "./toolbox.js";
import { announcer } from "./announce.js";

const LONG = 3000; // ms until the time is shown

/** 0:07, 12:40 */
export const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

function row(open) {
  const fill = h("span.of-busy__fill");
  const bar = h("span.of-busy__bar", { role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100" }, fill);
  const text = h("span.of-busy__text");
  const more = h("span.of-busy__more");
  const words = h(open ? "button.of-busy__open" : "span.of-busy__open", open ? { type: "button", "aria-haspopup": "true" } : {}, text, more);
  const x = h("button.of-busy__x", { type: "button" }, iconEl("x-lg"));
  let item = null;
  x.addEventListener("click", () => item?.cancel?.());
  const set = (el, value) => el.textContent !== value && (el.textContent = value);
  return {
    parts: [bar, words, x],
    words,
    paint(now, others = 0) {
      item = now;
      const { progress: p } = item;
      const ran = Date.now() - item.since;
      bar.classList.toggle("is-open", p === null);
      fill.style.transform = p === null ? "" : `scaleX(${p.toFixed(3)})`;
      bar.setAttribute("aria-label", item.label);
      p === null ? bar.removeAttribute("aria-valuenow") : bar.setAttribute("aria-valuenow", String(Math.round(p * 100)));
      set(text, item.stopping ? t("Stopping…") : item.label);
      set(more, [item.detail, p === null ? "" : `${Math.round(p * 100)} %`, ran >= LONG ? clock(ran) : "", others ? `+${others}` : ""].filter(Boolean).join(" · "));
      x.hidden = !item.cancel;
      x.disabled = item.stopping;
      const label = t("Cancel: {what}", { what: /* i18n-ignore: translated by whoever reports the work */ item.label });
      if (x.title !== label) (x.title = label), x.setAttribute("aria-label", label);
    },
  };
}

export function createActivityBar(app, el) {
  const front = row(true);
  const spoken = h("span.of-sr-only", { role: "status" });
  const say = announcer((s) => (spoken.textContent = s));
  el.append(...front.parts, spoken);
  let list = null; // the open list
  let rows = new Map();
  let timer = 0;
  let clockTimer = 0;

  function paint() {
    clearTimeout(timer);
    timer = 0;
    const all = activity.list;
    const now = all.at(-1); // the newest is what the person has just asked for
    el.hidden = !now;
    el.parentElement?.parentElement?.classList.toggle("is-busy", !!now);
    clearInterval(clockTimer);
    if (!now) {
      close();
      return say("");
    }
    front.paint(now, all.length - 1);
    front.words.title = all.length > 1 ? t("Show everything that is running") : now.label;
    if (list) paintList(all);
    say(now.label);
    clockTimer = setInterval(paint, 1000);
  }
  const schedule = () => (timer ||= setTimeout(paint, 60));

  function paintList(all) {
    for (const [id, r] of rows) if (!all.some((x) => x.id === id)) r.el.remove(), rows.delete(id);
    for (const x of all) {
      let r = rows.get(x.id);
      if (!r) {
        r = row(false);
        r.el = h("li.of-busy", r.parts);
        rows.set(x.id, r);
        list.firstChild.append(r.el);
      }
      r.paint(x);
    }
  }
  const outside = (e) => !list?.contains(e.target) && !front.words.contains(e.target) && close();
  const key = (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    close(true);
  };
  function close(focus = false) {
    front.words.setAttribute("aria-expanded", "false");
    if (!list) return;
    focus ||= list.contains(document.activeElement);
    list.remove();
    list = null;
    rows = new Map();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", key, true);
    if (focus) front.words.focus({ preventScroll: true });
  }
  front.words.addEventListener("click", () => {
    if (list) return close();
    list = h("section.of-busylist", { "aria-label": t("What is running") }, h("ul"));
    front.words.setAttribute("aria-expanded", "true");
    front.words.after(list);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", key, true);
    paint();
  });

  activity.on("change", schedule);
  paint();
  return {
    /** Draws now and resolves after the browser has shown it (or after a moment, in a hidden window). */
    painted() {
      paint();
      return new Promise((done) => {
        setTimeout(done, 250);
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done)));
      });
    },
  };
}

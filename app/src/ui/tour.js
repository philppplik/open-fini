// Coach-mark tour engine: a popover anchored to real UI, a highlight ring, progress dots, keyboard control
// (Left/Right, Esc, Tab stays inside), focus management and ARIA. Steps come from tour-steps.js.
import { h } from "../core/util.js";
import { t, localeTag } from "../i18n/index.js";
import { listStudios } from "../studios/registry.js";
import { TOURS } from "./tour-steps.js";
import { createCoach, visible } from "./coach.js";

let active = null;

/** "Vector, Pixel and Layout": the studios that exist now, in the words of the interface. */
export const studioNames = () => new Intl.ListFormat(localeTag()).format(listStudios().map((s) => t(s.label)));

export const isTourActive = () => !!active;

/** Steps of a tour that apply right now (document state) and whose target is on screen. */
export function applicableSteps(app, key) {
  const tour = TOURS[key];
  if (!tour) return [];
  return tour.steps.filter((s) => (s.when === "doc" ? !!app.doc : s.when === "nodoc" ? !app.doc : true) && visible(document.querySelector(s.target)));
}

/**
 * Starts a tour. Resolves with "done", "skipped" or "never" (the user chose "Don't show again").
 * Only one tour runs at a time; starting another ends the first.
 */
export function startTour(app, key) {
  active?.end("skipped");
  const tour = TOURS[key];
  const steps = applicableSteps(app, key);
  if (!tour || !steps.length) return Promise.resolve("skipped");
  return new Promise((resolve) => {
    let i = 0;
    const previous = document.activeElement;
    const coach = createCoach();
    const { el: pop, live, uid } = coach;
    const title = h("h3.of-coach__title", { id: `${uid}-t` });
    const body = h("p.of-coach__body", { id: `${uid}-b` });
    const count = h("span.of-coach__count");
    const dots = h("div.of-coach__dots", { "aria-hidden": "true" }, steps.map(() => h("i")));
    const back = h("button.of-btn", { type: "button" }, t("Back"));
    const next = h("button.of-btn.of-btn--primary", { type: "button" }, t("Next"));
    const skip = h("button.of-coach__link", { type: "button" }, t("Skip tour"));
    const never = h("button.of-coach__link", { type: "button" }, t("Don't show again"));
    pop.append(
      h("div.of-coach__head", count, dots),
      title, body,
      h("div.of-coach__foot", h("div.of-coach__links", skip, never), h("div.of-coach__nav", back, next)),
    );
    let timer = 0;
    let done = false;

    const target = () => document.querySelector(steps[i].target);

    function place() {
      const el = target();
      if (visible(el)) coach.place(el, steps[i].placement);
    }

    function show(n, dir = 1) {
      // skip steps whose target disappeared meanwhile
      while (n >= 0 && n < steps.length && !visible(document.querySelector(steps[n].target))) n += dir;
      if (n < 0) n = 0;
      if (n >= steps.length) return finish("done");
      i = n;
      const s = steps[i];
      title.textContent = t(s.title);
      body.textContent = t(s.body, { studios: studioNames() });
      count.textContent = t("{tour} · {n} of {total}", { tour: t(tour.title), n: i + 1, total: steps.length });
      [...dots.children].forEach((d, k) => d.classList.toggle("on", k === i));
      back.disabled = i === 0;
      back.hidden = steps.length === 1;
      next.textContent = i === steps.length - 1 ? t("Done") : t("Next");
      live.textContent = t("{title}. Step {n} of {total}.", { title: t(s.title), n: i + 1, total: steps.length });
      place();
      next.focus({ preventScroll: true });
    }

    function finish(result) {
      if (done) return;
      done = true;
      clearInterval(timer);
      document.removeEventListener("keydown", onKey, true);
      removeEventListener("resize", place);
      removeEventListener("scroll", place, true);
      coach.remove();
      active = null;
      if (previous?.isConnected && previous.focus) previous.focus({ preventScroll: true });
      resolve(result);
    }

    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish("skipped");
      } else if (e.key === "ArrowRight" && !e.altKey) {
        e.preventDefault();
        show(i + 1);
      } else if (e.key === "ArrowLeft" && !e.altKey) {
        e.preventDefault();
        show(i - 1, -1);
      } else if (e.key === "Tab") {
        const f = [...pop.querySelectorAll("button:not([disabled]):not([hidden])")];
        if (!f.length) return;
        const at = f.indexOf(document.activeElement);
        const to = e.shiftKey ? f[(at <= 0 ? f.length : at) - 1] : f[(at + 1) % f.length];
        e.preventDefault();
        to.focus();
      }
    }

    next.addEventListener("click", () => show(i + 1));
    back.addEventListener("click", () => show(i - 1, -1));
    skip.addEventListener("click", () => finish("skipped"));
    never.addEventListener("click", () => finish("never"));
    document.addEventListener("keydown", onKey, true);
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    timer = setInterval(place, 400); // layout can change under the tour (panels loading, studios mounting)
    active = { end: finish };
    show(0);
  });
}

/** Ends the running tour, if any. */
export const endTour = () => active?.end("skipped");

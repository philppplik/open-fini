// "Show me" (docs/show-me.md): leads a person through the real interface, one step at a time. The person does every click.
//   startGuide(app, guide) → Promise<"done" | "ended">      guide: guides.js, or stepsGuide() of ask.js
//   endGuide()
//
// Invariants: this file never runs a command, clicks, types or changes a document; the one button that does something ("Do
// it for me") hands the task to Vibe, with its permissions and undo. A step counts when the app says so (step.done), not
// because time went by. When the person does something else, the way is worked out again: ways are never stored.
import { h } from "../../core/util.js";
import { t, tm, N_ } from "../../i18n/index.js";
import { createCoach, visible } from "../coach.js";
import { AiCursor } from "../vibe/ai-cursor.js";
import { endTour } from "../tour.js";
import { AREAS, labelOf, locate } from "./controls.js";

const TICK = 250;
let active = null;
const of = (x, app) => (typeof x === "function" ? x(app) : x);

const pill = () => [...document.querySelectorAll(".of-pills > *")].find(visible)?.getBoundingClientRect() || null;
/** The page on the canvas, as a box of the window; null in studios without one. */
function pageBox(app) {
  const stage = document.querySelector(".cv__stage");
  if (!visible(stage) || !app.page || !app.view?.toScreen) return null;
  const r = stage.getBoundingClientRect();
  const [x, y] = app.view.toScreen(app.page.x || 0, app.page.y || 0);
  const [w, h] = [app.page.w * app.view.zoom, app.page.h * app.view.zoom];
  return { left: r.left + x, top: r.top + y, width: w, height: h, right: r.left + x + w, bottom: r.top + y + h };
}

/** Where the person is: the index of the step to show, or steps.length. Pure, for the tests. */
export function nextStep(steps, i, app, marks, ran) {
  const done = (k) => {
    const s = steps[k];
    if (!s.done) return ran.has(k);
    try {
      return !!s.done(app, marks[k]);
    } catch {
      return false; // the document is gone, a studio is loading
    }
  };
  const at = i;
  while (i < steps.length && done(i)) i++;
  if (i > at) return i;
  const back = steps.findIndex((s, k) => k < i && s.keep && !done(k));
  return back >= 0 ? back : i;
}

/** The sign that a step without `done` was done, by the kind of its control. */
function signOf(id) {
  const [kind, name] = [id.slice(0, id.indexOf(":")), id.slice(id.indexOf(":") + 1)];
  if (kind === "tool") return (app) => app.tool?.id === name;
  if (kind === "studio") return (app) => app.studio === name;
  if (kind === "panel") return (app) => {
    const x = locate(app, id);
    return !!x.el && x.way === null;
  };
  return null;
}

export function startGuide(app, guide) {
  active?.("ended");
  endTour();
  return new Promise((resolve) => {
    const steps = guide.steps.map((s) => (s.look || s.done || typeof s.control === "function" ? s : { ...s, done: signOf(s.control) || undefined }));
    const marks = [];
    const ran = new Set();
    let i = 0;
    let entered = -1;
    let shown = "";
    let over = false;
    let target = null;
    let trips = 0;
    let inMenu = 0; // when the target was last an entry of an open menu
    let busy = null; // the command of this step works: the card waits instead of showing the way again

    const coach = createCoach({ ring: "clear" });
    const pointer = new AiCursor();
    pointer.el.style.zIndex = "6002"; // over open menus and the ring
    const title = h("h3.of-coach__title", { id: `${coach.uid}-t` }, tm(guide.title));
    const body = h("p.of-coach__body", { id: `${coach.uid}-b` });
    const count = h("span.of-coach__count");
    const go = h("button.of-coach__link", { type: "button" }, t("Take me there"));
    const doIt = guide.task !== false && app.prefs.aiEnabled ? h("button.of-coach__link", { type: "button" }, t("Do it for me")) : null;
    const next = h("button.of-btn", { type: "button" }, t("Skip"));
    const back = h("button.of-btn", { type: "button", hidden: true }, t("Back"));
    const end = h("button.of-btn", { type: "button" }, t("End"));
    coach.el.classList.add("is-guide");
    coach.el.append(h("div.of-coach__head", title, count), body, h("div.of-coach__foot", h("div.of-coach__links", go, doIt), h("div.of-coach__nav", back, next, end)));

    const offs = [
      app.on("ran", (id, work) => {
        const s = steps[i];
        if (s && !s.look && of(s.control, app) === `cmd:${id}`) {
          ran.add(i);
          if (typeof work?.then === "function") {
            const mine = (busy = { step: i });
            const settled = () => busy === mine && ((busy = null), tick());
            work.then(settled, settled);
          }
        }
        tick();
      }),
      app.on("selection", () => tick()),
      app.on("tool", () => tick()),
    ];
    // a control without a sign of its own (a button that a model chose): the person has pressed it
    const pressed = (e) => {
      const s = steps[i];
      if (s && !s.done && !s.look && target && e.target instanceof Node && target.contains(e.target) && locate(app, of(s.control, app), s.in).way === null) ran.add(i);
    };
    document.addEventListener("click", pressed, true);

    function say(words, el, step, id, looking = false) {
      const key = `${step}|${words}`;
      if (key !== shown) {
        shown = key;
        body.textContent = words;
        next.hidden = !step;
        next.textContent = looking ? t("Next") : t("Skip");
        next.classList.toggle("of-btn--primary", looking);
        back.hidden = !(looking && steps[step - 2]?.look);
        count.textContent = step && steps.length > 1 ? t("{n} of {total}", { n: step, total: steps.length }) : "";
        coach.live.textContent = step && steps.length > 1 ? `${t("Step {n} of {total}.", { n: step, total: steps.length })} ${words}` : words;
        trips++;
      }
      go.hidden = !el || looking;
      target = el;
      const area = id.startsWith("area:");
      const inside = area && !id.startsWith("area:formula");
      const settle = () => {
        // beside a column of tools the others stay in view
        const bar = el?.closest('[role="toolbar"]')?.getBoundingClientRect();
        coach.place(el, inside ? "center" : bar && bar.height > bar.width ? (bar.left < innerWidth / 2 ? "right" : "left") : "bottom");
        if (inside && el) coach.rest(el.getBoundingClientRect(), [pill(), pageBox(app)]);
      };
      settle();
      if (el !== followed) follow((followed = el), settle);
      const r = el?.getBoundingClientRect();
      if (!r) return pointer.hide();
      const at = area ? [r.left + r.width / 2, r.top + r.height / 2] : [r.left + Math.min(r.width * 0.6, r.width - 4), r.top + r.height * 0.6];
      pointer.look({ stops: [at], place: trips, born: Date.now(), label: "", area: { left: 0, top: 0, width: innerWidth, height: innerHeight, right: innerWidth, bottom: innerHeight }, thinking: false, where: "guide" });
    }

    /** A command does not say what to press; the other steps do. */
    const pick = (id) => (/^(cmd|studio):/.test(id) ? t("Choose “{name}”.", { name: labelOf(app, id) }) : "");

    function tick() {
      if (over) return;
      if (guide.here && !guide.here(app)) {
        const id = of(guide.need.control, app);
        const x = locate(app, id);
        return say([tm(of(guide.need.say, app)), x.way || pick(id)].filter(Boolean).join(" "), x.el, 0, id);
      }
      const now = nextStep(steps, i, app, marks, ran);
      if (now !== i) for (const k of [...ran]) if (k >= now) ran.delete(k);
      i = now;
      if (i >= steps.length) {
        if (!guide.tour) return finished();
        close("done");
        return void import("../tour.js").then((m) => m.startTour(app, guide.tour));
      }
      if (entered !== i) {
        entered = i;
        try {
          marks[i] = steps[i].mark?.(app);
        } catch {
          marks[i] = undefined;
        }
      }
      if (busy?.step === i) return waiting();
      const id = of(steps[i].control, app);
      const x = locate(app, id, steps[i].in);
      // a menu closes a moment before its command starts: do not point at the menu again right away
      if (inMenu && !x.el?.closest("sl-menu") && Date.now() - inMenu < 700) return;
      inMenu = x.el?.closest("sl-menu") ? Date.now() : 0;
      // a comparison shows one after another and says what each is for; how to open it comes last
      if (steps[i].look && !(x.way && steps[i].in)) return say([`${labelOf(app, id)}: ${tm(of(steps[i].say, app))}`, x.way].filter(Boolean).join(" "), x.el, i + 1, id, true);
      // on the way there is only the way; what the step is about comes with the control itself
      say(x.way || [pick(id), tm(of(steps[i].say, app))].filter(Boolean).join(" "), x.el, i + 1, id);
    }

    function waiting() {
      if (shown === "wait") return;
      shown = "wait";
      body.textContent = coach.live.textContent = t("One moment, OpenFini is working on it.");
      go.hidden = true;
      target = null;
      coach.ring.style.cssText = "display:none";
      pointer.hide();
    }

    function finished() {
      stop();
      count.textContent = "";
      title.textContent = t("Done");
      body.textContent = tm(guide.after || N_("Do you want to know something else? Help ▸ Show Me How… answers questions like this one."));
      coach.live.textContent = `${t("Done")}. ${body.textContent}`;
      go.remove();
      doIt?.remove();
      next.remove();
      back.remove();
      end.textContent = t("Close");
      const last = target?.isConnected ? target.getBoundingClientRect() : null;
      coach.ring.style.cssText = "display:none";
      const area = document.querySelector(AREAS.canvas.sel.split(", ").find((s) => visible(document.querySelector(s))) || "body").getBoundingClientRect();
      coach.rest(area, [pill(), last && last.width * last.height < innerWidth * innerHeight * 0.3 ? last : null, pageBox(app)]);
      result = "done";
    }
    let result = "ended";

    let frames = 0;
    let followed = null;
    /** A menu or a panel is still moving when it opens: the ring stays on its target. */
    function follow(el, settle) {
      cancelAnimationFrame(frames);
      const until = Date.now() + 600;
      let was = el && JSON.stringify(el.getBoundingClientRect());
      const look = () => {
        if (over || !el?.isConnected || Date.now() > until) return;
        const now = JSON.stringify(el.getBoundingClientRect());
        if (now !== was) (was = now), settle();
        frames = requestAnimationFrame(look);
      };
      frames = requestAnimationFrame(look);
    }

    /** No more waiting; the card may stay. */
    function stop() {
      over = true;
      clearInterval(timer);
      for (const off of offs) off();
      document.removeEventListener("click", pressed, true);
      pointer.hide();
    }
    function close(r = result) {
      if (!active) return;
      active = null;
      stop();
      document.removeEventListener("keydown", onKey, true);
      coach.remove();
      resolve(r);
    }
    function onKey(e) {
      if (e.key !== "Escape") return;
      // an open menu, list or dialog closes first
      if (document.querySelector("sl-dropdown[open], sl-dialog[open], .of-ctxmenu.open, .of-flyout, .of-palette")) return;
      e.preventDefault();
      e.stopPropagation();
      close();
    }

    go.addEventListener("click", () => {
      const el = target;
      if (!visible(el)) return;
      const f = el.matches("button, input, select, textarea, [tabindex]") ? el : el.querySelector("button, input, select, textarea, [tabindex]") || el;
      f.focus({ preventScroll: true });
    });
    next.addEventListener("click", () => {
      if (guide.here && !guide.here(app)) return;
      if (steps[i].look) ran.add(i);
      else steps[i] = { ...steps[i], done: () => true, keep: false }; // the person goes on without it
      tick();
    });
    back.addEventListener("click", () => {
      ran.delete(--i);
      tick();
    });
    end.addEventListener("click", () => close());
    doIt?.addEventListener("click", async () => {
      close();
      const [{ getVibeHub }, { vibeStore }] = await Promise.all([import("../../vibe/hub.js"), import("../../vibe/store.js")]);
      await vibeStore.load();
      getVibeHub(app).active.send(guide.ask || tm(guide.title)).catch((err) => app.toast(err.message, "warning"));
    });
    document.addEventListener("keydown", onKey, true);
    const timer = setInterval(tick, TICK);
    active = close;
    tick();
  });
}

export const endGuide = () => active?.("ended");
export const isGuideActive = () => !!active;

/** A guide for controls that a model or a search has chosen. `steps`: [{ control, say? }], all of them checked. */
export const stepsGuide = (app, title, steps, extra = {}) => ({ id: "free", title, steps: steps.map((s) => ({ control: s.control, in: s.in, say: s.say || labelOf(app, s.control) })), ...extra });

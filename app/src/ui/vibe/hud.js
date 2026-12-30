// The live transcript above the pill: the last three to four lines of what the assistant says and does, in every studio but
// Vibe, where the chat itself is open (docs/vibe-studio.md ▸ "Watching the assistant work").
//   installHud(app, hub, live) → { toggle() → HTMLElement }      the button for the pill: what of the work is shown
//
// Invariants
//   - It never takes the focus, and never lies on the field the person writes in, on the place of work (the marks) or on
//     the voice bar: it moves to a free place, and when there is none it steps back and lets clicks through.
//   - What needs the person (a yes, an answer, a plan) is shown even when the transcript is switched off.
//   - Position, size and the switches (this one and the pointer) are remembered on this device.
import { h } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { iconEl } from "../toolbox.js";
import { showContextMenu } from "../menus.js";
import { summarizeArgs } from "./tool-format.js";
import { createTranscript } from "./transcript.js";

const KEY = "of-ai-hud";
const LINGER = 6000; // ms it stays after a run
const DIM = 8000; // ms without news until it steps back
const HOME = 3000; // ms the usual place must be free before it returns there
const GAP = 8;
const ICON = { ok: "check2", error: "exclamation-circle", declined: "slash-circle", aborted: "x-circle" };

const read = () => {
  try {
    return { on: true, pointer: true, open: false, dx: 0, dy: 0, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { on: true, pointer: true, open: false, dx: 0, dy: 0 };
  }
};
const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));

/** Where the person is writing: a field, or the lines around the caret of a page. */
function writing() {
  const el = document.activeElement;
  if (!el || el === document.body || el.closest(".of-aihud, .of-aipill")) return null;
  if (el.matches("input, textarea, select, sl-input, sl-textarea")) return el.getBoundingClientRect();
  if (!el.isContentEditable) return null;
  const sel = getSelection();
  const r = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null;
  return r && (r.width || r.height || r.top) ? { left: r.left - 160, right: r.right + 160, top: r.top - 28, bottom: r.bottom + 28 } : null;
}

export function installHud(app, hub, live) {
  const state = read();
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* private mode: it is remembered until the app closes */
    }
  };
  const logs = new WeakMap(); // session → transcript
  let session = null; // the one on show
  let news = 0; // time of the latest line
  let ended = 0;
  let slot = 0;
  let free = 0; // since when the usual place is free
  let timer = 0;
  let dirty = 0;
  let base = [0, 0]; // the usual place, without the offset of the person
  let asking = null; // the request the buttons belong to

  const btn = (icon, label, run) => h("button.of-aihud__btn", { type: "button", title: label, "aria-label": label, onclick: run }, iconEl(icon));
  const grip = btn("grip-vertical", t("Move the live transcript (drag, or arrow keys)"), () => {});
  grip.classList.add("of-aihud__grip");
  const size = btn("arrows-expand", "", () => {
    state.open = !state.open;
    save();
    render();
  });
  const off = btn("x-lg", t("Hide the live transcript"), () => setOn(false));
  const lines = h("div.of-aihud__lines", { tabindex: "0", role: "log", "aria-live": "off", "aria-label": t("Live transcript") });
  const need = h("div.of-aihud__need", { role: "group", hidden: true });
  const el = h("div.of-aihud", { hidden: true }, h("div.of-aihud__bar", grip, h("span", t("Live")), size, off), lines, need);
  document.body.append(el);
  live.setPointer(state.pointer);

  function setOn(on) {
    state.on = on;
    save();
    render();
  }

  // ------------------------------------------------------------ content
  function listen(s) {
    if (logs.has(s) || s.hidden) return;
    const log = createTranscript((call) => hub.describeTool?.(call) || call.name);
    logs.set(s, log);
    for (const ev of s.live) log.feed(ev);
    s.on("event", (ev) => {
      if (ev.agentId) return;
      log.feed(ev);
      changed(s);
    });
    s.on("message", (m) => m.steer && (log.feed({ type: "steer", text: typeof m.content === "string" ? m.content : m.content.findLast((b) => b.type === "text")?.text || "" }), changed(s)));
  }
  function changed(s) {
    if (s !== session) return;
    news = Date.now();
    schedule();
  }
  const schedule = () => (dirty ||= setTimeout(render, 90)); // not a frame: it goes on in a hidden window

  /** What waits for the person, from any chat. */
  function request() {
    for (const s of hub.running) {
      if (s.hidden) continue;
      if (s.pendingApprovals[0]) return { s, kind: "approval", req: s.pendingApprovals[0] };
      if (s.pendingAsks[0]) return { s, kind: "ask", req: s.pendingAsks[0] };
      if (s.pendingPlan) return { s, kind: "plan", req: s.pendingPlan };
    }
    return null;
  }
  function paintNeed(r) {
    if (r?.req === asking) return;
    asking = r?.req || null;
    need.hidden = !r;
    if (!r) return need.replaceChildren();
    const chat = async () => {
      await app.setStudio("vibe");
      hub.activate(r.s.id);
    };
    const b = (label, run, main) => h(`button.of-btn.of-btn--sm${main ? ".of-btn--primary" : ""}`, { type: "button", onclick: run }, label);
    const acts = h("div.of-aihud__acts");
    let text = "";
    let small = "";
    if (r.kind === "approval") {
      text = t("Allow “{what}”?", { what: hub.describeTool?.(r.req) || r.req.name });
      small = r.req.reason || summarizeArgs(r.req.input);
      acts.append(b(t("Allow"), () => r.req.resolve(true), true), b(t("Decline"), () => r.req.resolve(false)), b(t("Look at it"), chat));
    } else if (r.kind === "ask") {
      text = r.req.question;
      const choices = (r.req.options || []).slice(0, 4);
      acts.append(...choices.map((o, i) => b(o, () => r.req.resolve(o), !i)), b(choices.length ? t("Answer differently") : t("Answer in the chat"), chat, !choices.length));
    } else {
      text = t("The plan is ready. Vibe starts when you agree.");
      acts.append(b(t("Look at it"), chat, true));
    }
    need.setAttribute("aria-label", text);
    need.replaceChildren(h("strong", text), small ? h("small", small) : "", acts);
  }

  function paintLines(log) {
    const list = log.lines.slice(state.open ? -40 : -6);
    const stick = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 24;
    list.forEach((x, i) => {
      let row = lines.children[i];
      if (!row) row = lines.appendChild(h("p", h("span.of-aihud__mark"), h("span.of-aihud__text")));
      const key = `${x.kind}/${x.state || ""}`;
      if (row.dataset.key !== key) {
        row.dataset.key = key;
        row.className = `is-${x.kind}`;
        row.firstChild.replaceChildren(...(x.state === "running" ? [h("sl-spinner")] : x.kind === "text" ? [] : [iconEl(x.kind === "you" ? "person" : ICON[x.state] || "check2")]));
      }
      if (row.lastChild.textContent !== x.text) row.lastChild.textContent = x.text;
    });
    while (lines.children.length > list.length) lines.lastChild.remove();
    if (stick || !state.open) lines.scrollTop = lines.scrollHeight;
  }

  // ------------------------------------------------------------ place
  function place() {
    const w = el.offsetWidth;
    const he = el.offsetHeight;
    const above = [...document.querySelectorAll(".of-aipill, .of-voicebar, .of-toolpill.is-in, .of-xplay__panel")].map((x) => x.getBoundingClientRect()).filter((r) => r.height);
    const floor = Math.min(innerHeight - 40, ...above.map((r) => r.top)) - GAP;
    const stage = live.adapter && (() => {
      try {
        return live.adapter.el(app, hub)?.getBoundingClientRect();
      } catch {
        return null; // the view is being built
      }
    })();
    const a = stage?.width > w ? stage : { left: 0, right: innerWidth, top: 88, bottom: innerHeight - 32 };
    const row = document.querySelector(".of-pills").getBoundingClientRect();
    base = [row.left + (row.width - w) / 2, floor - he];
    const spots = [
      [base[0] + state.dx, base[1] + state.dy],
      [a.left + 12, Math.min(floor, a.bottom - 12) - he],
      [a.right - w - 12, Math.min(floor, a.bottom - 12) - he],
      [(a.left + a.right - w) / 2, a.top + 12],
    ].map(([x, y]) => [clamp(Math.round(x), GAP, innerWidth - w - GAP), clamp(Math.round(y), GAP, innerHeight - he - GAP)]);
    const taken = [writing(), ...above, ...[...document.querySelectorAll(".of-aimark, .of-aicursor.is-in .of-aicursor__label")].map((m) => m.getBoundingClientRect())].filter(Boolean);
    const ok = spots.map(([x, y]) => !taken.some((r) => hit({ left: x - 4, top: y - 4, right: x + w + 4, bottom: y + he + 4 }, r)));
    if (!ok[0]) free = 0;
    else free ||= Date.now();
    if (!ok[slot] || (slot && free && Date.now() - free > HOME)) slot = Math.max(0, ok.indexOf(true));
    el.classList.toggle("is-behind", !ok.includes(true) && !asking);
    el.style.transform = `translate(${spots[slot][0]}px, ${spots[slot][1]}px)`;
  }
  function moveBy(dx, dy) {
    slot = 0;
    state.dx = clamp(state.dx + dx, -innerWidth, innerWidth);
    state.dy = clamp(state.dy + dy, -innerHeight, innerHeight);
    place();
  }
  grip.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
    if (!d && e.key !== "Home") return;
    e.preventDefault();
    e.stopPropagation();
    if (d) moveBy(...d);
    else (state.dx = state.dy = 0), place();
    save();
  });
  grip.addEventListener("dblclick", () => ((state.dx = state.dy = 0), save(), place()));
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault(); // the focus stays where the person works
    grip.setPointerCapture(e.pointerId);
    // from where it is on screen, not from a stored offset beyond the edge
    const box = el.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY };
    const dx0 = box.left - base[0];
    const dy0 = box.top - base[1];
    el.classList.add("is-moving");
    const move = (m) => {
      slot = 0;
      state.dx = dx0 + m.clientX - start.x;
      state.dy = dy0 + m.clientY - start.y;
      place();
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      el.classList.remove("is-moving");
      save();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("lostpointercapture", up, { once: true });
  });
  // clicks on the transcript do not take the focus away from the canvas or a field
  el.addEventListener("pointerdown", (e) => !e.target.closest("input, .of-aihud__lines") && e.preventDefault());

  // ------------------------------------------------------------ state
  function render() {
    clearTimeout(dirty);
    dirty = 0;
    for (const s of hub.running) listen(s);
    const now = live.session && !live.session.hidden ? live.session : null;
    if (now && now !== session) {
      session = now;
      news = Date.now();
    }
    if (now) ended = 0;
    else if (session && !ended) {
      ended = Date.now();
      logs.get(session)?.settle();
    }
    const r = request();
    const log = session && logs.get(session);
    const shown = app.studio !== "vibe" && ((state.on && !!log?.lines.length && (now || Date.now() - ended < LINGER)) || !!r);
    if (!shown) {
      el.hidden = true;
      paintNeed(null);
      if (!now) session = null;
    } else {
      const was = el.hidden;
      el.hidden = false;
      paintNeed(r);
      const talk = state.on && !!log?.lines.length;
      lines.hidden = !talk;
      if (talk) paintLines(log);
      el.classList.toggle("is-open", state.open);
      el.classList.toggle("needs-you", !!r);
      el.classList.toggle("is-dim", !r && !state.open && (!!ended || Date.now() - news > DIM));
      size.replaceChildren(iconEl(state.open ? "arrows-collapse" : "arrows-expand"));
      size.title = state.open ? t("Fewer lines") : t("More lines");
      size.setAttribute("aria-label", size.title);
      size.setAttribute("aria-expanded", String(state.open));
      size.hidden = !talk;
      off.hidden = !state.on;
      el.classList.toggle("is-placed", !was); // no flight from the corner when it appears
      place();
    }
    if (shown && !timer) timer = setInterval(render, 500);
    else if (!shown && timer) timer = void clearInterval(timer) || 0;
  }

  hub.on("activity", schedule);
  live.on("change", schedule);
  app.on?.("studio", schedule);
  render();
  return {
    toggle() {
      const label = t("Show while the assistant works");
      const b = h("button.of-aipill__hud", { type: "button", title: label, "aria-label": label, "aria-haspopup": "menu" }, iconEl("eye"));
      b.addEventListener("click", () => {
        const r = b.getBoundingClientRect();
        showContextMenu(app, r.left, Math.max(8, r.top - 84), [
          { label: t("Live transcript"), checked: state.on, run: () => setOn(!state.on) },
          { label: t("Pointer of the assistant"), checked: state.pointer, run: () => ((state.pointer = !state.pointer), save(), live.setPointer(state.pointer)) },
        ], { label });
      });
      return b;
    },
  };
}

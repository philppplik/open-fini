// Is the person doing something right now? While the call of an external agent runs, the person keeps working in the
// same document; steps made while an event of their mouse, pen or keyboard is handled are theirs, not the agent's
// (core/history.js, vibe/file-journal.js). Work that a click only starts (a dialog, a file that loads) is not covered.
const EVENTS = ["pointerdown", "pointerup", "click", "dblclick", "keydown", "beforeinput", "input", "change", "paste", "cut", "drop", "dragend", "compositionend", "touchend"];

let turn = 0; // the event that is handled, 0 = none
let seq = 0;
let waiting = [];
const soon = (fn) => (globalThis.scheduler?.postTask ? void globalThis.scheduler.postTask(fn, { priority: "user-blocking" }) : void setTimeout(fn));

export const personActing = () => turn > 0;

/** From now until the event is handled. */
export function personActs() {
  const mine = (turn = ++seq);
  soon(() => {
    if (turn !== mine) return;
    turn = 0;
    for (const f of waiting.splice(0)) f();
  });
}

/** Resolves when no event is handled: an agent's work that a click allowed is not the person's. */
export const personDone = () => (turn ? new Promise((r) => waiting.push(r)) : Promise.resolve());

const onEvent = (e) => e.isTrusted && personActs();
if (typeof window !== "undefined") {
  for (const type of EVENTS) window.addEventListener?.(type, onEvent, { capture: true, passive: true });
  window.addEventListener?.("pointermove", (e) => e.buttons && onEvent(e), { capture: true, passive: true });
}

// The event loop's JavaScript half: timers, standard input, HTTP replies. The host (src/main.rs) runs pending jobs,
// then calls `pump()`, which runs due timers and says how long to wait for the next event (null: nothing keeps the
// program alive).
import { N } from "./native.mjs";

let nextId = 1;
const timers = new Map();

class Timer {
  constructor(fn, ms, args, repeat) {
    this.id = nextId++;
    this.fn = fn;
    this.args = args;
    this.repeat = repeat ? Math.max(1, ms) : 0;
    this.at = N.now() + Math.max(1, Number(ms) || 0);
    this.alive = true;
    timers.set(this.id, this);
  }
  unref() {
    this.alive = false;
    return this;
  }
  ref() {
    this.alive = true;
    return this;
  }
  hasRef() {
    return this.alive;
  }
  [Symbol.toPrimitive]() {
    return this.id;
  }
}

export const setTimeout = (fn, ms = 0, ...args) => new Timer(fn, ms, args, false);
export const setInterval = (fn, ms = 0, ...args) => new Timer(fn, ms, args, true);
export const clearTimeout = (t) => void timers.delete(typeof t === "object" && t ? t.id : t);

/** Things that wait for the outside (standard input, a request) and keep the program alive. */
export const pending = new Set();
const listeners = new Map();
/** Registers the handler of one kind of host event. */
export const onEvent = (kind, fn) => listeners.set(kind, fn);

export function pump() {
  const now = N.now();
  const due = [...timers.values()].filter((t) => t.at <= now).sort((a, b) => a.at - b.at || a.id - b.id);
  if (due.length) {
    const t = due[0];
    if (t.repeat) t.at = now + t.repeat;
    else timers.delete(t.id);
    t.fn(...t.args);
    return 0;
  }
  if (!pending.size && ![...timers.values()].some((t) => t.alive)) return null;
  let wait = -1;
  for (const t of timers.values()) wait = wait < 0 ? t.at - now : Math.min(wait, t.at - now);
  return wait < 0 ? -1 : Math.max(0, Math.ceil(wait));
}

export const dispatch = (kind, id, data) => listeners.get(kind)?.(id, data);

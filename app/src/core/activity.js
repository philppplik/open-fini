// What the app is busy with, in one place: anything that makes a person wait announces itself here and the status bar
// shows it (ui/activity-bar.js). Pure (no DOM); rules and examples in docs/activity.md.
//
//   const a = activity.begin({ label, detail?, progress?, cancel? })
//     a.update({ label?, detail?, progress? })    progress: 0..1, or null when nobody knows how long it takes
//     a.end()                                     always, also after an error (use `run`, or try/finally); once is enough
//     await a.painted()                           before work that blocks the page: resolves when the person can see it
//   await activity.run({ label, … }, async (a) => …)    begin, run, end
//   activity.list                                 what is shown now, oldest first: [{ id, label, detail, progress, since, cancel?, stopping }]
//   activity.on("change", fn)
//
// Invariants
//   - Work shorter than WAIT is never shown, and what is shown stays for at least STAY: nothing flickers.
//   - `progress` is a measured number or null, never an estimate, and it does not go backwards under one label.
//   - `cancel` is there only when the work really stops.
import { Emitter } from "./util.js";

export const WAIT = 300;
export const STAY = 500;

export class Activity extends Emitter {
  list = [];
  /** Set by the interface: draws the list and resolves when it is on screen. */
  painter = null;
  #n = 0;

  begin({ label, detail = "", progress = null, cancel = null }) {
    const item = { id: ++this.#n, label, detail, progress, since: Date.now(), stopping: false };
    if (cancel) {
      item.cancel = () => {
        if (item.stopping) return;
        item.stopping = true;
        this.emit("change");
        cancel();
      };
    }
    let shown = 0;
    let over = false;
    const show = () => {
      clearTimeout(timer);
      if (shown || over) return;
      shown = Date.now();
      this.list = [...this.list, item].sort((a, b) => a.id - b.id);
      this.emit("change");
    };
    const timer = setTimeout(show, WAIT);
    return {
      update: (o) => {
        if (over) return;
        const fresh = o.label !== undefined && o.label !== item.label;
        for (const k of ["label", "detail"]) if (o[k] !== undefined) item[k] = o[k];
        if (fresh) item.progress = null;
        if (o.progress !== undefined) item.progress = o.progress === null ? null : Math.max(item.progress || 0, Math.min(1, o.progress));
        if (shown) this.emit("change");
      },
      end: () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        if (!shown) return;
        const drop = () => {
          this.list = this.list.filter((x) => x !== item);
          this.emit("change");
        };
        const left = shown + STAY - Date.now();
        left > 0 ? setTimeout(drop, left) : drop();
      },
      painted: async () => {
        show();
        await this.painter?.();
      },
    };
  }

  async run(o, fn) {
    const a = this.begin(o);
    try {
      return await fn(a);
    } finally {
      a.end();
    }
  }
}

export const activity = new Activity();

// Pixel tool shells: the tool classes the app registers at start hold only registration data (id, icon, key, options),
// the cursor and the context bar. What a tool does is an implementation class (pixel-tools-impl.js, one chunk with the
// pixel engine), loaded when the first Pixel tool is activated. Input that arrives before that is queued and replayed in
// order, so the first stroke, click or key press is not lost.
import { Tool } from "../../core/tool.js";
import { log } from "../../core/log.js";
import { t } from "../../i18n/index.js";
import { loadPixelEngine } from "../../engine/pixel/registry.js";

let tools = null;
let loading = null;

/** The loaded implementation module or null. */
export const pixelToolsNow = () => tools;

/** Loads the implementations and the pixel engine; resolves with the implementation module. */
export function loadPixelTools() {
  return (loading ||= Promise.all([import("./pixel-tools-impl.js"), loadPixelEngine()]).then(
    ([m]) => (tools = m),
    (err) => {
      loading = null;
      throw err;
    },
  ));
}

/** Tells the user that a tool could not be loaded (offline without the file, damaged installation). */
export function toolLoadFailed(app, id, err) {
  log.error("tool", `Tool ${id} could not be loaded`, err);
  app.toast(t("“{name}” failed.", { name: t(app.toolClasses.get(id)?.label || id) }), "danger", 6000);
}

export class LazyPixelTool extends Tool {
  static studios = ["pixel"];
  /** Class name in pixel-tools-impl.js. */
  static impl = "";
  /** Keys the tool always handles. */
  static keys = [];
  /** Keys it handles only while it has points or a drag of its own. */
  static sessionKeys = [];

  impl = null;
  #queue = [];
  #pending = false;

  activate() {
    this.app.cv?.setCursor(this.cursor);
    this.#load();
  }
  deactivate() {
    this.#end("deactivate");
  }
  cancel() {
    this.#end("cancel");
  }
  hover(e) {
    this.#send("hover", e);
  }
  pointerDown(e) {
    this.#send("pointerDown", e);
  }
  pointerMove(e) {
    this.#send("pointerMove", e);
  }
  pointerUp(e) {
    this.#send("pointerUp", e);
  }
  doubleClick(e) {
    this.#send("doubleClick", e);
  }
  keyDown(ev) {
    if (this.impl) return this.impl.keyDown(ev);
    const { keys, sessionKeys } = this.constructor;
    if (!keys.includes(ev.key) && !(sessionKeys.includes(ev.key) && this.#hasInput)) return false;
    this.#send("keyDown", ev);
    return true;
  }
  overlay(ctx) {
    this.impl?.overlay(ctx);
  }

  get #hasInput() {
    return this.#queue.some((q) => q.name === "pointerDown");
  }

  #send(name, arg) {
    if (!this.impl) this.#load();
    if (this.impl) return void this.impl[name](arg);
    const last = this.#queue[this.#queue.length - 1];
    if (name === "hover" && last?.name === "hover") last.arg = arg;
    else this.#queue.push({ name, arg, doc: this.app.doc, page: this.app.page });
  }

  /** Cancel or tool change: finished strokes in the queue still count, a mere hover does not. */
  #end(name) {
    if (this.impl) this.impl[name]();
    else if (this.#hasInput) this.#queue.push({ name, doc: this.app.doc, page: this.app.page });
    else this.#queue = [];
  }

  #load() {
    if (this.impl || this.#pending) return;
    if (pixelToolsNow()) return this.#start(pixelToolsNow());
    this.#pending = true;
    loadPixelTools()
      .then((m) => this.#start(m))
      .catch((err) => {
        this.#queue = [];
        toolLoadFailed(this.app, this.id, err);
      })
      .finally(() => (this.#pending = false));
  }

  #start(m) {
    const app = this.app;
    const queue = this.#queue;
    this.#queue = [];
    this.impl = new m[this.constructor.impl](app, this);
    if (!queue.length) return;
    // input for a document or page that is no longer shown is dropped
    for (const q of queue) if (q.doc === app.doc && q.page === app.page) this.impl[q.name](q.arg);
    app.requestRender();
    app.requestOverlay();
  }
}

/** Base of the implementations: a tool that takes its id, label and options from the registered shell. */
export class PixelToolImpl extends Tool {
  constructor(app, shell) {
    super(app);
    this.shell = shell;
  }
  get id() {
    return this.shell.id;
  }
  get label() {
    return this.shell.constructor.label;
  }
}

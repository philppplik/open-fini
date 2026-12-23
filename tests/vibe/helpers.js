// Test helpers for the Vibe engine: a minimal App stand-in with real Doc objects (no DOM, no canvas).
import { Doc } from "../../app/src/core/doc.js";
import { applyChanges } from "../../app/src/engine/web/edit.js";
import { updateReferences } from "../../app/src/ui/code/refs.js";

export function fakeApp({ doc = true } = {}) {
  const listeners = new Map();
  const app = {
    studio: "vibe",
    prefs: { aiEnabled: true },
    docs: [],
    doc: null,
    selection: [],
    get page() {
      return (this.activePage && this.doc?.pages.includes(this.activePage) ? this.activePage : this.doc?.pages[0]) || null;
    },
    get context() {
      return this.page?.root || null;
    },
    setStudio(s) {
      this.studio = s;
    },
    openDoc(d) {
      if (!this.docs.includes(d)) this.docs.push(d);
      this.doc = d;
      return d;
    },
    activateDoc(d) {
      this.doc = d;
    },
    select(nodes) {
      this.selection = (Array.isArray(nodes) ? nodes : [nodes]).filter(Boolean);
    },
    setActivePage(p) {
      if (p) this.activePage = p;
    },
    // commands a test needs are registered here: app.commands.set(id, fn)
    commands: new Map(),
    run(id, args) {
      const fn = this.commands.get(id);
      return fn ? (fn(this, args), true) : false;
    },
    toast() {},
    status() {},
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
    emit(name, ...a) {
      for (const fn of listeners.get(name) || []) fn(...a);
    },
  };
  if (doc) {
    const d = new Doc({ name: "Test", width: 800, height: 600 });
    d.history.clear();
    app.openDoc(d);
  }
  return app;
}

/** Resolves when `session` emits "status" idle. */
export function idle(session) {
  return new Promise((r) => {
    if (!session.running) return r();
    const off = session.on("status", (s) => {
      if (s === "idle") {
        off();
        r();
      }
    });
  });
}

export const layers = (app) => {
  const out = [];
  app.doc.walkAll((n) => n.type !== "group" || n.name !== "Root" ? out.push(n) : null);
  return out.filter((n) => n._parent);
};

/** The part of the Code studio workspace the file tools use, over whichever document is active. */
export function codeUI(app) {
  const make = (doc) => ({
    built: true, doc, web: doc.web, page: "index.html", selection: null,
    showPage(p) { this.page = p; },
    openFile() {},
    afterRename(pairs) { updateReferences(this, pairs); },
    editors: {
      active: null,
      applyChanges(path, changes) {
        const next = applyChanges(doc.web.text(path), changes);
        doc.web.setText(path, next, "visual");
        return true;
      },
    },
  });
  const all = new Map();
  Object.defineProperty(app, "codeUI", { get: () => (app.doc?.web ? all.get(app.doc) || all.set(app.doc, make(app.doc)).get(app.doc) : null) });
}

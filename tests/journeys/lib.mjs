// Shared parts of the journeys: a document fingerprint, fixtures and the undo check. The functions named page* run in
// the page (they are sent as text), so they must not use anything from this file.

/** Installs window.jt.state(): everything a person would call "my document" as one string, and jt.diff(a, b). */
export async function installState(j) {
  await j.eval(() => {
    const hash = (bytes) => {
      let h = 2166136261;
      for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
      return (h >>> 0).toString(16);
    };
    window.jt.state = (doc = window.openfini.doc) => {
      const json = doc.toJSON();
      for (const k of ["id", "modifiedAt", "createdAt", "source"]) delete json[k];
      if (json.web) delete json.web.settings; // open files, zoom, panes: how the project is shown
      const pixels = {};
      doc.walkAll((n) => {
        for (const x of [n, n.mask]) {
          const c = x?.type === "pixel" && doc.pixels.get(x.id);
          if (c) pixels[x.id] = `${c.width}x${c.height}:${hash(c.getContext("2d").getImageData(0, 0, c.width, c.height).data)}`;
        }
      }, { masters: true });
      const files = {};
      for (const [p, f] of doc.web?.files || []) files[p] = f.text ?? hash(f.bytes);
      // object keys sorted: the order of keys is not part of the document
      const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
      return JSON.stringify(sorted({ ...json, pixels, files }));
    };
    /** The first places where two states differ, as "path: a → b". */
    window.jt.diff = (a, b, max = 4) => {
      const out = [];
      const show = (v) => (JSON.stringify(v) ?? "nothing").slice(0, 80);
      const walk = (x, y, path) => {
        if (out.length >= max || JSON.stringify(x) === JSON.stringify(y)) return;
        if (x && y && typeof x === "object" && typeof y === "object") for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], path ? `${path}.${k}` : k);
        else out.push(`${path}: ${show(x)} → ${show(y)}`);
      };
      walk(JSON.parse(a), JSON.parse(b), "");
      return out.join("; ");
    };
    let tools = null;
    /** Runs one of the assistant's tools (vibe/tools), the shortest way to build a fixture. */
    window.jt.tool = async (name, input = {}) => {
      tools ??= (await import("/src/vibe/tools/index.js")).createOpenFiniTools(window.openfini, {});
      const found = tools.find((x) => x.name === name);
      if (!found) throw new Error(`no tool ${name}`);
      return found.run(input);
    };
    /** Resolves when nothing changed the document for a moment (commands may finish after they return). */
    window.jt.quiet = async (doc = window.openfini.doc, ms = 60) => {
      for (let i = 0; i < 40; i++) {
        const mark = () => `${doc.rev}/${doc.history.entries.length}/${doc.history.index}/${doc.web?.rev}/${doc.office?.rev}`;
        const a = mark();
        await new Promise((r) => setTimeout(r, ms));
        if (mark() === a) return;
      }
    };
  });
}

/** A document with one of everything the canvas studios edit. */
export function pageDesignFixture(studio) {
  return (async () => {
    const app = window.openfini;
    const { tool } = window.jt;
    await tool("new_document", { name: "Fixture", width: 600, height: 400, studio });
    await tool("add_shape", { type: "rect", x: 40, y: 40, w: 160, h: 100, name: "Rect", fill: "#cc3344" });
    await tool("add_shape", { type: "ellipse", x: 120, y: 80, w: 140, h: 120, name: "Ellipse", fill: "#3355cc" });
    await tool("add_shape", { type: "star", points: 5, x: 300, y: 40, w: 90, h: 90, name: "Star", fill: "#22aa66" });
    await tool("add_text", { text: "Headline", x: 40, y: 250, fontSize: 36, name: "Text" });
    app.commands.get("layer.newPixel").run(app);
    const px = app.activeNode;
    const ctx = app.doc.getPixels(px).getContext("2d");
    ctx.fillStyle = "#e08020";
    ctx.fillRect(320, 200, 120, 90);
    ctx.fillStyle = "rgba(20,120,200,.6)";
    ctx.beginPath();
    ctx.arc(420, 260, 50, 0, 7);
    ctx.fill();
    app.doc.touch(px);
    app.setStudio(studio);
    app.doc.history.clear();
    await window.jt.quiet();
    return app.page.root.children.map((n) => `${n.type}:${n.name}`);
  })();
}

/**
 * Runs one command on the open document: undo must bring back exactly the state before it, redo the state after it.
 * Returns null, or what is wrong. `press` answers a dialog the command opens with its main button.
 */
export function pageCheckUndo(id, press) {
  return (async () => {
    const app = window.openfini;
    const doc = app.doc;
    const { state, diff, quiet, dialog } = window.jt;
    const cmd = app.commands.get(id);
    if (!cmd || (cmd.enabled && !cmd.enabled(app))) return { skipped: "disabled" };
    const before = state(doc);
    const index = doc.history.index;
    const toasts = [];
    const off = app.on("toast", (t) => toasts.push(`${t.variant}: ${t.message}`));
    let failed = null;
    try {
      const r = cmd.run(app);
      if (r && typeof r.then === "function") await Promise.race([r.catch((e) => (failed = e)), new Promise((ok) => setTimeout(ok, 700))]);
    } catch (e) {
      failed = e;
    }
    await quiet(doc);
    let pressed = false;
    const dlg = dialog();
    if (dlg) {
      const main = press && dlg.querySelector('[slot="footer"] sl-button[variant="primary"], [slot="footer"] sl-button[variant="danger"]');
      if (main && !main.disabled) {
        await main.updateComplete;
        main.click();
        pressed = true;
        await new Promise((ok) => setTimeout(ok, 150));
        await quiet(doc);
      }
      for (const d of document.querySelectorAll("sl-dialog")) d.remove();
    }
    if (typeof off === "function") off();
    const out = { dialog: !!dlg, pressed, toasts };
    if (failed) out.error = `throws ${failed.message}`;
    if (!app.docs.includes(doc) || app.doc !== doc) return { ...out, left: true };
    app.textEditor?.commit?.();
    const after = state(doc);
    const steps = doc.history.index - index;
    out.steps = steps;
    if (after !== before && steps <= 0) return { ...out, error: `changes the document without an undo step: ${diff(before, after)}` };
    if (steps > 0) {
      for (let i = 0; i < steps; i++) doc.undo();
      const undone = state(doc);
      if (undone !== before) return { ...out, error: `undo does not restore the document: ${diff(before, undone)}` };
      for (let i = 0; i < steps; i++) doc.redo();
      const redone = state(doc);
      if (redone !== after) return { ...out, error: `redo does not repeat the change: ${diff(after, redone)}` };
      for (let i = 0; i < steps; i++) doc.undo();
      if (steps > 1) out.many = steps;
    }
    return out;
  })();
}

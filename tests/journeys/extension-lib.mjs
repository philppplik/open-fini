// Helpers for journeys that use extensions: installing a bundled package and looking into its sandboxed panel. The panel
// is a frame of its own origin: Chrome gives it its own process and debugger session, chrome-headless-shell only its own
// execution context. Both are handled here.
import { evaluate, sleep } from "../../scripts/lib/cdp.mjs";

const sessions = new WeakMap(); // Journey -> Map(session or context id -> send function)

/** Attaches to every frame that opens from now on. Call it before the first panel opens. */
export async function watchFrames(j) {
  if (sessions.has(j)) return;
  const found = new Map();
  sessions.set(j, found);
  j.page.on((method, p) => {
    if (method === "Target.attachedToTarget" && p.targetInfo.type === "iframe") {
      const s = (m, params) => j.page.send(m, params, p.sessionId);
      found.set(p.sessionId, s);
      s("Runtime.enable").catch(() => {});
      j.page.listen(p.sessionId, (m, q) => {
        if (m === "Runtime.exceptionThrown") j.errors.push(`panel: ${q.exceptionDetails.exception?.description || q.exceptionDetails.text}`);
      });
    } else if (method === "Target.detachedFromTarget") found.delete(p.sessionId);
    else if (method === "Runtime.executionContextCreated" && p.context.auxData?.isDefault && p.context.origin === "://") {
      const { id } = p.context;
      found.set(id, (m, params) => j.s(m, m === "Runtime.evaluate" ? { ...params, contextId: id } : params));
    } else if (method === "Runtime.executionContextDestroyed") found.delete(p.executionContextId);
  });
  await j.s("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
}

/** Installs bundled extensions by folder name without the consent dialog (the dialog has a journey of its own). */
export async function installBundled(j, ...names) {
  await watchFrames(j);
  await j.eval(async (ids) => {
    await window.openfini.extensionsReady;
    const { fetchCatalog, installEntry } = await import("/src/extensions/catalog.js");
    const list = await fetchCatalog();
    for (const id of ids) await installEntry(window.openfini.extensions, list.find((e) => e.id === `openfini.${id}`), async () => true);
  }, names);
}

/** The open panel of an extension: { eval(fn, ...args), until(fn, what), click(selector), point(selector) }. */
export async function openPanel(j, name) {
  await j.eval(async (id) => {
    const host = window.openfini.extensions;
    const ext = host.get(id);
    window.openfini.dock.reveal(ext.panelIds.get(ext.manifest.contributes.panels[0].id));
  }, `openfini.${name}`);
  return panelOf(j, name);
}

/** Waits for the panel frame of an extension that something else opened. */
export async function panelOf(j, name) {
  const id = `openfini.${name}`;
  const end = Date.now() + 10000;
  let s = null;
  while (!s && Date.now() < end) {
    for (const [sid, send] of [...sessions.get(j)].reverse()) {
      const got = await evaluate(send, "globalThis.openfini?.extension?.panel && document.readyState === 'complete' ? openfini.extension.id : ''").catch(() => (sessions.get(j).delete(sid), ""));
      if (got === id) {
        s = send;
        break;
      }
    }
    if (!s) await sleep(60);
  }
  if (!s) throw new Error(`the panel of ${name} did not open`);
  const run = (fn, ...args) => evaluate(s, `(${fn})(...${JSON.stringify(args)})`);
  const panel = {
    eval: run,
    async until(fn, what = String(fn), timeout = 8000, ...args) {
      const stop = Date.now() + timeout;
      while (Date.now() < stop) {
        const v = await run(fn, ...args);
        if (v) return v;
        await sleep(50);
      }
      throw new Error(`timed out waiting for ${what} in the panel of ${name}`);
    },
    /** The middle of an element of the panel as window pixels. */
    async point(selector) {
      const p = await run((q) => {
        const el = document.querySelector(q);
        if (!el) return null;
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, selector);
      if (!p) throw new Error(`no ${selector} in the panel of ${name}`);
      const f = await j.eval((ext) => {
        const r = document.querySelector(`iframe[data-ext="${ext}"]`).getBoundingClientRect();
        return { x: r.left, y: r.top };
      }, id);
      return { x: f.x + p.x, y: f.y + p.y };
    },
    async click(selector) {
      await j.click(await panel.point(selector));
      await sleep(60);
    },
  };
  return panel;
}

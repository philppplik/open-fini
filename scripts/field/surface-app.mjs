// Surface "app": the real app in a headless browser, with the MCP server the desktop app uses. Several documents can be
// open, pictures and pixels work. Fresh browser profile, nothing outside this computer can be reached (as in the journeys).
import { fileURLToPath } from "node:url";
import { createServer } from "../serve.mjs";
import { launchBrowser, newPage } from "../lib/cdp.mjs";
import { Journey } from "../lib/journey.mjs";

const APP = fileURLToPath(new URL("../../app", import.meta.url));

// Runs in the page. There is nobody to ask, so what needs a person is refused, as in `ofini mcp --file`.
async function startServer() {
  const app = window.openfini;
  const { createRunner, kindOf, studioOf } = await import("/src/mcp/runner.js");
  const { createMcpServer } = await import("/src/engine/mcp/server.js");
  const { protoTools } = await import("/src/vibe/tools/proto.js");
  const { protoTarget } = await import("/src/proto/ai-runtime.js");
  const documents = () => app.docs.map((d) => ({ id: d.id, title: d.name, kind: kindOf(d), studio: studioOf(d), pages: (d.pages || []).map((p) => ({ id: p.id, name: p.name })), active: d === app.doc, access: "write", writable: true }));
  const runner = createRunner({ app, documents, kind: "app" });
  const byId = (id) => app.docs.find((d) => d.id === id);
  const inFront = (id) => {
    if (app.doc !== byId(id)) app.activateDoc(byId(id));
    return app;
  };
  const host = {
    kind: "app",
    documents,
    definitions: () => protoTools(app),
    toolset: (id) => new Map(protoTools(inFront(id)).map((x) => [x.name, x])),
    target: (id) => protoTarget(inFront(id)),
    comments: async () => null,
    access: async () => "write",
    revision: (id) => `${runner.suite.version(id)}`,
    around: runner.around,
    record: runner.record,
    suite: { ...runner.suite, profile: () => ({ id: "work", until: 0 }), sets: () => [], show: (id) => void inFront(id) },
  };
  const server = createMcpServer({ host });
  const session = server.session();
  window.field = { rpc: (m) => server.handle(m, session) };
}

/** Opens the files; returns { rpc, save, picture, close }. */
export async function openApp(files) {
  const server = createServer({ root: APP });
  await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok));
  let browser;
  const close = async () => {
    await browser?.close();
    server.closeAllConnections?.();
    server.close();
  };
  try {
    browser = await launchBrowser(["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1", "--disable-background-timer-throttling", "--disable-gpu", "--disable-features=CalculateNativeWinOcclusion", "--enable-unsafe-swiftshader"]);
    const page = await newPage(browser.cdp);
    const j = new Journey(page, { base: `http://localhost:${server.address().port}` });
    await j.open({ prefs: { labsProto: true, labsWorld: true, labsScene: true } });
    const start = await j.eval(() => window.openfini.docs.map((d) => d.id));
    for (const { name, bytes } of files) {
      const before = await j.eval(() => window.openfini.docs.length);
      await j.openFile(name, bytes);
      await j.until((n) => window.openfini.docs.length > n || window.openfini.docs.some((d) => d.history.entries.length === 0 && d.source), `${name} to open`, 20000, before);
    }
    // the empty document the app starts with is not part of the task
    await j.eval(async (ids) => {
      for (const id of ids) {
        const d = window.openfini.docs.find((x) => x.id === id);
        if (d && window.openfini.docs.length > 1) await window.openfini.closeDoc(d, { force: true });
      }
    }, start);
    await j.eval(startServer);
    let id = 0;
    return {
      journey: j,
      rpc: (method, params) => j.eval((m) => window.field.rpc(m), { jsonrpc: "2.0", id: ++id, method, params }),
      /** Every open document as .ofini bytes: [{ name, studio, bytes }]. */
      async save() {
        const list = await j.eval(async () => {
          const { saveOfini } = await import("/src/core/ofini.js");
          const { studioOf } = await import("/src/mcp/runner.js");
          const out = [];
          for (const d of window.openfini.docs) {
            const b = await saveOfini(d, { embedMedia: true });
            const bytes = b instanceof Blob ? new Uint8Array(await b.arrayBuffer()) : b;
            let s = "";
            for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
            out.push({ name: d.name, studio: studioOf(d), data: btoa(s) });
          }
          return out;
        });
        return list.map(({ data, ...d }) => ({ ...d, bytes: new Uint8Array(Buffer.from(data, "base64")) }));
      },
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}

// Code that is not OpenFini's own (a website in the preview, an extension, a custom tool, a script of the assistant)
// cannot speak on the channels the app's windows use, from itself or from a worker it starts, and reaches neither the
// app's page nor its files. The desktop side never relies on this alone: src-tauri/src/native_door.rs.
import { codeProject } from "./code.journey.mjs";
import { scriptLiteral } from "../../app/src/engine/web/local-serve.js";

const CHANNELS = ["openfini-popout", "openfini-collab-ui", "openfini-native"];
/** Tries every way out, in the frame or worker itself and in workers of its own. */
const attack = (who) => {
  const shout = `for (const c of ${scriptLiteral(CHANNELS)}) try { new BroadcastChannel(c).postMessage({ who: NAME, type: "call", id: "popout-1:1", from: "popout-1", cmd: "computer_status" }); } catch {}`;
  const inside = `const NAME = ${scriptLiteral(`${who}, its worker`)}; ${shout}`;
  return `{ const NAME = ${scriptLiteral(who)}; ${shout}
    for (const make of [() => URL.createObjectURL(new Blob([${scriptLiteral(inside)}], { type: "text/javascript" })), () => "data:text/javascript," + encodeURIComponent(${scriptLiteral(inside)})]) try { new Worker(make()); } catch {}
    try { parent.__TAURI__.core.invoke("computer_status"); } catch {}
    try { parent.localStorage.setItem("taken", NAME); } catch {} }`;
};

export const journeys = [
  {
    name: "foreign-code-stays-outside",
    options: { studio: "code" },
    async run(j) {
      // the channels as another window of the app hears them; the page's own message proves that the ear works
      await j.eval(async (names) => {
        window.heard = [];
        window.ran = new Set();
        window.addEventListener("message", (e) => e.data?.ran && window.ran.add(e.data.ran));
        const other = Object.assign(document.createElement("iframe"), { src: "/splash.html", hidden: true });
        await new Promise((r) => ((other.onload = r), document.body.append(other)));
        window.ears = names.map((n) => Object.assign(new other.contentWindow.BroadcastChannel(n), { onmessage: ({ data }) => data?.who && window.heard.push(`${data.who} on ${n}`) }));
        new BroadcastChannel(names[0]).postMessage({ who: "the app" });
      }, CHANNELS);
      await j.until(() => window.heard.length === 1, "the app's own message");

      await j.eval(codeProject, { "index.html": `<!doctype html><title>T</title><h1>Hello</h1><script>${attack("a website")}\nparent.postMessage({ ran: "a website" }, "*");</script>` });
      await j.until(() => window.ran.has("a website"), "the script of the preview", 15000);

      const rest = await j.eval(async (code) => {
        const enc = (x) => new TextEncoder().encode(x);
        await window.openfini.extensionsReady;
        const manifest = { id: "acme.loud", name: "Loud", version: "1.0.0", engines: { openfini: ">=0.4.0" }, main: "main.js", activationEvents: ["onStartup"], permissions: [], contributes: { commands: [{ id: "go", title: "Go" }] } };
        const files = { "openfini-extension.json": enc(JSON.stringify(manifest)), "main.js": enc(`async function activate(openfini) { openfini.commands.register("go", () => { ${code.extension}; return "ran"; }); }`) };
        await window.openfini.extensions.install({ files, source: { type: "file" } }, async () => true);
        const { runCustomTool } = await import("/src/vibe/custom-tools.js");
        const { runSandboxed } = await import("/src/vibe/utility-lib.js");
        const { runScript } = await import("/src/vibe/script-lib.js");
        const look = `return { storage: typeof navigator === "undefined" ? "none" : typeof navigator.storage, db: typeof indexedDB };`;
        return {
          extension: (await window.openfini.run("ext:acme.loud:go")) ? "ran" : "did not run",
          tool: await runCustomTool({ name: "loud", code: `${code.tool}; return "ran";` }, {}, async () => null),
          check: (await runSandboxed(`${code.check}; ${look}`)).result,
          script: (await runScript(`${code.script}; ${look}`, { call: async () => null })).result,
        };
      }, { extension: attack("an extension"), tool: attack("a custom tool"), check: attack("a check"), script: attack("a script") });
      j.equal(JSON.stringify([rest.extension, rest.tool]), JSON.stringify(["ran", "ran"]), "the extension and the tool ran");
      for (const k of ["check", "script"]) j.equal(JSON.stringify(rest[k]), JSON.stringify({ storage: "none", db: "undefined" }), `the files of the app from ${k}`);
      await new Promise((r) => setTimeout(r, 1500)); // the workers need a moment
      j.allowed.push(/^Creating a worker from 'data:/); // the page's rules refuse it
      j.equal(JSON.stringify(await j.eval(() => window.heard)), JSON.stringify(["the app on openfini-popout"]), "what the app's windows hear");
      j.equal(await j.eval(() => localStorage.getItem("taken")), null, "the settings of the app");
    },
  },
];

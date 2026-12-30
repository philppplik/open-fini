// "Export asks first" in every studio: whichever way an export is started, nothing is rendered or saved before a window
// with its settings was confirmed, and closing that window saves nothing. Every command that exports is tried, so an
// export command added later is covered without touching this file.
import { codeProject } from "./code.journey.mjs";
import { installState, officeFixture, pageDesignFixture } from "./lib.mjs";

/** Notes everything that would save or show work. In the page. */
const watch = async () => {
  const { platform } = await import("/src/platform/index.js");
  const { activity } = await import("/src/core/activity.js");
  const seen = (window.exportSeen = { saved: [], work: [] });
  platform.saveFile = async (o) => {
    const bytes = o.bytes ?? (await o.bytesFor(o.suggestedName));
    seen.saved.push({ name: o.suggestedName, size: bytes?.length ?? bytes?.size ?? 0 });
    return { name: o.suggestedName };
  };
  const begin = activity.begin.bind(activity);
  activity.begin = (o) => (seen.work.push(o.label), begin(o));
};

const FIXTURE = {
  scene: () => [officeFixture, "scene"],
  proto: () => [officeFixture, "proto"],
  document: () => [officeFixture, "document"],
  sheet: () => [officeFixture, "sheet"],
  slides: () => [officeFixture, "slides"],
  board: () => [officeFixture, "board"],
  vector: () => [pageDesignFixture, "vector"],
  pixel: () => [pageDesignFixture, "pixel"],
  layout: () => [pageDesignFixture, "layout"],
  world: () => [async () => void (await (await import("/src/world/host.js")).newWorld(window.openfini, { starter: "studio" }))],
  sound: () => [async () => void (await window.openfini.setStudio("sound"))],
  code: () => [codeProject, { "text.md": "# Title\n\nSome text\n", "index.html": "<!doctype html><title>Page</title><p>Hello</p>\n" }],
};

const commands = () => {
  const app = window.openfini;
  return [...app.commands.values()].filter((c) => (/export/i.test(c.id) || /\bExport\b/.test(c.label)) && (!c.enabled || c.enabled(app))).map((c) => c.id);
};

/** Ways in that are buttons of a panel and no commands. In the page. */
const BUTTONS = {
  code: {
    "download the HTML page": () => (window.ws.openFile("text.md"), window.ws.docPreview.downloadHtml()),
    "HTML page into the project": () => window.ws.docPreview.exportToProject(),
    "PDF with the TeX engine": () => window.ws.docPreview.exportPdf(),
  },
  proto: { "code as ZIP": async () => (await import("/src/proto/panels/code.js")).downloadCode(window.openfini.protoUI) },
};

/** Runs a command and looks at what is there when the window shows (or after 2.5 s without one). */
const tryOne = async (id, button) => {
  const app = window.openfini;
  const seen = window.exportSeen;
  seen.saved.length = seen.work.length = 0;
  if (button) await new Function(`return (${button})()`)();
  else app.run(id);
  const open = () => [...document.querySelectorAll("sl-dialog")].find((d) => d.open);
  for (let i = 0; i < 100 && !open() && !seen.saved.length; i++) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => setTimeout(r, 120)); // work that began beside the window
  const dlg = open();
  const out = { id, title: dlg?.label || "", saved: seen.saved.length, work: [...seen.work], fields: dlg ? dlg.querySelectorAll("sl-select, select, sl-input, input, sl-switch").length : 0 };
  for (const d of document.querySelectorAll("sl-dialog")) await d.hide().catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  for (const d of document.querySelectorAll("sl-dialog")) d.remove();
  out.savedAfterClose = seen.saved.length;
  return out;
};

const studio = (kind, { main = "file.export", exportIt = true, timeout = 90000, ...options } = {}) => ({
  name: `export-asks-${kind}`,
  timeout,
  options: { studio: ["document", "sheet", "slides", "board"].includes(kind) ? "office" : ["world", "scene", "sound", "proto", "code"].includes(kind) ? "vector" : kind, prefs: { labsProto: true, labsSound: true, labsWorld: true }, ...options },
  async run(j) {
    await installState(j);
    await j.eval(...FIXTURE[kind]());
    if (kind === "sound") {
      await j.until(() => document.querySelector('[data-start="song"]'), "the start screen");
      await j.click('[data-start="song"]');
    }
    if (["world", "scene", "sound", "proto"].includes(kind)) await j.until((k) => !!window.openfini[`${k}UI`], `${kind} is ready`, 30000, kind);
    if (kind === "world") await j.until(() => window.openfini.isEnabled("world.export"), "the scene is ready", 30000);
    await j.eval(watch);
    const ids = await j.eval(commands);
    j.ok(ids.includes(main), `${kind} can export (${ids.join(", ")})`);
    const wrong = [];
    for (const id of ids) {
      const r = await j.eval(tryOne, id);
      if (!r.title || r.saved || r.savedAfterClose || r.work.length) wrong.push(r);
    }
    for (const [name, fn] of Object.entries(BUTTONS[kind] || {})) {
      const r = await j.eval(tryOne, name, String(fn));
      if (!r.title || r.saved || r.savedAfterClose || r.work.length) wrong.push(r);
    }
    j.equal(wrong, [], `${kind}: every export asks first`);
    // the shortcut, and then the confirming click
    await j.eval(() => ((window.exportSeen.saved.length = 0), (window.exportSeen.work.length = 0)));
    await j.key("Mod+Shift+E");
    await j.until(() => [...document.querySelectorAll("sl-dialog")].some((d) => d.open), "the window opens with the shortcut");
    j.equal(await j.eval(() => window.exportSeen.saved.length + window.exportSeen.work.length), 0, "nothing began");
    await j.shot("window");
    if (!exportIt) return;
    await j.eval(() => [...document.querySelectorAll("sl-dialog")].find((d) => d.open).querySelector('.of-exp__go, [slot="footer"] sl-button[variant="primary"]').click());
    await j.until(() => window.exportSeen.saved.length === 1, "the file is saved after the click", 60000);
    const [file] = await j.eval(() => window.exportSeen.saved);
    j.ok(file.size > 0, `${file.name} has content`);
  },
});

export const journeys = [
  studio("vector"),
  studio("pixel"),
  studio("layout"),
  studio("document"),
  studio("sheet"),
  studio("slides"),
  studio("board"),
  studio("proto"),
  studio("scene", { exportIt: false }), // a film takes minutes here: tests/world/render/dead-ends.test.js renders one
  studio("world"),
  studio("sound"),
  studio("code"),
  {
    // Cancel while it works: the work hears it, nothing is saved, and the window stays for another try.
    name: "export-asks-cancel",
    options: { studio: "vector", lang: "de", theme: "dark", view: { width: 390, height: 780 }, prefs: { labsWorld: true } },
    async run(j) {
      await j.eval(async () => void (await (await import("/src/world/host.js")).newWorld(window.openfini, { starter: "studio" })));
      await j.until(() => window.openfini.isEnabled("world.export"), "the scene is ready", 30000);
      await j.run("world.export");
      await j.until(() => [...document.querySelectorAll("sl-dialog")].some((d) => d.open), "the window of the World Studio");
      await j.shot("world-narrow");
      await j.eval(async () => {
        await document.querySelector("sl-dialog").hide();
        const { platform } = await import("/src/platform/index.js");
        window.saved = [];
        platform.saveFile = async (o) => (window.saved.push(`${o.suggestedName} ${(await o.bytesFor(o.suggestedName)).length}`), { name: o.suggestedName });
        const { askExport } = await import("/src/ui/export-ask.js");
        window.asked = 0;
        askExport(window.openfini, {
          name: "Work",
          formats: [{ id: "bin", label: "BIN", ext: "bin", mime: "application/octet-stream" }],
          make: async (st, { signal, progress }) => {
            if (window.asked++) return { bytes: new Uint8Array(3) };
            progress(0.4);
            await new Promise((ok, no) => signal.addEventListener("abort", () => no(signal.reason)));
          },
        });
      });
      const press = (n) => j.eval((i) => [...document.querySelectorAll("sl-dialog")].find((d) => d.open).querySelectorAll('[slot="footer"] sl-button')[i].click(), n);
      await j.until(() => [...document.querySelectorAll("sl-dialog")].some((d) => d.open), "the window");
      await press(1);
      await j.until(() => document.querySelector(".of-exportask sl-progress-bar")?.value === 40, "it works and shows how far");
      await j.shot("working");
      await press(0);
      await j.until(() => document.querySelector(".of-exportask [role=status]").textContent === "Export abgebrochen.", "it says that it stopped");
      j.equal(await j.eval(() => window.saved), [], "nothing saved");
      await press(1);
      await j.until(() => !document.querySelector(".of-exportask"), "the second try closes the window");
      j.equal(await j.eval(() => window.saved), ["Work.bin 3"], "the file is saved");
    },
  },
];

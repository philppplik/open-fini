// Code Studio: what people do with the files of a project can be taken back, and nothing is replaced or lost silently.
import { fakeDisk } from "./save.journey.mjs";
import { installState } from "./lib.mjs";

/** A new document with a website project of these files, and window.ws / window.files() for it. */
export const codeProject = async (files, name = "Site") => {
  const app = window.openfini;
  app.newDoc({ name });
  app.setStudio("code");
  const { workspaceFor } = await import("/src/ui/code/workspace.js");
  const ws = (window.ws = workspaceFor(app, app.doc));
  ws.createProject(files);
  window.files = (web = window.ws.web) => Object.fromEntries(web.paths.map((p) => [p, web.text(p) ?? [...web.bytes(p)]]));
  await window.jt.frames(4);
  document.activeElement?.blur();
};

const PAGE = '<!doctype html>\n<html>\n<head>\n<title>T</title>\n</head>\n<body>\n<h1>Hello</h1>\n<p>World</p>\n<a href="about.html">About</a>\n</body>\n</html>\n';
const row = (path) => `[data-path="${path}"]`;
const files = (j) => j.eval(() => window.files());

export const journeys = [
  {
    name: "code-delete-file",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(codeProject, { "index.html": PAGE, "about.html": "<p>About</p>\n", "notes.txt": "Do not lose me\n" });
      const before = await files(j);
      const remove = async () => {
        await j.click(row("notes.txt"));
        await j.key("Delete");
        await j.until(() => window.jt.dialog(), "the question");
        await j.click("text=Delete", { within: "sl-dialog[open]" });
        await j.until(() => !window.ws.web.has("notes.txt"), "the file to go");
      };
      await remove();
      await j.click("text=Undo", { within: "sl-alert" });
      j.equal(await files(j), before, "Undo in the message brings the file back");
      j.equal(await j.eval(() => window.ws.editors.active), "notes.txt", "and its tab");
      await remove();
      await j.eval(() => document.activeElement?.blur());
      // an agent changed the project earlier and the person allowed its preview the internet (docs/security.md)
      await j.eval(() => Object.assign(window.ws.web, { internetOk: true }).settings.agentChanged = true);
      await j.key("Mod+Z");
      j.equal(await files(j), before, "so does Ctrl+Z");
      j.equal(await j.eval(() => window.ws.web.internetOk), false, "a file that comes back takes the internet from the preview");
      await j.key("Mod+Shift+Z");
      j.ok(!(await files(j))["notes.txt"], "Ctrl+Shift+Z deletes it again");
    },
  },
  {
    name: "code-undo-redo-keys",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(codeProject, { "index.html": PAGE, "notes.txt": "one\n" });
      await j.click(row("notes.txt"));
      await j.click(".cm-content");
      await j.key("Mod+End");
      await j.type("two");
      const text = () => j.eval(() => window.ws.web.text("notes.txt"));
      j.equal(await text(), "one\ntwo", "typed");
      // both keys redo on every system: the menu names Ctrl+Shift+Z, many Windows programs use Ctrl+Y
      for (const redo of ["Mod+Shift+Z", "Mod+Y"]) {
        await j.key("Mod+Z");
        j.equal(await text(), "one\n", `undo before ${redo}`);
        await j.key(redo);
        j.equal(await text(), "one\ntwo", `redo with ${redo}`);
      }
    },
  },
  {
    name: "code-rename-file",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(codeProject, { "index.html": PAGE, "about.html": "<p>About</p>\n" });
      const before = await files(j);
      // typed text stays undoable after the file got another name
      await j.click(row("about.html"));
      await j.eval(() => {
        window.ws.editors.focus();
        window.ws.editors.select(0);
      });
      await j.type("X");
      await j.click(row("about.html"));
      await j.key("F2");
      await j.until(() => document.activeElement?.matches(".of-tree__rename"), "the name field");
      await j.key("Mod+A");
      await j.type("team.html");
      await j.key("Enter");
      await j.until(() => window.ws.web.has("team.html"), "the new name");
      j.ok((await files(j))["index.html"].includes('href="team.html"'), "the link follows the new name");
      await j.eval(() => document.activeElement?.blur());
      await j.key("Mod+Z");
      j.equal(await files(j), { ...before, "about.html": "X<p>About</p>\n" }, "one undo takes the name and the links back");
      await j.key("Mod+Shift+Z");
      j.ok((await files(j))["index.html"].includes('href="team.html"'), "redo changes the links again");
      await j.eval(() => window.ws.openFile("team.html", { focus: true }));
      await j.key("Mod+Z");
      j.equal((await files(j))["team.html"], "<p>About</p>\n", "text typed before the renaming can still be undone");
    },
  },
  {
    name: "code-drop-same-name",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(codeProject, { "index.html": PAGE });
      const before = await files(j);
      const drop = (n) => j.eval((v) => window.ws.dropFiles([new File([Uint8Array.of(v, v)], "photo.png", { type: "image/png" })]), n);
      await drop(1);
      await drop(2);
      await drop(2);
      const after = await files(j);
      j.equal([after["assets/photo.png"], after["assets/photo-2.png"], after["assets/photo-3.png"] ?? null], [[1, 1], [2, 2], null], "a second picture of the same name does not replace the first one");
      j.ok(after["index.html"].includes("assets/photo-2.png"), "the page shows the second picture");
      await j.key("Mod+Z", 6);
      j.equal(await files(j), before, "undo takes the pictures and the files back");
    },
  },
  {
    name: "code-style-one-step",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      // no stylesheet yet: the first style adds a class, a file and a link to it
      await j.eval(codeProject, { "index.html": PAGE });
      const before = await files(j);
      await j.eval(() => {
        const { ws } = window;
        ws.selectElement(ws.model.html("index.html").elements.find((e) => e.tag === "p").id);
        ws.setStyle({ color: "blue" });
      });
      const after = await files(j);
      j.ok(after["css/style.css"]?.includes("color: blue"), "the style is written");
      await j.key("Mod+Z");
      j.equal(await files(j), before, "one undo takes all of it back");
      await j.key("Mod+Shift+Z");
      j.equal(await files(j), after, "redo repeats it");
    },
  },
  {
    // Ctrl+S in a multi-line field of a panel did nothing in the app (the browser offered to save the web page).
    name: "code-save-from-text-field",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(fakeDisk);
      await j.eval(codeProject, { "index.html": PAGE });
      await j.eval(() => window.ws.selectElement(window.ws.model.html("index.html").elements.find((e) => e.tag === "p").id));
      await j.click("text=Settings");
      await j.until(() => window.jt.find(".of-attr__text"), "the text field of the paragraph");
      await j.eval(() => (window.jt.find(".of-attr__text").focus(), window.jt.find(".of-attr__text").select()));
      await j.type("Changed");
      await j.key("Mod+S");
      await j.until(() => Object.keys(window.disk).length, "the file to be written");
      const html = await j.eval(async () => (await (await import("/src/core/ofini.js")).loadOfini(Object.values(window.disk)[0])).web.text("index.html"));
      j.ok(html.includes("<p>Changed</p>"), "with what was typed");
    },
  },
  {
    name: "code-empty-folder",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(fakeDisk);
      await j.eval(codeProject, { "index.html": PAGE });
      await j.run("file.save");
      await j.eval(() => window.jt.find('[aria-label^="New folder"]').click());
      await j.until(() => document.activeElement?.closest?.("sl-dialog[open]"), "the dialog");
      await j.type("img");
      await j.key("Enter");
      await j.until(() => window.jt.find('[data-path="img"]'), "the new folder in the Explorer", 4000);
      j.equal(await j.eval(() => window.openfini.doc.saved), false, "the document has unsaved changes");
      await j.eval(() => window.ws.renameFile("img", "pictures"));
      await j.run("file.save");
      const back = await j.eval(async () => {
        const { loadOfini } = await import("/src/core/ofini.js");
        return (await loadOfini(Object.values(window.disk)[0])).web.folders();
      });
      j.equal(back, ["pictures"], "the folder is in the saved file");
    },
  },
  {
    name: "code-windows-line-ends",
    options: { studio: "code" },
    async run(j) {
      await installState(j);
      await j.eval(codeProject, { "index.html": PAGE.replace(/\n/g, "\r\n") });
      j.equal(await j.eval(async () => {
        const { ws } = window;
        ws.selectElement(ws.model.html("index.html").elements.find((e) => e.tag === "a").id);
        await window.jt.frames(3);
        return ws.editors.selectedText();
      }), '<a href="about.html">', "selecting an element marks its code");
    },
  },
];

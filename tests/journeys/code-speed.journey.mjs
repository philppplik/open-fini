// Code Studio stays quick: what it does for a key, a click and a file is counted, since counts do not depend on the
// computer (times: scripts/measure-code-studio.mjs). The project has 1,500 files in one folder and a page of 6,000 elements.
import { codeProject } from "./code.journey.mjs";
import { installState } from "./lib.mjs";

const PAGE = `<!doctype html>\n<html>\n<head>\n<title>T</title>\n<link rel="stylesheet" href="style.css">\n</head>\n<body>\n<h1>Hello</h1>\n${Array.from({ length: 2000 }, (_, i) => `<div class="c${i}"><p>Text ${i}</p><i></i></div>`).join("\n")}\n</body>\n</html>\n`;
const files = () => ({ "index.html": PAGE, "style.css": "h1 { color: red; }\n", ...Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`src/file${i}.js`, `export const n${i} = ${i};\n`])) });
const open = async (j) => {
  await installState(j);
  await j.eval(codeProject, files());
  await j.until(() => window.ws.preview.current && !window.ws.preview.pending, "the preview");
};
const rows = (id) => {
  const list = document.querySelector(`.${id} .of-tree`);
  return { count: list.querySelectorAll(".of-tree__row").length, scrolls: list.scrollHeight > list.clientHeight * 5, last: [...list.querySelectorAll(".of-tree__row")].at(-1)?.textContent };
};

export const journeys = [
  {
    name: "code-speed-long-lists",
    options: { studio: "code" },
    async run(j) {
      await open(j);
      await j.click('[data-path="src"]');
      const m = await j.until((f) => { const x = (0, eval)(`(${f})`)("of-explorer"); return x.scrolls && x; }, "the files of the folder", 5000, String(rows));
      j.ok(m.count < 100, `only the files that can be seen have a row: ${m.count}`);
      await j.eval(() => (document.querySelector(".of-explorer .of-tree").scrollTop = 1e9));
      await j.click(await j.until(() => window.jt.find('[data-path="src/file1499.js"]') && '[data-path="src/file1499.js"]', "the last file after scrolling to the end"));
      await j.until(() => window.ws.editors.active === "src/file1499.js", "the last file to open");
      // opening a file elsewhere brings its row into view
      await j.eval(() => window.ws.openFile("src/file3.js"));
      await j.until(() => {
        const r = document.querySelector('.of-explorer [data-path="src/file3.js"]')?.getBoundingClientRect();
        const l = document.querySelector(".of-explorer .of-tree").getBoundingClientRect();
        return r && r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
      }, "the row of the open file in view");

      await j.eval(() => (window.ws.openFile("index.html"), window.ws.showSide("outline")));
      const n = await j.until((f) => { const x = (0, eval)(`(${f})`)("of-outlinepane"); return x.scrolls && x; }, "the elements of the page", 5000, String(rows));
      j.ok(n.count < 100, `the Navigator draws the visible elements only: ${n.count}`);
      await j.eval(() => { const { ws } = window; ws.selectElement(ws.model.html("index.html").elements.filter((e) => e.tag === "p")[1500].id); });
      await j.until(() => document.querySelector(".of-outlinepane .of-tree__row.selected")?.textContent.includes("Text 1500"), "the selected element in the Navigator");
    },
  },
  {
    name: "code-speed-counts",
    options: { studio: "code" },
    async run(j) {
      await open(j);
      await j.eval(() => {
        const { ws } = window;
        const n = (window.n = { tree: 0, sorts: 0, selections: 0, builds: 0, toFrame: 0, checked: 0 });
        new MutationObserver((l) => (n.tree += l.length)).observe(document.querySelector(".of-explorer .of-tree"), { childList: true });
        const { sort } = Array.prototype;
        Array.prototype.sort = function (...a) { if (this.length > 1000 && typeof this[0] === "string") n.sorts++; return sort.apply(this, a); };
        ws.on("selection", () => n.selections++);
        const check = ws.editors.diagnosticsFor;
        ws.editors.diagnosticsFor = function (p) { if (this.checked.get(p)?.text !== this.web.text(p)) n.checked++; return check.call(this, p); };
        ws.selectElement(ws.model.html("index.html").elements.find((e) => e.tag === "h1").id);
      });
      await j.until(() => document.querySelector(".of-stylepanel .of-ssection"), "the style panel");
      // every file was checked once; wait until that is over
      await j.until(() => window.ws.editors.checked.size >= 1502, "the first check of all files", 20000);
      await j.eval(() => {
        const { view } = window.ws.editors;
        view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf("Hello") + 5 }, scrollIntoView: true });
        view.focus();
        window.section = document.querySelector(".of-stylepanel .of-ssection");
        Object.assign(window.n, { tree: 0, sorts: 0, selections: 0, checked: 0 });
      });
      await j.type(" and good morning");
      await j.until(() => window.ws.web.text("index.html").includes("Hello and good morning") && window.ws.preview.shown.src === window.ws.web.text("index.html"), "the preview to follow", 8000);
      await j.until(() => window.ws.editors.checked.get("index.html")?.text === window.ws.web.text("index.html"), "the check after the typing", 8000);
      const typed = await j.eval(() => window.n);
      j.equal([typed.tree, typed.sorts], [0, 0], "typing redraws no file list and sorts no paths");
      j.ok(typed.checked <= 17, `only the changed file is checked again: ${typed.checked} checks`);

      await j.eval(() => { const { ws } = window; ws.selectElement(ws.model.html("index.html").elements.find((e) => e.tag === "p").id); });
      j.equal(await j.eval(() => document.querySelector(".of-stylepanel .of-ssection") === window.section), true, "another element keeps the controls of the style panel");

      // switching between open tabs
      await j.eval(() => { window.ws.openFile("style.css"); window.ws.openFile("index.html"); });
      const kept = await j.eval(async () => {
        const tabs = [...document.querySelectorAll(".of-etab")];
        Object.assign(window.n, { tree: 0, selections: 0 });
        window.ws.openFile("style.css");
        await window.jt.frames(3);
        return { tabs: tabs.every((x) => x.isConnected), front: document.querySelector(".of-etab.active").title, ...window.n };
      });
      j.equal([kept.tabs, kept.front, kept.tree], [true, "style.css", 0], "changing the tab redraws neither the tabs nor the files");
      j.ok(kept.selections <= 1, `and announces the selection at most once: ${kept.selections}`);
    },
  },
  {
    name: "code-speed-no-growth",
    options: { studio: "code" },
    async run(j) {
      await open(j);
      // the work of a long session in short: files change and the preview loads again; nothing may pile up
      const grown = await j.eval(async () => {
        const { ws } = window;
        const count = () => ({ frames: document.querySelectorAll(".of-prev iframe").length, marks: ws.trail.marks.size, sources: ws.preview.sources.size, elements: document.querySelectorAll("*").length });
        for (let i = 0; i < 40; i++) {
          ws.web.setText("style.css", `h1 { color: rgb(${i}, 0, 0); }\n`);
          ws.openFile(`src/file${i % 4}.js`);
          ws.preview.rebuild();
          await new Promise((r) => setTimeout(r, 30));
        }
        ws.openFile("index.html");
        for (let i = 0; i < 200 && ws.preview.pending; i++) await new Promise((r) => setTimeout(r, 30));
        return count();
      });
      j.equal(grown.frames, 1, "one preview frame");
      j.ok(grown.marks <= 12 && grown.sources <= 12, `remembered pages: ${JSON.stringify(grown)}`);
      j.ok(grown.elements < 4000, `elements in the window: ${grown.elements}`);
    },
  },
];

// Code Studio: a click in the preview marks the code of exactly that element, and the caret in the code marks the
// element in the preview; before and after formatting, while the page is being edited, and for repeated elements.
import { codeProject } from "./code.journey.mjs";
import { installState } from "./lib.mjs";

const SECTIONS = Array.from({ length: 12 }, (_, i) => `<section class="card"><h2>Card</h2><p>Same text</p><button>More</button></section><!-- ${i} -->`).join("");
/** One line, as many tools write it: nothing but the offsets tells the elements apart. */
const ONE_LINE = `<!doctype html><html><head><title>T</title><link rel="stylesheet" href="style.css"></head><body><header><nav><a href="#">Home</a><a href="#">Home</a></nav></header><main>${SECTIONS}</main><footer><p>Imprint</p><p>Imprint</p></footer></body></html>\n`;
const CSS = "body{margin:0;font:16px/24px sans-serif}header,footer{padding:20px;background:#ddd}header p,footer p,h2,p{margin:0}.card{padding:10px}button{display:block}\n";

/** The page of the test, and window.sync: what the studio shows as selected on both sides. */
const project = async (files) => {
  const { ws } = window;
  await new Promise((ok) => {
    const wait = () => (ws.preview.current && !ws.preview.pending ? ok() : setTimeout(wait, 20));
    wait();
  });
  window.sync = {
    /** The nth element (from 0) that matches `test`, in the source as it is now. */
    el: (tag, n = 0) => ws.model.html(ws.page).elements.filter((e) => e.tag === tag).at(n),
    /** Is the preview showing the project as it is now? */
    ready: () => ws.preview.current && !ws.preview.pending && !ws.preview.patching && ws.preview.shown?.src === ws.web.text(ws.page),
    /** A point inside the nth element in the window, after scrolling the page to it. */
    async point(selector, n) {
      const found = (await ws.preview.probe("query", { selector, limit: 60 })).result;
      if (!found) return null; // the frame is busy
      const list = found.elements || found;
      const at = n < 0 ? list.length + n : n;
      const box = list[at].rect || list[at].box;
      ws.preview.scrollTo(0, box.y - 80);
      await new Promise((r) => setTimeout(r, 80));
      const y = (await ws.preview.probe("state")).result?.scroll.y;
      return y == null ? null : ws.preview.fromFrame(box.x + 3, box.y - y + 3);
    },
    /** What is marked: the selected element, the text selected in the editor and the highlighted code. */
    marked() {
      const cur = ws.current();
      const same = cur && ws.model.html(ws.page).elements.filter((e) => e.tag === cur.el.tag);
      return { file: ws.editors.active, element: cur ? `${cur.el.tag}:${same.indexOf(cur.el)}` : null, code: ws.editors.selectedText(), marks: [...document.querySelectorAll(".of-sync-el")].map((n) => n.textContent).join("") };
    },
  };
  return Object.keys(files || {}).length;
};
const open = async (j, files) => {
  await installState(j);
  await j.eval(codeProject, files);
  await j.eval(project, files);
};
const ready = (j) => j.until(() => window.sync.ready(), "the preview to follow");
const clickIn = async (j, selector, n = 0) => {
  // a press while the frame is exchanged for a new one reaches neither of them
  await j.until(() => !window.ws.preview.pending && !window.ws.preview.patching, "the preview to stand still");
  const p = await j.until((s, i) => window.sync.point(s, i), `a point in ${selector}`, 8000, selector, n);
  await j.eval(() => (window.ws.hoverId = undefined));
  // the frame is a process of its own: it takes a moment until the browser sends it the mouse
  for (let i = 0; i < 40 && (await j.eval(() => window.ws.hoverId === undefined)); i++) {
    await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    await j.s("Input.dispatchMouseEvent", { type: "mouseMoved", ...p });
    await j.settle();
  }
  await j.click(p);
};
/** Clicks the nth element in the preview and checks that the code marks its start tag and nothing else. */
const check = async (j, selector, n, name, code, why) => {
  await clickIn(j, selector, n);
  await j.until((want) => window.sync.marked().element === want, `${name} to be selected (${why})`, 3000, name).catch(async (err) => {
    throw new Error(`${err.message}: ${JSON.stringify(await j.eval(() => window.sync.marked()))}`);
  });
  await j.until((want) => window.sync.marked().marks === want, `only ${code} to be marked (${why})`, 3000, code).catch(async (err) => {
    throw new Error(`${err.message}: ${JSON.stringify(await j.eval(() => window.sync.marked())).slice(0, 400)}`);
  });
  j.equal((await j.eval(() => window.sync.marked())).code, code, `the code of ${name} is selected (${why})`);
};

export const journeys = [
  {
    name: "code-style-panel-classes",
    options: { studio: "code" },
    async run(j) {
      await open(j, { "index.html": ONE_LINE, "style.css": CSS });
      await ready(j);
      await clickIn(j, "footer", 0);
      const at = await j.until(() => {
        const el = document.querySelector(".of-selpill-add");
        if (!el?.offsetWidth) return null;
        const a = el.getBoundingClientRect();
        const b = el.closest(".of-panel, .of-dock").getBoundingClientRect();
        return { inside: a.left >= b.left && a.right <= b.right, top: a.top - b.top };
      }, "the field for a class");
      j.equal(at.inside && at.top < 200, true, "the field for a class stands at the top of the Style panel");
    },
  },
  {
    name: "code-sync-format",
    options: { studio: "code" },
    async run(j) {
      await open(j, { "index.html": ONE_LINE, "style.css": CSS });
      const all = async (why) => {
        await check(j, "footer", 0, "footer:0", "<footer>", why);
        await check(j, "header", 0, "header:0", "<header>", why);
        await check(j, "section", 7, "section:7", '<section class="card">', why);
        await check(j, "footer p", 1, "p:13", "<p>", why);
      };
      await all("one line");
      // the caret of the person stays in the header while they click in the preview
      await j.eval(() => {
        const { ws, sync } = window;
        ws.editors.focus();
        ws.editors.view.dispatch({ selection: { anchor: sync.el("nav").start + 2 } });
      });
      await all("with the caret in the header");
      await j.key("Alt+Shift+F");
      await j.until(() => window.ws.web.text("index.html").split("\n").length > 40, "the formatted page");
      await all("right after formatting");
      await ready(j);
      await all("formatted");
    },
  },
  {
    name: "code-sync-while-editing",
    options: { studio: "code" },
    async run(j) {
      await open(j, { "index.html": ONE_LINE, "style.css": CSS });
      // the preview still shows the page from before the edit when the click comes: the numbers of the elements moved
      await check(j, "header", 0, "header:0", "<header>", "before the edit");
      const at = await j.eval(() => window.sync.point("footer", 0));
      await j.eval(() => {
        const { ws, sync } = window;
        ws.editors.focus();
        const from = sync.el("header").start;
        ws.editors.view.dispatch({ changes: { from, insert: "<div><b>1</b><b>2</b><b>3</b></div>" }, userEvent: "input.type" });
        clearTimeout(ws.preview.timer); // as if it was busy: it follows with the next edit
      });
      await j.click(at);
      await j.until(() => window.sync.marked().element === "footer:0", "the footer, although the preview was one edit behind", 3000);
      await j.eval(() => window.ws.preview.rebuild());
      await ready(j);
      j.equal((await j.eval(() => window.sync.marked())).element, "footer:0", "and it stays selected when the preview has followed");
      // a new element in front of the selected one, written in the code: the selection stays where it was
      await j.eval(() => {
        const { ws, sync } = window;
        ws.editors.view.dispatch({ changes: { from: sync.el("footer").start, insert: "<footer><i>new</i></footer>" }, userEvent: "input.type" });
      });
      j.equal((await j.eval(() => window.sync.marked())).element, "footer:1", "the selected footer is the second one now");
      await ready(j);
      await check(j, "footer", 0, "footer:0", "<footer>", "the new footer");
      await check(j, "footer", 1, "footer:1", "<footer>", "the old footer");
      // changed in the preview: delete one of twelve equal cards, then take it back
      await check(j, "section", 3, "section:3", '<section class="card">', "before deleting");
      await j.eval(() => window.ws.deleteSelected());
      await ready(j);
      await check(j, "button", 3, "button:3", "<button>", "after deleting a card");
      await check(j, "footer p", 0, "p:11", "<p>", "after deleting a card");
      await j.eval(() => window.ws.undo());
      await ready(j);
      await check(j, "footer p", 0, "p:12", "<p>", "after undo");
    },
  },
  {
    name: "code-sync-caret",
    options: { studio: "code" },
    async run(j) {
      await open(j, { "index.html": ONE_LINE.replace(/></g, ">\n<"), "style.css": CSS });
      const caret = async (tag, n) => {
        await j.eval((t, i) => {
          const { ws, sync } = window;
          const { scrollDOM } = ws.editors.view;
          scrollDOM.scrollTop = ws.editors.view.lineBlockAt(sync.el(t, i).start).top - 60;
        }, tag, n);
        await j.settle();
        await j.click(await j.eval((t, i) => {
          const { ws, sync } = window;
          const c = ws.editors.view.coordsAtPos(sync.el(t, i).start + 2);
          return { x: c.left, y: (c.top + c.bottom) / 2 };
        }, tag, n));
      };
      const outlined = () => j.eval(async () => (await window.ws.preview.probe("outlined")).result);
      for (const [tag, n] of [["footer", 0], ["p", 13], ["section", 5], ["header", 0]]) {
        await caret(tag, n);
        await j.until((w) => window.sync.marked().element === w, `the caret in ${tag} ${n} to select it`, 3000, `${tag}:${n}`);
          j.equal(await outlined(), `${tag}:${n}`, `the preview outlines ${tag} ${n}`);
      }
      // a style changed elsewhere must not swallow the next click into the code
      await j.eval(() => window.ws.editors.applyChanges("style.css", [{ from: 0, to: 0, insert: "a{color:red}\n" }]));
      await caret("footer", 0);
      await j.until(() => window.sync.marked().element === "footer:0", "the footer after a change in another file", 3000);
      // typing: the element that was just written is the one the preview shows
      await j.eval(() => {
        const { ws, sync } = window;
        ws.editors.view.dispatch({ selection: { anchor: sync.el("footer").open.end } });
      });
      await j.type("<h3>New</h3>");
      await j.until(() => window.sync.marked().element === "h3:0" || window.sync.marked().element === "footer:0", "the new heading", 3000);
      await ready(j);
      j.equal(await outlined(), (await j.eval(() => window.sync.marked())).element, "the outline follows the edit");
    },
  },
  {
    name: "code-sync-scripts",
    options: { studio: "code" },
    async run(j) {
      const made = `document.querySelector("main").insertAdjacentHTML("beforeend", '<aside class="made" style="height:60px">By a script</aside>');
const copy = document.querySelector("section").cloneNode(true);
copy.id = "copy";
document.querySelector("main").append(copy);
document.body.insertAdjacentHTML("beforeend", "<" + "address" + " style='display:block;height:50px'>" + "Nowhere" + "</address>");
`;
      await open(j, { "index.html": ONE_LINE.replace("</body>", '<script src="made.js"></script></body>'), "style.css": CSS, "made.js": made });
      const said = () => j.until(() => [...document.querySelectorAll(".of-toast, sl-alert")].some((n) => /made by a script/i.test(n.textContent)), "a message that a script made the element", 3000);
      // written word for word in one place of the project: that place
      await clickIn(j, "aside.made", 0);
      await j.until(() => window.ws.editors.active === "made.js" && /^<aside class="made"/.test(window.ws.editors.selectedText()), "the line of the script that makes the element", 3000).catch(async (err) => { throw new Error(err.message + JSON.stringify(await j.eval(() => ({ ...window.sync.marked(), toast: document.querySelector("sl-alert")?.textContent })))); });
      await j.eval(() => window.ws.openFile("index.html"));
      // a copy of an element: the element it was copied from, and a word about it
      await clickIn(j, "#copy", 0);
      await j.until(() => window.sync.marked().element === "section:0", "the element the copy was made from", 3000);
      await said();
      // no source at all: nothing is marked rather than something wrong
      await clickIn(j, "address", 0);
      await j.until(() => window.sync.marked().element === null && window.sync.marked().marks === "", "no wrong place in the code", 3000);
    },
  },
];

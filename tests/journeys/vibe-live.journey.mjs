// The assistant at work, seen by the person (docs/vibe-studio.md ▸ "Watching the assistant work"): the sentence, the mark
// on the canvas, Follow, and undoing single steps. The model is a script in the page; nothing leaves the machine.
import { installState, officeFixture } from "./lib.mjs";

/** window.vibe: send(calls) starts a run that waits for next() before each call; idle() waits for its end. */
function fakeModel() {
  return (async () => {
    const app = window.openfini;
    const [{ getVibeHub }, { createMockProvider }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/providers/mock.js")]);
    const hub = getVibeHub(app);
    let calls = [];
    let open = null;
    let gate = Promise.resolve();
    const close = () => (gate = new Promise((r) => (open = r)));
    hub.providerFor = async () => createMockProvider({
      script: async function* () {
        await gate;
        const c = calls.shift();
        if (!c) return yield { type: "text", delta: "Done." };
        close();
        yield { type: "tool_call", name: c[0], input: c[1] };
      },
    });
    hub.active.setOverrides({ approval: "auto" });
    const failed = [];
    hub.active.on("event", (ev) => ev.type === "tool_end" && ev.isError && failed.push(`${ev.name}: ${JSON.stringify(ev.result).slice(0, 300)}`));
    window.vibe = {
      hub, failed,
      send: (list) => ((calls = list), close(), void hub.active.send("Go on")),
      next: () => open(),
      steps: () => hub.active.stepsOf(hub.active.runId),
      marks: () => [...document.querySelectorAll(".of-aimark")].map((m) => m.getBoundingClientRect().toJSON()),
    };
  })();
}
const next = (j) => j.eval(() => void window.vibe.next());
const done = async (j, n) => {
  await j.until((k) => window.vibe.steps().length >= k || window.vibe.failed.length, `step ${n}`, 15000, n);
  j.equal((await j.eval(() => window.vibe.failed)).join("; "), "", "no tool failed");
};
const finish = async (j) => {
  await next(j);
  await j.until(() => !window.vibe.hub.running.length, "the end of the run");
};
const pill = () => document.querySelector(".of-aipill:not(.hidden) .of-aipill__text")?.textContent;
/** The marks lie on the canvas of the open studio, in the visible part. */
const markSeen = () => {
  const m = window.vibe.marks()[0];
  const x = m && document.elementsFromPoint(m.left + m.width / 2, m.top + m.height / 2);
  return m && m.width > 3 && x?.length ? m : null;
};

const text = (s, y = 40) => ["add_text", { text: s, x: 40, y, fontSize: 64 }];
const rect = (name, x, y) => ["add_shape", { type: "rect", x, y, w: 80, h: 60, name }];

export const journeys = [
  {
    name: "vibe-live-follow",
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" });
        const { doc } = window.openfini;
        doc.addPage();
        doc.history.clear();
      });
      await j.eval(fakeModel);
      await j.eval((a) => window.vibe.send(a), [text("Hello"), rect("Far", 60, 60), rect("Left", 5000, 4000), rect("Again", 60, 300)]);
      await next(j);
      await done(j, 1);
      await j.until(() => document.querySelector(".of-aipill:not(.hidden) .of-aipill__text")?.textContent === "Placing the headline on page 1", "the sentence in the pill");
      const at = await j.until(markSeen, "the mark");
      const want = await j.eval(async () => {
        const { pageBounds } = await import("/src/core/transform.js");
        const app = window.openfini;
        const n = app.page.root.children.at(-1);
        const b = pageBounds(n);
        const o = app.cv.stage.getBoundingClientRect();
        const [x, y] = app.pageToScreen(b.x, b.y);
        return { left: Math.round(o.left + x - 3), top: Math.round(o.top + y - 3) };
      });
      j.ok(Math.abs(at.left - want.left) < 2 && Math.abs(at.top - want.top) < 2, `the mark is around the layer (${JSON.stringify([at, want])})`);
      await j.shot("vector");
      // far away: the view goes there
      await next(j);
      await done(j, 2);
      await next(j);
      await done(j, 3);
      await j.until(markSeen, "the far layer in view");
      j.equal(await j.eval(() => document.querySelector(".of-aipill .of-follow").getAttribute("aria-checked")), "true", "still following");
      // the person pans: the view is theirs
      const c = await j.eval(() => { const r = window.openfini.cv.stage.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
      await j.s("Input.dispatchMouseEvent", { type: "mouseWheel", ...c, deltaX: 0, deltaY: 300 });
      await j.until(() => document.querySelector(".of-aipill .of-follow").getAttribute("aria-checked") === "false", "follow off after panning");
      const view = () => { const v = window.openfini.view; return `${v.panX},${v.panY},${v.zoom}`; };
      await j.settle();
      const mine = await j.eval(view);
      await next(j);
      await done(j, 4);
      await j.eval(() => new Promise((r) => setTimeout(r, 700)));
      j.equal(await j.eval(view), mine, "the view stays where the person put it");
      await j.click(".of-aipill .of-follow");
      await j.until(() => window.openfini.view.panX && window.vibe.marks().length, "the place again");
      const follow = () => document.querySelector(".of-aipill .of-follow").getAttribute("aria-checked");
      j.equal(await j.eval(follow), "true", "following again");
      // the switch by keyboard: off and on
      await j.eval(() => document.querySelector(".of-aipill .of-follow").focus());
      for (const want of ["false", "true"]) {
        for (const type of ["keyDown", "keyUp"]) await j.s("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32, text: type === "keyDown" ? " " : undefined });
        await j.until((w) => document.querySelector(".of-aipill .of-follow").getAttribute("aria-checked") === w, `follow ${want} with the space bar`, 5000, want);
      }
      // an edit of the person lets go as well
      await j.eval(() => { const { doc, page } = window.openfini; doc.set(page.root.children[0], { opacity: 0.5 }, "Mine"); });
      await j.until(() => document.querySelector(".of-aipill .of-follow").getAttribute("aria-checked") === "false", "follow off after an edit");
      await j.eval(() => window.vibe.hub.stopAll());
      await finish(j);
      await j.until(() => !document.querySelector(".of-aimark"), "the marks to go", 6000);
      j.ok(!(await j.eval(pill)), "the pill is gone");
    },
  },
  ...[["", { width: 1280, height: 800 }], ["-400", { width: 400, height: 780 }]].map(([size, view]) => ({
    name: `vibe-live-steps${size}`,
    options: { view },
    async run(j) {
      await installState(j);
      await j.eval(async () => void (await window.jt.tool("new_document", { name: "Flyer", width: 800, height: 600, studio: "vector" })));
      await j.eval(fakeModel);
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(() => document.querySelector(".of-composer"), "the chat");
      await j.eval((a) => window.vibe.send(a), [rect("One", 0, 0), rect("Two", 100, 0), rect("Three", 200, 0)]);
      for (let i = 1; i <= 3; i++) {
        await next(j);
        await done(j, i);
      }
      await j.until(() => document.querySelector(".of-vnow:not(.hidden) strong")?.textContent === "Placing “Three”", "the sentence in the Now line");
      await j.shot("now-line");
      const fits = () => [".of-vnow", ".of-vsum"].map((s) => document.querySelector(s)).filter((e) => e && window.jt.visible(e)).every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth + 1; });
      j.ok(await j.eval(fits), "the Now line fits");
      await finish(j);
      await j.click(".of-vsteps summary");
      await j.until(() => document.querySelectorAll(".of-vsteps__row").length === 3, "the steps");
      j.ok(await j.eval(fits), "the steps fit");
      const undo = (n) => j.click(`.of-vsteps__row:nth-child(${n}) .of-btn`);
      const names = () => window.openfini.page.root.children.map((n) => n.name).join();
      await undo(2);
      await j.until(() => window.openfini.page.root.children.length === 2, "the undo");
      j.equal(await j.eval(names), "One,Three", "only the middle step is gone");
      await j.shot("steps");
      await undo(2);
      await j.until(() => window.openfini.page.root.children.length === 3, "the step to come back");
      j.equal(await j.eval(names), "One,Two,Three", "it is back in its place");
      // the person changed the layer: the step stays, and the list says why
      await j.eval(() => { const { doc, page } = window.openfini; doc.set(page.root.children[0], { x: 33 }, "Mine"); });
      await undo(1);
      await j.until(() => document.querySelector(".of-vsteps__note")?.textContent.includes("That edit stays"), "the reason");
      j.equal(await j.eval(() => window.openfini.page.root.children[0].x), 33, "the edit of the person");
      await j.shot("steps-reason");
    },
  })),
  ...[
    ["document", ["office_insert_blocks", { markdown: "A new paragraph", position: "end" }]],
    ["sheet", ["sheet_write_range", { start: "B40", values: [[1, 2], [3, 4]] }]],
    ["slides", ["slides_add_slide", { layout: "title", title: "New" }], ["slides_add_shape", { slide: "2", shape: "ellipse", x: 100, y: 100, w: 200, h: 100 }]],
    ["board", ["board_add_sticky", { text: "Idea", x: 6000, y: 4000 }]],
    ["scene", ["scene_add_layer", { type: "text", text: "Hi", start: 1, dur: 2 }]],
    ["proto", ["proto_create", { nodes: [{ type: "frame", name: "Card", x: 9000, y: 5000, w: 200, h: 100, fill: "#ff0000" }], select: false }]],
  ].map(([kind, ...calls]) => ({
    name: `vibe-live-${kind}`,
    options: { prefs: { labsProto: true, labsWorld: true } },
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, kind);
      await j.eval(fakeModel);
      await j.eval((a) => window.vibe.send(a), calls);
      for (let i = 1; i <= calls.length; i++) {
        await next(j);
        await done(j, i);
      }
      await j.until(markSeen, "the mark");
      j.ok(await j.until(pill, "the pill"), "the sentence");
      j.ok(await j.eval(() => { const bar = document.querySelector(".of-proto-tools")?.getBoundingClientRect(); return !bar?.height || document.querySelector(".of-aipill").getBoundingClientRect().bottom <= bar.top; }), "the pill leaves the tools free");
      await j.shot(kind);
      await finish(j);
      const before = await j.eval(() => window.openfini.doc.history.index);
      await j.eval(async () => { const s = window.vibe.hub.active; const r = await s.undoStep(s.stepsOf(s.runId).at(-1)); if (!r.undone) throw new Error(JSON.stringify(r.blockers.map((b) => b.by))); });
      j.equal(await j.eval(() => window.openfini.doc.history.index), before + 1, "the undo is one step");
    },
  })),
  {
    name: "vibe-live-world",
    options: { prefs: { labsWorld: true } },
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        await (await import("/src/world/host.js")).newWorld(window.openfini);
      });
      await j.until(() => !!window.openfini.worldUI?.view, "the World studio");
      await j.eval(fakeModel);
      await j.eval((a) => window.vibe.send(a), [["world_create", { objects: [{ type: "box", name: "Tower", size: [2, 6, 2], position: [80, 3, 0] }] }], ["world_create", { objects: [{ type: "sphere", name: "Ball", radius: 1, position: [-60, 1, 0] }] }]]);
      await next(j);
      await done(j, 1);
      await j.until(() => document.querySelector(".of-aipill__text")?.textContent === "Placing “Tower”", "the sentence");
      await j.until(markSeen, "the mark around the far tower");
      await j.shot("world");
      await next(j);
      await done(j, 2);
      await j.until(markSeen, "the mark around the ball");
      await finish(j);
      const left = await j.eval(async () => {
        const { hub } = window.vibe;
        const s = hub.active;
        const r = await s.undoStep(s.stepsOf(s.runs.at(-1).run)[0]);
        const names = Object.values(window.openfini.worldUI.model().nodes).map((n) => n.name);
        return [r.undone, names.includes("Tower"), names.includes("Ball")].join();
      });
      j.equal(left, "1,false,true", "the first step goes alone");
    },
  },
  {
    name: "vibe-live-panel",
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "slides");
      await j.eval(fakeModel);
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(() => document.querySelector(".of-vcv__pages, .of-vcv__img[src]"), "the Canvas panel");
      await j.eval((a) => window.vibe.send(a), [["slides_add_slide", { layout: "title", title: "New" }], ["slides_add_shape", { slide: "2", shape: "ellipse", x: 100, y: 100, w: 200, h: 100 }]]);
      for (let i = 1; i <= 2; i++) {
        await next(j);
        await done(j, i);
      }
      await j.until(() => document.querySelector(".of-vcv__pages")?.value === "1", "the panel to show the second slide");
      await j.until(markSeen, "the mark in the panel");
      await j.shot("panel");
      await finish(j);
    },
  },
  {
    name: "vibe-live-code",
    async run(j) {
      await j.eval(fakeModel);
      const lines = Array.from({ length: 200 }, (_, i) => `.c${i} { top: ${i}px; }`).join("\n");
      await j.eval((a) => window.vibe.send(a), [["create_website", { name: "Site", files: { "index.html": "<h1>Hi</h1>", "style.css": lines } }], ["edit_file", { path: "style.css", oldText: "top: 180px", newText: "top: 1px" }]]);
      await next(j);
      await done(j, 0);
      await j.until(() => window.openfini.doc.web && window.openfini.studio === "code" && !!window.openfini.codeUI?.editors?.view, "the Code studio");
      await next(j);
      await done(j, 1);
      await j.until(markSeen, "the mark on the line");
      j.equal(await j.eval(() => window.openfini.codeUI.editors.active), "style.css", "the file is open");
      await j.shot("code");
      await finish(j);
    },
  },
];

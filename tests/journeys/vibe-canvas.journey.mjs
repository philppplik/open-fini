// The Canvas panel of the Vibe Studio shows every studio: a picture of the document, its pages, screens, cameras or
// patterns, and what moves can be played (docs/vibe-studio.md ▸ "Canvas"). Before / after works everywhere.
import { installState, officeFixture } from "./lib.mjs";

/** The panel shows a picture that is not one plain color. */
const seen = () => {
  const c = document.querySelector(".of-vcv__paper:not(.hidden) canvas.of-vcv__img:not(.hidden)");
  if (!c?.width || !c.checkVisibility({ checkVisibilityCSS: true })) return false;
  const px = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  const colors = new Set();
  for (let i = 0; i < px.length; i += 4 * 97) colors.add(`${px[i] >> 4},${px[i + 1] >> 4},${px[i + 2] >> 4}`);
  return colors.size > 2;
};
const show = async (j, name, sees = true) => {
  await j.eval(() => window.openfini.setStudio("vibe"));
  if (sees) await j.until(seen, `a picture of ${name}`, 40000);
  await j.shot(name);
};
const labels = () => [...document.querySelectorAll(".of-vcv__pages:not(.hidden) option")].map((o) => o.textContent);
const openIn = () => document.querySelector(".of-vcv__open")?.textContent;
const clock = () => document.querySelector(".of-vcv__time:not([hidden]) .of-vcv__clock")?.textContent || "";

export const journeys = [
  {
    name: "vibe-canvas-studios",
    options: { view: { width: 1280, height: 900 } },
    timeout: 160000,
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        const app = window.openfini;
        for (const k of ["labsProto", "labsWorld", "labsSound"]) app.setPref(k, true);
        app.setStudio("vibe");
      });
      // nothing open: a new document of every studio is one click away
      await j.until(() => document.querySelectorAll(".of-vcv__new button").length >= 9, "New for every studio");
      await j.shot("empty");

      // Sound: a beat begins with its pads; the tracks are the first entry
      await j.eval(async () => void (await import("/src/sound/index.js")).newSound(window.openfini, { start: "beat" }));
      await show(j, "sound-pads");
      j.ok(/Sound/.test(await j.eval(openIn)), "Open in Sound");
      j.ok((await j.eval(labels)).length >= 2, "tracks and patterns");
      await j.eval(() => { const s = document.querySelector(".of-vcv__pages"); s.value = "0"; s.dispatchEvent(new Event("change")); });
      await j.until(() => !document.querySelector(".of-vcv__playhead").hidden, "the line of the song");
      const before = await j.eval(clock);
      await j.click(".of-vcv__time button");
      await j.until((c) => (document.querySelector(".of-vcv__clock").textContent !== c), "the song plays", 15000, before);
      await j.shot("sound-tracks");
      await j.click(".of-vcv__time button");

      // Scene: a frame, and playing changes it
      await j.eval(async () => void (await import("/src/scene/host.js")).newScene(window.openfini, { template: "title" }));
      await j.until(() => window.openfini.doc?.office?.kind === "scene", "a film");
      await j.eval(() => {
        const app = window.openfini;
        window.t0 = app.doc.office.model;
        app.doc.office.view.scene = { ...(app.doc.office.view.scene || {}), t: 1.5 };
      });
      await show(j, "scene");
      j.ok(/Scene/.test(await j.eval(openIn)), "Open in Scene");
      const at = await j.eval(clock);
      await j.click(".of-vcv__time button");
      await j.until((c) => document.querySelector(".of-vcv__clock").textContent !== c, "the film plays", 15000, at);
      await j.click(".of-vcv__time button");
      const still = await j.eval(clock);
      await new Promise((r) => setTimeout(r, 1300));
      j.equal(await j.eval(clock), still, "Stop stops");

      // Proto: every screen is a page
      await newProto(j);
      await show(j, "proto");
      j.ok(/Proto/.test(await j.eval(openIn)), "Open in Proto");
      j.ok((await j.eval(labels)).length >= 2, "the screens");

      // World: the cameras; a scene that does not move has no time bar and draws nothing more
      await j.eval(async () => void (await import("/src/world/host.js")).newWorld(window.openfini, { starter: "studio" }));
      // without a graphics chip the first picture takes 6 to 9 seconds: the panel says what it does until then
      await j.eval(() => {
        window.told = false;
        const timer = setInterval(() => (window.told ||= /Drawing the preview/.test(document.querySelector(".of-vcv")?.innerText || "")), 20);
        setTimeout(() => clearInterval(timer), 45000);
      });
      await show(j, "world");
      j.equal(await j.eval(() => window.told), true, "the panel says that it draws");
      j.ok(/World/.test(await j.eval(openIn)), "Open in World");
      await j.until(() => document.querySelector(".of-vcv__time").hidden, "nothing to play");
      await j.eval(() => {
        window.draws = 0;
        const g = CanvasRenderingContext2D.prototype;
        const put = g.putImageData;
        window.drawn = performance.now();
        g.putImageData = function (...a) { window.draws++; window.drawn = performance.now(); return put.apply(this, a); };
      });
      // after opening it draws once more, up to seconds later on a slow computer; from then on it must be quiet
      await j.until(() => performance.now() - window.drawn > 5000, "the drawing to come to rest", 30000);
      await j.eval(() => (window.draws = 0));
      await new Promise((r) => setTimeout(r, 5000));
      j.equal(await j.eval(() => window.draws), 0, "nothing is drawn while nothing changes");
    },
  },
  {
    // the assistant goes on to slide 2 while the picture of slide 1 is still being drawn: the panel goes with it
    name: "vibe-canvas-late-picture",
    async run(j) {
      await installState(j);
      await j.eval(officeFixture, "slides");
      await j.eval(async () => {
        const { canvasView } = await import("/src/ui/vibe/canvas-views.js");
        const { model } = window.openfini.doc.office;
        window.openfini.doc.office.model = { ...model, slides: [...model.slides, { ...structuredClone(model.slides[0]), id: "second" }] };
        const view = canvasView(window.openfini.doc);
        const real = view.picture;
        window.drawings = [];
        view.picture = async (...a) => {
          const r = await real(...a);
          await new Promise((go) => window.drawings.push({ index: a[3].index, go }));
          return r;
        };
        window.openfini.setStudio("vibe");
      });
      await j.until(() => window.drawings.length === 1, "the first drawing");
      await j.eval(() => (window.openfini.vibeHub.canvas.showIndex(1), window.drawings[0].go()));
      await j.until(() => window.drawings.length === 2, "the next drawing");
      j.equal(await j.eval(() => window.drawings[1].index), 1, "the second slide is drawn");
      await j.eval(() => window.drawings[1].go());
      await j.until(() => document.querySelector(".of-vcv__pages")?.value === "1", "the second slide in the list");
    },
  },
  {
    name: "vibe-canvas-run",
    options: { view: { width: 1280, height: 900 }, lang: "de", theme: "dark" },
    timeout: 120000,
    async run(j) {
      await installState(j);
      await j.eval(() => ["labsProto", "labsWorld"].forEach((k) => window.openfini.setPref(k, true)));
      await newProto(j);
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(seen, "the first screen", 40000);
      // the assistant changes a layer of the third screen: the panel goes there and frames it, and before / after works
      const target = await j.eval(async () => {
        const app = window.openfini;
        const { getVibeHub } = await import("/src/vibe/hub.js");
        const hub = getVibeHub(app);
        const m = app.doc.office.model;
        const tops = [...document.querySelectorAll(".of-vcv__pages option")].map((o) => o.textContent.split(" · ").at(-1));
        const top = Object.values(m.nodes).find((n) => n.parent == null && n.name === tops[2]);
        const node = Object.values(m.nodes).find((n) => n.parent === top.id && n.type === "text") || Object.values(m.nodes).find((n) => n.parent === top.id);
        let sent = false;
        hub.providerFor = async () => ({
          async *stream() {
            const calls = sent ? [] : [{ type: "tool_use", id: "c1", name: "call_tool", input: { name: "proto_update", args: { updates: [{ id: node.id, set: { opacity: 0.3 } }] } } }];
            sent = true;
            for (const c of calls) yield { ...c, type: "tool_call" };
            if (!calls.length) yield { type: "text", delta: "Done." };
            yield { type: "done", message: { role: "assistant", content: calls.length ? calls : [{ type: "text", text: "Done." }] }, stopReason: calls.length ? "tool_use" : "end" };
          },
        });
        hub.active.setOverrides({ approval: "auto" });
        await hub.active.send("Make it lighter");
        return { ran: JSON.stringify(hub.active.chat.messages).slice(0, 1800), opacity: app.doc.office.model.nodes[node.id].opacity };
      });
      j.equal(target.opacity, 0.3, `the layer changed: ${target.ran}`);
      await j.until(() => document.querySelector(".of-vcv__pages").value === "2", "the panel goes to the changed screen");
      await j.until(() => document.querySelectorAll(".of-vcv__ring").length >= 1, "a ring around the changed layer");
      await j.shot("ring");
      await j.click(".of-vcv__btn[aria-pressed=false]");
      await j.until(() => document.querySelector(".of-vcv__paper.comparing .of-vcv__before")?.naturalWidth > 0, "before and after");
      await j.shot("before-after");
      const [stage, slider] = await j.eval(() => [".of-vcv__stage", ".of-vcv__slider"].map((s) => document.querySelector(s).getBoundingClientRect().toJSON()));
      j.ok(slider.top >= stage.bottom, "the slider does not cover the picture");
      await j.click(".of-vcv__btn[aria-pressed=true]");
      await j.click(".of-vcv__time button");
      await j.until(() => !!document.querySelector(".of-proto-player"), "the prototype plays");
      await j.key("Escape");

      // a scene that its studio has open is drawn by the renderer of the studio
      await j.eval(async () => void (await import("/src/world/host.js")).newWorld(window.openfini, { starter: "studio" }));
      await j.until(async () => {
        const { mounted } = await import("/src/studios/mounted.js");
        const ws = mounted.get(window.openfini.doc);
        if (!ws) return false;
        if (!ws.counted) {
          const own = ws.picture;
          ws.counted = true;
          ws.picture = async (o) => { const r = await own(o); window.shots = (window.shots || 0) + (r ? 1 : 0); return r; };
        }
        return true;
      }, "the mounted World");
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(seen, "the scene", 40000);
      j.ok(await j.eval(() => window.shots >= 1), "one renderer");
    },
  },
  {
    name: "vibe-canvas-narrow",
    options: { view: { width: 390, height: 844 }, lang: "de" },
    timeout: 60000,
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        const app = window.openfini;
        app.setPref("labsSound", true);
        (await import("/src/sound/index.js")).newSound(app, { start: "beat" });
        app.setStudio("vibe");
      });
      await j.until(() => !!document.querySelector(".of-vchat"), "the chat");
      await new Promise((r) => setTimeout(r, 700));
      j.ok(await j.eval(() => document.querySelector(".of-vchat")?.checkVisibility()), "the chat stays");
      await j.eval(() => window.openfini.dock.toggleDrawer("right"));
      await j.until(seen, "the pads", 20000);
      await j.shot("panel");
      const wide = await j.eval(() => document.documentElement.scrollWidth);
      j.ok(wide <= 390, `no sideways scrolling: ${wide}`);
    },
  },
];

async function newProto(j) {
  await j.eval(async () => void (await window.jt.tool("proto_new", { starter: "mobile" })));
  await j.until(() => window.openfini.doc?.office?.kind === "proto", "a design");
}

// What a person opens stays open, with its focus, while a studio works on by itself: a song that plays scrolls its timeline and
// an answer that arrives scrolls its chat. Only the person's own scrolling of what a menu belongs to takes the menu away.
import { installState } from "./lib.mjs";

const HOLD = 15000; // how long everything has to stay
const LOOK = { lang: "de", theme: "dark", view: { width: 1536, height: 980 } };

/** What is open and where the focus is; `null` when the popover is gone. */
const state = (j, sel) => j.eval((s) => {
  const box = [...document.querySelectorAll(s)].find(window.jt.visible);
  let a = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return box ? { inside: box.contains(document.activeElement), focus: `${a?.tagName}.${a?.className}` } : null;
}, sel);

/** Counts what scrolls by itself inside `sel`. */
const countScrolls = (j, sel) => j.eval((s) => {
  window.scrolls = 0;
  document.addEventListener("scroll", (e) => e.target.closest?.(s) && window.scrolls++, true);
}, sel);

/** Opens something, lets the studio scroll by itself for a while and expects the popover unchanged. */
async function stays(j, name, sel, open, hold) {
  await open();
  await j.until((s) => [...document.querySelectorAll(s)].some(window.jt.visible), `${name} opens`, 5000, sel);
  await j.settle();
  const first = await state(j, sel);
  const from = await j.eval(() => window.scrolls);
  const end = Date.now() + hold;
  while (Date.now() < end) {
    const now = await state(j, sel);
    j.ok(now, `${name} is still open after ${((hold - (end - Date.now())) / 1000).toFixed(1)} s`);
    j.equal(now.focus, first.focus, `${name} keeps its focus`);
    await j.settle();
  }
  j.ok((await j.eval(() => window.scrolls)) > from, `something scrolled by itself while ${name} was open`);
}

const close = (j, sel) => j.key("Escape").then(() => j.until((s) => ![...document.querySelectorAll(s)].some(window.jt.visible), "it closes", 5000, sel));

export const journeys = [
  {
    name: "menus-stay-sound",
    timeout: 180000,
    options: { ...LOOK, prefs: { labsSound: true, tours: false } },
    async run(j) {
      await installState(j);
      await j.eval(() => window.openfini.setStudio("sound"));
      await j.click('[data-start="song"]');
      await j.until(() => document.querySelectorAll(".of-sound-tracks [role=row]").length === 4, "the song");
      await j.eval(() => {
        const u = window.openfini.soundUI;
        u.set({ loopMode: "song" });
        u.timeline.zoom(u.timeline.view.zoom * 12); // close enough that the timeline has to follow the song
      });
      await countScrolls(j, ".of-sound");
      await j.click(".of-sound-transport__play");
      await j.until(() => window.scrolls > 3, "the timeline follows the song", 30000);

      const row = ".of-sound-tracks .of-sound-row__name";
      await stays(j, "the menu of a track", ".of-ctxmenu.open", () => j.click(row, { button: "right" }), HOLD);
      await close(j, ".of-ctxmenu.open");
      await stays(j, "a menu of the menu bar", "sl-dropdown[open]", () => j.click(".of-menubar of-menubtn, .of-menubar button"), HOLD);
      await close(j, "sl-dropdown[open]");
      await stays(j, "the hint of a button", ".of-tip.show", () => j.eval(() => document.querySelector(".of-sound-transport__play").dispatchEvent(new PointerEvent("pointerover", { bubbles: true }))), HOLD);
    },
  },
  {
    name: "menus-stay-vibe",
    timeout: 240000,
    options: { ...LOOK, prefs: { tours: false } },
    async run(j) {
      await installState(j);
      await j.eval(() => window.openfini.setStudio("vibe"));
      await j.until(() => document.querySelector(".of-composer"), "the chat");
      await j.eval(async () => {
        const hub = (await import("/src/vibe/hub.js")).getVibeHub(window.openfini);
        hub.providerFor = async () => ({
          async *stream(_request, { signal } = {}) {
            for (let i = 0; i < 1e5 && !signal?.aborted; i++) {
              yield { type: "text", delta: `Line ${i}\n\n` };
              await new Promise((r) => setTimeout(r, 60));
            }
            yield { type: "done", message: { role: "assistant", content: [{ type: "text", text: "x" }] }, stopReason: "end" };
          },
        });
        void hub.active.send("Go").catch(() => {});
      });
      await countScrolls(j, "*");
      await j.until(() => window.scrolls > 10, "the chat follows the answer", 60000);
      const elsewhere = { x: 330, y: 62 }; // Escape would also stop the answer
      const menu = ".of-ctxmenu.open";
      for (const [name, sel, target] of [
        ["how much is asked", menu, ".of-composer__mode"],
        ["the models", ".of-modelpop", ".of-composer__model"],
      ]) {
        await stays(j, name, sel, () => j.click(target), HOLD);
        await j.click(elsewhere);
        await j.until((s) => !document.querySelector(s), "it closes", 5000, sel);
      }
    },
  },
  {
    name: "menus-stay-person",
    options: LOOK,
    async run(j) {
      await installState(j);
      // a box that scrolls, with a button in it, next to another one
      await j.eval(async () => {
        const { showContextMenu } = await import("/src/ui/menus.js");
        const box = (id, left) => {
          const d = document.createElement("div");
          d.id = id;
          d.style.cssText = `position:fixed;z-index:99;left:${left}px;top:300px;width:200px;height:200px;overflow:auto;background:#333`;
          d.innerHTML = '<div style="height:2000px;padding-top:60px"><button>Menu</button></div>';
          document.body.append(d);
          d.querySelector("button").onclick = (e) => showContextMenu(window.openfini, e.clientX + 300, 300, [{ label: "One", run() {} }]);
        };
        box("mine", 300);
        box("other", 900);
      });
      const open = () => j.eval(() => !!document.querySelector(".of-ctxmenu.open"));
      const wheel = (x) => j.s("Input.dispatchMouseEvent", { type: "mouseWheel", x, y: 450, deltaX: 0, deltaY: 40 });
      const top = (id) => j.eval((i) => document.getElementById(i).scrollTop, id);
      await j.click("#mine button");
      j.ok(await open(), "the menu opens");
      await j.eval(() => (document.getElementById("mine").scrollTop = 5));
      await j.settle();
      j.ok(await open(), "it stays when the app scrolls");
      await wheel(1000);
      await j.until(() => document.getElementById("other").scrollTop > 0, "the other box scrolls");
      await j.settle();
      j.ok(await open(), "it stays when the person scrolls something else");
      const before = await top("mine");
      await wheel(320);
      await j.until((b) => document.getElementById("mine").scrollTop > b, "its own box scrolls", 5000, before);
      await j.until(() => !document.querySelector(".of-ctxmenu.open"), "it closes when the person scrolls its button away", 5000);
    },
  },
];

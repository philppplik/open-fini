// "Explain…" on the whiteboard: a ready explanation is written by hand, can be paused, stepped and played again, is one
// undo step, stays playable in the document, and nothing of it is offered while the Labs switch is off.
import { installState, officeFixture } from "./lib.mjs";

const open = async (j) => {
  await installState(j);
  await j.eval(officeFixture, "board");
  await j.until(() => document.querySelector(".of-board__stage")?.clientWidth > 300, "whiteboard");
  await j.until(() => window.openfini.commands.has("board.playExplanation"), "board commands");
};
const look = () => {
  const ui = window.openfini.officeUI;
  const els = Object.values(window.openfini.doc.office.model.elements);
  const p = ui.player;
  const ink = els.filter((e) => e.type === "ink");
  return { ink: ink.length, frames: els.filter((e) => e.explain).length, open: !!p, playing: !!p?.playing, done: !!p?.done, time: p?.time ?? null, hidden: p ? ink.filter((e) => p.hides(e)).length : 0, say: document.querySelector(".of-xplay__say")?.textContent || "", where: document.querySelector(".of-xplay__where")?.textContent || "", main: document.querySelector(".of-xplay__main")?.getAttribute("aria-label") || "", play: document.querySelectorAll(".of-board__play:not([hidden])").length };
};

export const journeys = [
  {
    name: "board-explain",
    options: { studio: "office", lang: "de", prefs: { labsExplain: true } },
    async run(j) {
      await open(j);
      await j.click('[data-control="board.explain"]');
      await j.until(() => document.querySelectorAll("sl-dialog[open] .of-xdlg__item").length >= 7, "ready explanations");
      await j.settle();
      await j.shot("dialog");
      await j.click("sl-dialog[open] .of-xdlg__item");
      await j.until(() => window.openfini.officeUI.player?.time > 1, "the pen writes");
      let v = await j.eval(look);
      j.ok(v.ink > 10 && v.playing && v.hidden > 5, `written bit by bit (${v.hidden} of ${v.ink} still to come)`);
      j.equal(v.main, "Pausieren", "the main button pauses");

      // the keyboard: Space pauses, the arrows go step by step
      await j.key("Space");
      v = await j.eval(look);
      j.ok(!v.playing, "Space pauses");
      await j.key("ArrowRight", 3);
      v = await j.eval(look);
      j.ok(/Schritt \d von \d/.test(v.where), `says where it is (${v.where})`);
      j.ok(/falten/.test(v.say), `the sentence of the step (${v.say})`);
      const three = v.hidden;
      await j.shot("step");
      await j.key("ArrowLeft");
      v = await j.eval(look);
      j.ok(v.hidden > three, "a step back takes the last step away");

      // four times as fast to the end, then again
      await j.eval(() => {
        const s = document.querySelector(".of-xplay__speed");
        s.value = "4";
        s.dispatchEvent(new Event("change"));
      });
      await j.key("Space");
      await j.until(() => window.openfini.officeUI.player.time > 20, "goes on");
      await j.shot("writing");
      await j.until(() => window.openfini.officeUI.player.done, "the end", 30000);
      v = await j.eval(look);
      j.equal([v.hidden, v.main], [0, "Nochmal abspielen"], "all is there and can be played again");
      await j.settle();
      await j.shot("done");
      await j.key("Escape");
      v = await j.eval(look);
      j.ok(!v.open && v.play === 1, "Escape closes, the frame keeps a Play button");
      await j.eval(() => window.openfini.officeUI.zoomTo(4));
      await j.settle();
      await j.shot("close-up");
      await j.eval(() => window.openfini.officeUI.fit());
      await j.settle();
      await j.click(".of-board__play");
      await j.until(() => window.openfini.officeUI.player?.playing, "plays from the frame");
      await j.run("edit.undo");
      v = await j.eval(look);
      j.equal([v.ink, v.frames, v.open], [0, 0, false], "one undo takes the whole explanation away and closes it");
    },
  },
  {
    name: "board-explain-off",
    options: { studio: "office", lang: "en" },
    async run(j) {
      await open(j);
      const v = await j.eval(() => ({ button: !!document.querySelector('[data-control="board.explain"]:not([hidden])'), command: window.openfini.commands.has("board.explain") }));
      j.equal(v, { button: false, command: false }, "nothing is offered while the Labs switch is off");
      await j.eval(() => window.openfini.setPref("labsExplain", true));
      j.ok(await j.eval(() => document.querySelector('[data-control="board.explain"]:not([hidden])') && window.openfini.commands.has("board.explain")), "it appears at once when switched on");
    },
  },
];

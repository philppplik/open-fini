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
  {
    // reduced motion, a phone and the screen reader: steps appear finished, nothing is outside the window, the words are said
    name: "board-explain-calm",
    options: { studio: "office", lang: "de", view: { width: 390, height: 760 }, prefs: { labsExplain: true, reduceMotion: "on" } },
    async run(j) {
      await open(j);
      await j.eval(async () => {
        const [{ insertExplanation }, { sampleScript }] = await Promise.all([import("/src/office/board/explain/dialog.js"), import("/src/office/board/explain/samples.js")]);
        await insertExplanation(window.openfini.officeUI, sampleScript("fractions", "de"));
      });
      await j.until(() => window.openfini.officeUI.player?.time > 0.3, "it plays");
      const half = () => {
        const ui = window.openfini.officeUI;
        const at = ui.player.time;
        const ink = Object.values(window.openfini.doc.office.model.elements).filter((e) => e.type === "ink");
        const step = window.openfini.doc.office.model.elements[ui.player.frame].explain.steps.findIndex((s) => s.start <= at && at < s.end);
        return ink.filter((e) => e.step <= step && ui.player.hides(e)).length;
      };
      j.equal(await j.eval(half), 0, "a step is there as a whole, no pen moves");
      const live = () => document.querySelector(".of-board__live").textContent;
      j.ok(/^Schritt 1 von \d+\. .*Auf dem Board: /.test(await j.eval(live)), `read aloud: ${await j.eval(live)}`);
      await j.key("ArrowRight", 2);
      const said = await j.eval(live);
      j.ok(/^Schritt [23] /.test(said), `the next step is read aloud: ${said}`);
      const out = await j.eval(() => [...document.querySelectorAll(".of-xplay :is(button, select), .of-xplay__say:not([hidden])")].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight; }).length);
      j.equal(out, 0, "the bar fits into a phone");
      await j.settle();
      await j.shot("phone");
      // with the keyboard to the first step: the button keeps the focus
      await j.eval(() => document.querySelector(".of-xplay__bar button").focus());
      for (let i = 0; i < 4; i++) await j.key("Enter");
      j.equal(await j.eval(() => [document.activeElement?.closest(".of-xplay__bar") != null, window.openfini.officeUI.player.time]), [true, 0], "at the start the focus stays on the button");
    },
  },
  {
    // the question goes to the assistant; the model is a script in the page, so nothing leaves the machine
    name: "board-explain-ask",
    options: { studio: "office", lang: "de", prefs: { labsExplain: true, aiEnabled: true } },
    async run(j) {
      await open(j);
      await j.eval(async () => {
        const app = window.openfini;
        const [{ getVibeHub }, { createMockProvider }, { vibeStore }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/providers/mock.js"), import("/src/vibe/store.js")]);
        await vibeStore.load();
        vibeStore.settings.model = "demo";
        vibeStore.settings.approval = "auto";
        const hub = getVibeHub(app);
        const steps = (sum) => [
          { say: "Hier sind drei Felder.", draw: "rect", id: "r", size: [6, 2] },
          { say: "Zwei mal drei ergibt sechs.", pen: "red", math: `2 \\cdot 3 = ${sum}`, id: "s" },
          { say: "Das ist das Ergebnis.", pen: "blue", circle: "s" },
        ];
        const turns = [
          ["use_skill", { id: "explain-on-board", name: "explain-on-board" }],
          ["board_explain", { title: "Zwei mal drei", lang: "de", steps: steps(7) }],
          ["board_explain", { title: "Zwei mal drei", lang: "de", steps: steps(6) }],
        ];
        window.asked = [];
        hub.providerFor = async () => createMockProvider({ script: async function* (req) {
          window.asked.push({ tools: (req.tools || []).map((x) => x.name), last: JSON.stringify(req.messages.at(-1).content) });
          const c = turns.shift();
          if (c) yield { type: "tool_call", name: c[0], input: c[1] };
          else yield { type: "text", delta: "Fertig." };
        } });
      });
      await j.click('[data-control="board.explain"]');
      await j.until(() => document.querySelector("sl-dialog[open] .of-xdlg__ask input"), "the question");
      await j.eval(() => { const i = document.querySelector("sl-dialog[open] .of-xdlg__ask input"); i.value = "Warum ist zwei mal drei sechs?"; });
      await j.click("sl-dialog[open] .of-xdlg__ask button");
      await j.until(() => window.openfini.officeUI?.player?.time > 0.5, "Vibe's explanation plays", 20000);
      const v = await j.eval(look);
      j.ok(v.frames === 1 && v.ink > 3, "exactly one explanation, the wrong sum drew nothing");
      await j.until(() => document.querySelector(".of-aibar"), "the assistant's bar with Undo");
      const covered = () => {
        const p = document.querySelector(".of-xplay__panel").getBoundingClientRect();
        return [...document.querySelectorAll(".of-aibar, .of-aipill:not(.hidden), .of-aihud:not([hidden])")].filter((x) => { const r = x.getBoundingClientRect(); return r.height && r.top < p.bottom && r.bottom > p.top && r.left < p.right && r.right > p.left; }).map((x) => x.className);
      };
      j.equal(await j.eval(covered), [], "nothing of the assistant lies on the playback bar");
      const asked = await j.eval(() => window.asked);
      j.equal(asked.length, 4, "skill, wrong sum, right sum, answer: no further round");
      j.ok(asked[0].tools.includes("board_explain"), "the tool is listed on a whiteboard");
      j.ok(/Warum ist zwei mal drei sechs/.test(asked[0].last), "the question arrives");
      j.ok(/circuit/.test(asked[1].last) && /Never imitate/.test(asked[1].last), "the skill is read in full");
      j.ok(/not true/.test(asked[2].last), "a wrong sum comes back to the model");
      await j.shot("asked");
      await j.run("edit.undo");
      j.equal((await j.eval(look)).ink, 0, "one undo");
    },
  },
];

// Help ▸ Check for Updates with a fake updater: the line is the download, the signature check and a failure are told, and
// there is always a way on. In both languages and themes.

const update = (lang) => async (j) => {
  const de = lang === "de";
  await j.eval(async () => {
    const { createUpdateFlow } = await import("/src/core/update-flow.js");
    const step = {};
    window.jt.step = step;
    let tries = 0;
    const wait = (name) => new Promise((r) => (step[name] = r));
    const native = {
      installKind: async () => "app",
      relaunch: async () => (step.relaunched = true),
      check: async () => ({
        version: "9.9.9",
        date: "2027-01-05",
        body: "- A new thing",
        async download(tell) {
          tell({ event: "Started", data: { contentLength: 15e6 } });
          tell({ event: "Progress", data: { chunkLength: 9.3e6 } });
          await wait("middle");
          if (!tries++) throw new Error("error sending request");
          tell({ event: "Progress", data: { chunkLength: 5.7e6 } });
          tell({ event: "Finished" });
          await wait("verify");
        },
        install: async () => (step.installed = true),
      }),
    };
    window.openfini._updateFlow = createUpdateFlow({ native, current: "1.4.0", policy: "notify" });
    window.openfini.run("help.checkUpdates");
  });
  const dialog = "sl-dialog.of-dialog[open]";
  const press = async (text) => {
    await j.until((d, x) => [...(document.querySelector(d)?.querySelectorAll("sl-button") || [])].some((b) => b.textContent === x), text, 10000, dialog, text);
    await j.eval((d, x) => [...document.querySelector(d).querySelectorAll("sl-button")].find((b) => b.textContent === x).click(), dialog, text);
  };
  const look = () => j.eval((d) => {
    const el = document.querySelector(d);
    const bar = el.querySelector("[role=progressbar]");
    const box = el.shadowRoot.querySelector("[part=body]");
    return { text: el.textContent, state: el.querySelector(".of-line").dataset.state, hidden: el.querySelector(".of-line").parentElement.hidden, now: bar?.getAttribute("aria-valuenow"), tag: el.querySelector(".of-line text").textContent, wide: box.scrollWidth - box.clientWidth };
  }, dialog);
  const state = (s) => j.until((d, x) => document.querySelector(d)?.querySelector(".of-line")?.dataset.state === x, `the drawing: ${s}`, 10000, dialog, s);

  await state("rest");
  await j.until(() => !document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity), "the dialog to stand still");
  await j.shot("available");
  await press(de ? "Herunterladen und installieren" : "Download and install");
  await state("run");
  let now = await look();
  j.equal([now.now, now.tag], ["62", "62 %"], "the line and the number are the bytes");
  j.ok(now.text.includes(de ? "von" : "of"), "megabytes are named");
  j.ok(now.wide <= 0, "nothing sticks out at the side");
  await j.shot("downloading");

  await j.eval(() => window.jt.step.middle());
  await state("error");
  now = await look();
  j.ok(now.text.includes(de ? "Deine Version 1.4.0 funktioniert weiter." : "Your version 1.4.0 keeps working."), "what a failure means");
  j.equal(now.now, undefined, "no progress is told any more");
  await j.shot("failed");

  await press(de ? "Erneut versuchen" : "Try again");
  await press(de ? "Herunterladen und installieren" : "Download and install");
  await state("run");
  await j.eval(() => window.jt.step.middle());
  await j.until((d, x) => document.querySelector(d).textContent.includes(x), "the check of the signature", 10000, dialog, de ? "wirklich von OpenFini" : "really comes from OpenFini");
  await j.eval(() => window.jt.step.verify());
  await state("done");
  await j.shot("ready");
  await press(de ? "Jetzt neu starten" : "Restart now");
  await j.until(() => window.jt.step.installed && window.jt.step.relaunched, "installation and restart");
};

export const journeys = [
  { name: "update-en", options: { studio: "vector", lang: "en" }, run: update("en") },
  { name: "update-de-dark", options: { studio: "vector", lang: "de", theme: "dark" }, run: update("de") },
  { name: "update-de-390", options: { studio: "vector", lang: "de", view: { width: 390, height: 780 } }, run: update("de") },
];

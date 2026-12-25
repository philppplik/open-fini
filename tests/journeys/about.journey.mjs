// Help ▸ About OpenFini: every registered studio, links, no crowding on a phone. In both languages and themes.

const about = (lang) => async (j) => {
  await j.eval(() => { window.openfini.run("help.about"); window.openfini.run("help.about"); });
  await j.until(() => document.querySelector("sl-dialog.of-aboutdlg[open] .of-about__links"), "the popup");
  await j.until(() => !document.getAnimations().some((a) => a.playState === "running" && a.effect?.getComputedTiming().iterations !== Infinity), "the popup to stand still");
  const got = await j.eval(async () => {
    const { listStudios } = await import("/src/studios/registry.js");
    const d = document.querySelector("sl-dialog.of-aboutdlg");
    const body = d.shadowRoot.querySelector("[part=body]");
    return { dialogs: document.querySelectorAll("sl-dialog.of-aboutdlg").length, studios: d.querySelectorAll(".of-about__studios li").length, registered: listStudios().length, text: d.textContent, wide: body.scrollWidth - body.clientWidth, links: [...d.querySelectorAll("a")].map((a) => a.href) };
  });
  j.equal(got.dialogs, 1, "one popup, even when it is asked for twice");
  j.equal(got.studios, got.registered, "every studio of the registry");
  j.ok(got.wide <= 0, "nothing sticks out at the side");
  for (const word of ["2026–2027 Philipp Paulik", "ArtCraft", lang === "de" ? "Deine Dateien bleiben" : "Your files stay"]) j.ok(got.text.includes(word), `the popup says "${word}"`);
  j.ok(got.links.some((x) => x.endsWith("THIRD_PARTY_NOTICES.md")), "a link to the third-party notices");
  await j.shot("popup");
};

const prefs = { labsSound: true, labsWorld: true, labsProto: true };
export const journeys = [
  { name: "about-en", options: { studio: "vector", lang: "en", prefs }, run: about("en") },
  { name: "about-de-dark", options: { studio: "vector", lang: "de", theme: "dark", prefs }, run: about("de") },
  { name: "about-de-390", options: { studio: "vector", lang: "de", prefs, view: { width: 390, height: 780 } }, run: about("de") },
];

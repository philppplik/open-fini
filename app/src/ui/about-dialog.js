// Help ▸ About OpenFini: what the app is, its studios (from the registry), version and channel, copyright, license and
// where to read more. Loaded on demand. Nothing here is counted or listed by hand, so nothing goes out of date.
import { h } from "../core/util.js";
import { t } from "../i18n/index.js";
import { listStudios, studioIconSpec } from "../studios/registry.js";
import { openDialog } from "./dialogs.js";
import { openLink } from "./links.js";
import { iconEl } from "./toolbox.js";
import { channelOf } from "../core/updates.js";

const REPO = "https://github.com/philppplik/open-fini";
const SITE = "https://philppplik.github.io/open-fini/";

const channelName = (id) => ({ stable: t("Stable version"), beta: t("Beta version"), alpha: t("Alpha version"), rc: t("Release candidate"), preview: t("Preview version"), development: t("Development build") })[id];

export function aboutDialog(app) {
  const version = h("p.of-about__version", { "aria-live": "polite" }, channelName("development"));
  fetch("./build-info.json").then((r) => (r.ok ? r.json() : null)).then((j) => {
    if (j?.version) version.textContent = [t("Version {version}", { version: j.version }), channelName(channelOf(j.version)), t("Build {build}", { build: String(j.buildId).split("-").pop() })].join(" · ");
  }).catch(() => {}); // the development server has no build information
  const link = (label, href) => h("a", { href, rel: "noopener", onclick: (e) => { e.preventDefault(); openLink(href, { app }); } }, label);
  const { close } = openDialog({
    key: "about",
    title: "About OpenFini",
    width: 520,
    cls: "of-aboutdlg",
    body: h(
      "div.of-about",
      h("span.of-logo", { "aria-hidden": "true" }),
      h("h2", "OpenFini"),
      version,
      h("p", t("OpenFini is a free, open creative suite: drawings, photos, layouts, websites, documents, video and more in one app. The studios share your work, so a picture or a drawing can be used in the next one.")),
      h("p", t("Your files stay on your device until you share them. AI helps in every studio if you want it to, with the model you choose.")),
      h("ul.of-about__studios", { "aria-label": t("Studios") }, listStudios().map((s) => h("li", { title: t(s.blurb) }, iconEl(studioIconSpec(s)), t(s.label)))),
      h("nav.of-about__links", { "aria-label": t("Links") },
        link(t("Website"), SITE),
        link(t("Source code"), REPO),
        h("button", { type: "button", onclick: () => { close(); app.run("help.whatsNew"); } }, t("What's New")),
        link(t("MIT License"), `${REPO}/blob/main/LICENSE`),
        link(t("Third-party notices"), `${REPO}/blob/main/THIRD_PARTY_NOTICES.md`)),
      h("p.of-about__small", t("© 2026–2027 Philipp Paulik and OpenFini contributors")),
      h("p.of-about__small", t("Built with the work of many open projects. Parts of the sound engine come from FilmCraft and LoopCraft by the ArtCraft Team.")),
      h("p.of-about__small", t("OpenFini is an independent project. It is not affiliated with, endorsed by or derived from any commercial product. All product names are trademarks of their respective owners.")),
    ),
    buttons: [
      { label: "Check for Updates…", onClick: (c) => { c(); app.run("help.checkUpdates"); } },
      { label: "Close", variant: "primary", onClick: (c) => c() },
    ],
  });
}

// Dialogs of the Assets panel: switching an online source on (what is sent, and where), the list of sources, and the
// credits of a document with their export as text or HTML.
import { h, downloadName } from "../core/util.js";
import { t, formatNumber, tm } from "../i18n/index.js";
import { openDialog } from "../ui/dialogs.js";
import { openLink } from "../ui/links.js";
import { platform } from "../platform/index.js";

import { assetSources } from "./sources.js";
import { CACHE_LIMIT } from "./cache.js";
import { collectCredits, creditProblems, creditsText, creditsHtml, licenseLabel, licenseInfo } from "./credits.js";

const link = (app, label, url) => h("button.of-assets__link", { type: "button", title: url, onClick: () => openLink(url, { app }) }, label);

/** Address field of a source with its check: `value()` returns the stored form or null after showing the error. */
function addressField(source, value) {
  const id = `of-assets-url-${source.id}`;
  const input = h("input.of-assets__url", { id, type: "url", value, spellcheck: false, autocomplete: "off", "aria-describedby": `${id}-e` });
  const error = h("p.of-assets__error", { id: `${id}-e`, role: "alert" });
  return {
    el: h("div.of-assets__field", h("label", { htmlFor: id }, t("Server address")), input, error),
    input,
    value() {
      error.textContent = "";
      input.removeAttribute("aria-invalid");
      try {
        return source.normalizeUrl(input.value.trim() || source.defaultUrl);
      } catch (err) {
        error.textContent = tm(err.message);
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return null;
      }
    },
  };
}

/** Asks once before an online source is used: what it is, what is sent, and to which address. */
export function enableDialog(app, source) {
  const sources = assetSources(app);
  const url = source.normalizeUrl ? addressField(source, sources.settings(source.id).url) : null;
  const body = h("div.of-assets__dialog",
    h("p", source.terms.summary),
    h("p", source.terms.sends),
    url?.el,
    h("p.of-hint", t("You can turn it off at any time under Sources. Offline mode always stops it."), " ", source.terms.url ? link(app, t("About {name}", { name: source.name }), source.terms.url) : null));
  openDialog({
    key: `asset-source-${source.id}`,
    title: t("Turn on {name}?", { name: source.name }),
    body,
    width: 460,
    buttons: [
      { label: "Not now", onClick: (close) => close() },
      { label: t("Turn on"), variant: "primary", onClick: (close) => {
        const v = url ? url.value() : undefined;
        if (v === null) return;
        sources.configure(source.id, { on: true, ...(v ? { url: v } : {}) });
        close();
      } },
    ],
  });
}

export async function sourcesDialog(app) {
  const sources = assetSources(app);
  await sources.ready;
  const rows = sources.list().filter((s) => !s.local).map((s) => {
    const set = sources.settings(s.id);
    const field = s.normalizeUrl ? addressField(s, set.url) : null;
    const sw = h("sl-switch", { size: "small" }, s.name);
    sw.checked = set.on;
    if (field) field.el.hidden = !set.on;
    sw.addEventListener("sl-change", () => {
      sources.configure(s.id, { on: sw.checked });
      if (field) field.el.hidden = !sw.checked;
    });
    field?.input.addEventListener("change", () => {
      const v = field.value();
      if (v) sources.configure(s.id, { url: v });
    });
    return h("section.of-assets__source", sw, h("p.of-hint", s.terms?.summary || "", " ", s.terms?.sends || ""), field?.el);
  });
  const mb = (n) => `${formatNumber(n / 1048576, { maximumFractionDigits: 1 })} MB`;
  const used = h("span", "");
  const showUsed = async () => (used.textContent = t("Stored answers of online sources: {used} of {limit}.", { used: mb(await sources.cache.size()), limit: mb(CACHE_LIMIT) }));
  showUsed();
  const clear = h("button.of-assets__link", { type: "button", onClick: () => sources.cache.clear().then(showUsed) }, t("Clear"));
  openDialog({ key: "asset-sources", title: t("Asset sources"), body: h("div.of-assets__dialog", ...rows, h("p.of-hint", used, " ", clear)), width: 500, buttons: [{ label: "Done", variant: "primary", onClick: (close) => close() }] });
}

export function creditsDialog(app) {
  const doc = app.doc;
  const list = doc ? collectCredits(doc) : [];
  const need = creditProblems(list);
  const must = need.filter((p) => p.level === "credit").length;
  const look = need.length - must;
  const level = new Map(need.map((p) => [p.credit, p]));
  const body = h("div.of-assets__dialog");
  if (!list.length) body.append(h("p", t("This document has no assets with a license record. Assets you place from the Assets panel appear here.")));
  else {
    body.append(h("p", must ? t("{n, plural, one {# asset needs} other {# assets need}} a visible credit where you publish your work.", { n: must }) : t("No asset needs a visible credit. Naming the authors is still kind.")));
    if (look) body.append(h("p", t("{n, plural, one {# asset has} other {# assets have}} a license you should read before you publish.", { n: look })));
    body.append(h("ul.of-assets__credits", ...[...list].sort((a, b) => level.has(b) - level.has(a)).map((c) => {
      const p = level.get(c);
      const url = c.licenseUrl || licenseInfo(c.license).url;
      return h("li", h("strong", c.name), h("span", [c.set, c.author].filter(Boolean).join(" · ")), h("span.of-assets__license", { class: `is-${licenseInfo(c.license).kind}` }, url ? link(app, licenseLabel(c), url) : licenseLabel(c), p ? h("span", p.message) : null));
    })));
  }
  const save = async (ext) => {
    const text = (ext === "html" ? creditsHtml : creditsText)(list, { title: doc.name });
    const res = await platform.saveFile({ suggestedName: downloadName(`${doc.name}-credits`, ext), bytes: new TextEncoder().encode(text), mime: ext === "html" ? "text/html" : "text/plain", filters: [{ name: ext === "html" ? "HTML" : t("Text"), extensions: [ext] }] });
    if (res) app.toast(t("Credits saved."), "success", 2500);
  };
  const buttons = [{ label: "Close", onClick: (close) => close() }];
  if (list.length) {
    buttons.push({ label: "Copy", onClick: () => navigator.clipboard.writeText(creditsText(list, { title: doc.name })).then(() => app.toast(t("Credits copied."), "success", 2000), () => app.toast(t("The credits could not be copied."), "warning", 3000)) }, { label: t("Save as HTML…"), onClick: () => save("html") }, { label: t("Save as text…"), variant: "primary", onClick: () => save("txt") });
  }
  return openDialog({ key: "asset-credits", title: "Credits", body, width: 560, buttons });
}


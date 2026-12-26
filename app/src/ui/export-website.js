// "Website" tab of the export popup: publishes the Code studio project as a static site (ZIP, single-file pages or
// a folder on disk). The site builder (engine) is loaded only when the export runs.
import { t, N_, tm } from "../i18n/index.js";
import { h, formatBytes, downloadName } from "../core/util.js";
import { zipSync } from "../../vendor/fflate/fflate.js";
import { selectField, switchField } from "./controls.js";
import { platform } from "../platform/index.js";

const FORMATS = [
  { value: "zip", label: N_("ZIP archive — upload to any web host") },
  { value: "single", label: N_("Single-file pages — everything inlined") },
  { value: "folder", label: N_("Folder on this computer"), needsPicker: true },
];

async function writeToFolder(files) {
  const root = await window.showDirectoryPicker({ mode: "readwrite" });
  for (const f of files) {
    const parts = f.path.split("/");
    let dir = root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
    const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const w = await fh.createWritable();
    await w.write(f.bytes);
    await w.close();
  }
  return root.name;
}

/** @returns an export-popup tab: { id, label, action, el, run } */
export function createWebsiteTab(app, web) {
  const st = { format: "zip", minify: true, sitemap: false, siteUrl: web.settings.siteUrl || "" };
  const canFolder = typeof window.showDirectoryPicker === "function";
  const info = h("div.of-hint");
  const warnings = h("div.of-exportwarn.hidden");
  const fmt = selectField({ label: "Format", value: st.format, options: FORMATS.filter((f) => !f.needsPicker || canFolder), onChange: (v) => (st.format = v) });
  const minify = switchField({ label: t("Minify HTML and CSS"), value: st.minify, onChange: (v) => (st.minify = v) });
  const urlInput = h("sl-input", { size: "small", label: t("Site address"), placeholder: "https://example.com", value: st.siteUrl, class: "hidden", "help-text": t("Used for sitemap.xml and robots.txt.") });
  urlInput.addEventListener("sl-input", () => {
    st.siteUrl = urlInput.value.trim();
    web.settings.siteUrl = st.siteUrl;
  });
  const sitemap = switchField({ label: t("Generate sitemap.xml and robots.txt"), value: st.sitemap, onChange: (v) => {
    st.sitemap = v;
    urlInput.classList.toggle("hidden", !v);
  } });
  const el = h("div.of-form", info, fmt.el, minify.el, sitemap.el, urlInput, warnings);

  const pages = web.pages().length;
  info.textContent = t("{pages, plural, one {# page} other {# pages}} · {n, plural, one {# file} other {# files}} · {size}. The exported site contains only your project files — no editor code.", { pages, n: web.files.size, size: formatBytes(web.totalBytes()) });

  async function run() {
    const { buildSite } = await import("../engine/web/index.js");
    app.status(t("Building site…"));
    try {
      await web.prepare?.(); // a folder on disk: every file has to be read
      const site = buildSite(web.publicSource || web.source, { minify: st.minify, singleFile: st.format === "single", siteUrl: st.sitemap && st.siteUrl ? st.siteUrl : undefined, entry: web.entry });
      await (await import("../appdata/publish.js")).addDataEngine(site, web, { single: st.format === "single" });
      if (site.warnings.length) app.toast(t("{n, plural, one {# warning} other {# warnings}}: {warnings}", { n: site.warnings.length, warnings: site.warnings.slice(0, 2).map(tm).join(" ") }), "warning", 6000);
      const base = (app.doc.name || "website").replace(/[\\/:*?"<>|]+/g, "_");
      if (st.format === "folder") {
        const name = await writeToFolder(site.files);
        app.toast(t("Wrote {n} files to “{name}”.", { n: site.files.length, name }), "success", 3500);
        return;
      }
      if (st.format === "single" && site.files.length === 1) {
        const f = site.files[0];
        const r = await platform.saveFile({ suggestedName: f.path.split("/").pop(), bytes: f.bytes, mime: "text/html", filters: [{ name: "HTML", extensions: ["html"] }] });
        if (r) app.toast(t("Exported {name} ({size})", { name: r.name, size: formatBytes(f.bytes.length) }), "success");
        return;
      }
      const zip = {};
      for (const f of site.files) zip[f.path] = [f.bytes, { level: /\.(png|jpe?g|gif|webp|avif|woff2?|mp4|webm|mp3)$/i.test(f.path) ? 0 : 6 }];
      const bytes = zipSync(zip);
      const r = await platform.saveFile({ suggestedName: downloadName(`${base}-site`, "zip"), bytes, mime: "application/zip", filters: [{ name: "ZIP archive", extensions: ["zip"] }] });
      if (r) app.toast(t("Exported {n} files ({size})", { n: site.files.length, size: formatBytes(bytes.length) }), "success");
    } finally {
      app.status("");
    }
  }

  return { id: "website", label: t("Website"), action: N_("Export website"), el, run };
}

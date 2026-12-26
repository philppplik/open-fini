// File-format commands: import / export color palettes (GPL, ASE, ACO), export a Pixel document as OpenRaster.
// The format engines live in engine/formats and are loaded lazily; see docs/file-compat.md.
import { t, N_ } from "../i18n/index.js";
import { platform } from "../platform/index.js";

const hasDoc = (a) => !!a.doc;
const PALETTE = {
  gpl: { label: N_("GIMP palette (.gpl)"), mime: "text/plain" },
  ase: { label: N_("Adobe Swatch Exchange (.ase)"), mime: "application/octet-stream" },
  aco: { label: N_("Photoshop swatches (.aco)"), mime: "application/octet-stream" },
};

export function registerFormatCommands(app) {
  const def = (id, label, run, extra = {}) => app.registerCommand(id, { label, run, ...extra });

  def("file.importPalette", "Import Palette (GPL, ASE, ACO)…", async (a) => {
    const files = await platform.openFiles({ accept: [{ name: "Color palettes", extensions: ["gpl", "ase", "aco"] }], multiple: true });
    for (const f of files) {
      try {
        await (await import("../core/import-raster.js")).importPaletteFile(a, f);
      } catch (err) {
        a.toast(err.message, "danger", 6000);
      }
    }
  }, { enabled: hasDoc, icon: "palette" });

  for (const [fmt, info] of Object.entries(PALETTE)) {
    def(`file.exportPalette.${fmt}`, t("Export Swatches as {label}…", { label: t(info.label) }), async (a) => {
      const { askExport } = await import("../ui/export-ask.js");
      askExport(a, {
        title: N_("Export Swatches"),
        name: `${a.doc.name} swatches`,
        formats: Object.entries(PALETTE).map(([id, x]) => ({ id, label: x.label, ext: id, mime: x.mime })),
        format: fmt,
        make: async (st) => ({ bytes: await (await import("../core/import-raster.js")).exportPaletteText(a, st.format) }),
      });
    }, { enabled: hasDoc });
  }

  def("file.exportOra", "Export as OpenRaster (.ora)…", async (a) => {
    const { askExport } = await import("../ui/export-ask.js");
    askExport(a, {
      name: a.doc.name,
      formats: [{ id: "ora", label: "OpenRaster", ext: "ora", mime: "image/openraster", hint: N_("A picture with its layers for Krita, GIMP and MyPaint.") }],
      async make() {
        const { bytes, skipped } = await (await import("../core/import-raster.js")).exportOraFile(a);
        return { bytes, notes: skipped ? [t("{n, plural, one {# non-pixel or transformed layer is} other {# non-pixel or transformed layers are}} only in the merged image.", { n: skipped })] : [] };
      },
    });
  }, { enabled: (a) => !!a.doc && a.studio === "pixel" });
}

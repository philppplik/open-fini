// Vibe tools for File ▸ Export of design documents (Vector, Pixel, Layout): the same options schema as the Export
// dialog (engine/export/options.js), so the assistant can do everything the dialog does. See docs/export.md.
import { tool, S, requireDoc } from "./helpers.js";

const schema = () => import("../../engine/export/options.js");
const runner = () => import("../../core/export-run.js");

function designDoc(app) {
  const doc = requireDoc(app);
  if (doc.office) throw new Error("This is an Office document: use office_export.");
  if (doc.web && !doc.pages?.length) throw new Error("Website projects are published with publish_site.");
  return doc;
}

const FORMATS = "png, jpeg, webp, avif, tiff, ico, svg, pdf, psd or ora (Pixel studio)";
const ownPresets = (app) => (Array.isArray(app.prefs.exportPresets) ? app.prefs.exportPresets : []);

/**
 * The complete settings of a call: goal or preset first, then the format, then single settings. The same code as in the
 * dialog (engine/export/choice.js), so that a goal gives the same file here and there.
 */
export async function resolveExport(app, { goal, preset, format, settings = {} } = {}, env = {}) {
  const [O, { createChoices }, { exportStudio, EXPORT_STUDIOS }] = await Promise.all([schema(), import("../../engine/export/choice.js"), import("../../engine/export/studios/index.js")]);
  if (goal && preset) throw new Error("Give a goal or a preset, not both.");
  const def = await exportStudio(app.studio);
  if (goal && !def) throw new Error(`The ${app.studio} studio has no export goals yet (studios with goals: ${EXPORT_STUDIOS.join(", ")}). Use a preset or settings from list_export_options.`);
  if (goal && !def.goals.some((g) => g.id === goal)) throw new Error(`Unknown goal "${goal}". Goals: ${def.goals.map((g) => g.id).join(", ")}.`);
  const known = [...ownPresets(app), ...O.BUILTIN_PRESETS];
  const p = preset ? known.find((x) => x.id === preset || x.name === preset) : null;
  if (preset && !p) throw new Error(`Unknown preset "${preset}". list_export_options lists the presets.`);
  if (format && format !== "jpg" && !O.availableFormats(env).some((f) => f.id === format)) throw new Error(`The format "${format}" cannot be written here. Formats: ${O.availableFormats(env).map((f) => f.id).join(", ")}.`);
  if (!goal) return { def, settings: O.normalizeExportSettings({ ...(p?.settings || {}), ...settings, ...(format ? { format } : {}) }, env) };
  const choices = createChoices({ def, env, presets: () => known });
  let c = { goal, preset: null, format: null, edits: {} };
  const first = format || settings.format;
  if (first) c = choices.set(c, "format", first === "jpg" ? "jpeg" : first);
  for (const [k, v] of Object.entries(settings)) if (k !== "format") c = choices.set(c, k, v);
  return { def, settings: choices.settings(c) };
}

export function exportTools(app) {
  return [
    tool("list_export_options", "Lists the export formats this browser can write, the export options that apply to a format for the active design document (with type, allowed values, range, default and the current value of the given settings), the goals of the studio (Pixel: web, instagram, print, …; each sets everything at once), the built-in and the user's presets, and the files the export would produce (names, pixel sizes). Reading only.", {
      goal: S.str("Evaluate the settings of this goal (optional)"),
      format: S.str(`${FORMATS} (default: the first of the goal, or png)`),
      settings: { type: "object", description: "Settings to evaluate (same keys as export_document settings); options shown or hidden depend on them" },
    }, [], async (a) => {
      designDoc(app);
      const O = await schema();
      const R = await runner();
      await R.detectEncoders();
      const env = R.exportEnv(app);
      const { def, settings: st } = await resolveExport(app, a, env);
      const { goalFormats } = await import("../../engine/export/contract.js");
      let plan = null;
      try {
        const p = O.planExport(st, R.exportInfo(app));
        plan = { files: p.files, names: p.jobs.slice(0, 20).map((j) => j.name), firstSize: p.jobs[0]?.size ? { width: p.jobs[0].size.width, height: p.jobs[0].size.height, ppi: p.jobs[0].size.ppi } : null, warnings: p.warnings };
      } catch (err) {
        plan = { error: err.message };
      }
      return {
        formats: O.availableFormats(env).map((f) => ({ id: f.id, label: f.label, extension: f.ext })),
        goals: (def?.goals || []).map((g) => ({ id: g.id, label: g.label, for: g.hint, formats: goalFormats(g, O.availableFormats(env)), ...(g.checked ? { limitsChecked: g.checked } : {}) })),
        format: st.format,
        options: O.visibleOptions(st, env).map((d) => ({
          key: d.key, type: d.type, label: d.label, group: d.group, advanced: !!d.advanced, value: st[d.key],
          ...(d.type === "enum" ? { values: O.choicesOf(d, st, env).map((c) => c.value) } : {}),
          ...(d.type === "number" ? { min: d.min, max: d.max, unit: d.unit || "" } : {}),
          ...(d.hint ? { hint: d.hint } : {}),
        })),
        presets: [...O.BUILTIN_PRESETS.map((p) => ({ name: p.name, id: p.id, builtIn: true })), ...ownPresets(app).map((p) => ({ name: p.name, builtIn: false }))],
        plan,
        note: "Naming tokens: {name} {page} {pageName} {layer} {size} {w} {h} {date}. sizes: \"1x, 2x, 512w, 64h, 300ppi\". range: \"1-3, 5, 8-\".",
      };
    }, { readOnly: true }),

    tool("export_document", "Exports the active design document. In the Pixel studio say what the file is for with goal (web, instagram, print, icon, email, edit, best): it sets format, size and quality like the Export dialog does, for example { goal: \"instagram\" }. Or full control: any format the dialog offers and any option from list_export_options (pages, range, spreads, size/scale/resolution, several sizes, background, color mode, quality, compression, color profile, bleed, printer marks, PDF/X, image downsampling, fonts, naming, metadata). A preset (built-in id or the user's preset name) fills the options first; format and settings override a goal or preset. One file is saved directly, several as a ZIP; a save dialog opens for the user. Office documents use office_export.", {
      goal: S.str("What the file is for: an id from the goals of list_export_options (optional)"),
      format: S.str(`${FORMATS} (optional when a goal or preset gives it)`),
      preset: S.str("Preset id or name from list_export_options (optional)"),
      settings: { type: "object", description: "Option values by key, e.g. { scope: \"all\", standard: \"x4\", bleed: \"document\", cropMarks: true }" },
    }, [], async (a) => {
      designDoc(app);
      const R = await runner();
      await R.detectEncoders();
      const { settings } = await resolveExport(app, a, R.exportEnv(app));
      const r = await R.runExport(app, settings);
      return r.saved ? { exported: r.saved, format: settings.format, files: r.files, bytes: r.bytes } : { exported: null, note: "The user cancelled the save dialog." };
    }, { needsApproval: (a) => `Export the document${a.goal ? ` for the goal "${a.goal}"` : ""}${a.format ? ` as ${String(a.format).toUpperCase()}` : a.preset ? ` with the preset "${a.preset}"` : ""} (a save dialog opens)?` }),
  ];
}

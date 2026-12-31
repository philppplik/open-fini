// What a person has chosen in the export dialog, and how it is remembered. Pure, no DOM; used by ui/export/frame.js.
//
//   A choice is { goal, preset, format, edits }:
//     goal | preset   what the settings start from (an id of the definition, or the name of a preset); both null means
//                     the person's own settings
//     format          another format of the goal, or null for its first one
//     edits           only what was changed on top; `edits` decides the "changed" marks and "Back to the goal"
//
//   createChoices(ctx)      ctx: { def, env, presets(): [{ name, settings }], schema } (schema: see SCHEMA below)
//     .start({ remembered, last, defaults, format })   the first choice of a dialog
//     .settings(choice, format?)                       complete, normalized settings (in another format: for its size)
//     .set(choice, key, value)                         the choice after one change
//     .reset(choice)                                   without the changes
//     .changed(choice)                                 Set of the changed option keys
//     .last(choice)                                    the entry of the preference exportLast (older versions read it too)
//   rememberDoc(all, id, entry, max?)                  the preference exportDocs with one more document, the oldest go
import { goalOf, goalSettings } from "./contract.js";
import { normalizeExportSettings, visibleOptions, availableFormats, choicesOf, changedSettings, EXPORT_OPTIONS } from "./options.js";

/** The option schema a dialog works with. Another kind of file (sound, video) brings one with the same functions. */
export const SCHEMA = { options: EXPORT_OPTIONS, normalize: normalizeExportSettings, visible: visibleOptions, formats: availableFormats, choices: choicesOf, changed: changedSettings };

const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

export function createChoices({ def, env, presets = () => [], schema = SCHEMA }) {
  const formats = () => schema.formats(env);
  const own = (settings = {}) => ({ goal: null, preset: null, format: null, edits: { ...settings } });

  function base(c, format = c.format) {
    if (c.goal) return goalSettings(goalOf(def, c.goal), env, formats(), format);
    if (c.preset) return presets().find((p) => p.name === c.preset)?.settings || {};
    return {};
  }
  const settings = (c, format = null) => schema.normalize({ ...base(c, format || c.format), ...c.edits, ...(format ? { format } : {}) }, env);

  /** Drops edits that say the same as the goal or preset itself. */
  function tidy(c) {
    if (!c.goal && !c.preset) return c;
    const plain = settings({ ...c, edits: c.edits.format ? { format: c.edits.format } : {} });
    const edits = {};
    for (const [k, v] of Object.entries(c.edits)) if (k === "format" ? v !== base(c).format : plain[k] !== v) edits[k] = v;
    return { ...c, edits };
  }

  function set(c, key, value) {
    if (key === "format" && c.goal && goalOf(def, c.goal).formats.includes(value)) {
      const edits = { ...c.edits };
      delete edits.format;
      return tidy({ ...c, format: value === goalSettings(goalOf(def, c.goal), env, formats()).format ? null : value, edits });
    }
    const next = { ...c, edits: { ...c.edits, [key]: value } };
    // what the person sees is what is kept: a value out of range is stored as the one that is used
    if (key !== "format" && typeof value !== "string") next.edits[key] = settings(next)[key];
    return tidy(next);
  }

  /** A stored entry as a choice, or null when its goal or preset is gone or it is damaged. */
  function read(e) {
    if (!isObject(e) || !("goal" in e || "preset" in e)) return null;
    const edits = isObject(e.edits) ? { ...e.edits } : {};
    if (e.goal) {
      const goal = goalOf(def, e.goal);
      if (!goal) return null;
      const can = goal.formats.includes(e.format) && formats().some((f) => f.id === e.format);
      return tidy({ goal: goal.id, preset: null, format: can ? e.format : null, edits });
    }
    if (e.preset) return presets().some((p) => p.name === e.preset) ? tidy({ goal: null, preset: e.preset, format: null, edits }) : null;
    return own(edits);
  }

  return {
    base,
    settings,
    set,
    reset: (c) => (c.goal || c.preset ? { ...c, format: null, edits: {} } : own()),
    changed(c) {
      if (c.goal || c.preset) return new Set(Object.keys(c.edits));
      const st = schema.changed(settings(c), env);
      return new Set(Object.keys(st).filter((k) => k !== "format"));
    },
    start({ remembered = null, last = null, defaults = {}, format = null } = {}) {
      const lastChoice = last && (read(last.choice) || (last.choice ? null : own(last))); // entries of older versions hold plain settings
      const before = read(remembered) || lastChoice || (isObject(defaults) && Object.keys(defaults).length ? own(defaults) : null);
      if (!format) return before || { goal: def.goals[0].id, preset: null, format: null, edits: {} };
      // "Export as PNG…": the person's own settings in that format, not those of a goal
      return own({ ...(before && !before.goal && !before.preset ? before.edits : defaults), format });
    },
    last: (c) => ({ ...schema.changed(settings(c), env), choice: { goal: c.goal, preset: c.preset, format: c.format, edits: c.edits } }),
  };
}

export function rememberDoc(all, id, entry, max = 50) {
  const rest = Object.entries(isObject(all) ? all : {}).filter(([k, v]) => k !== id && isObject(v));
  return Object.fromEntries([...rest.sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, max - 1), [id, entry]]);
}

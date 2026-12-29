// Texts of the bundled extensions. The English text is the key; the package's locales/<code>.json has the translations.
// Inside OpenFini `openfini.i18n.t` translates; in tests the English text comes back.

/** Marks a text that is translated later, where it is shown. */
export const N_ = (text) => text;

/** Translates `text` and fills {name} and {n, plural, one {# x} other {# x}}. */
export function tr(text, vars) {
  const api = globalThis.openfini?.i18n;
  if (api) return api.t(text, vars);
  if (!vars) return text;
  return text.replace(/\{(\w+),\s*plural,\s*((?:=?\w+\s*\{[^{}]*\}\s*)+)\}|\{(\w+)\}/g, (m, name, forms, plain) => {
    if (plain) return plain in vars ? String(vars[plain]) : m;
    const all = Object.fromEntries([...forms.matchAll(/(=?\w+)\s*\{([^{}]*)\}/g)].map((x) => [x[1], x[2]]));
    return (all[`=${vars[name]}`] ?? (vars[name] === 1 ? all.one : null) ?? all.other).replace(/#/g, String(vars[name]));
  });
}

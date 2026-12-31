// Starter templates of the Proto Studio: the catalog (pure data, cheap to import) and buildTemplate(), which loads a
// template's own module on demand (each one is a lazily loaded chunk) and builds it on a fresh builder with the
// template's design system (system.js). Used by the start screen and by `ofini new proto --template <id>`.
//
//   TEMPLATES → [{ id, label, description, icon, size: "desktop"|"phone"|"mixed" }]   labels marked with N_()
//   buildTemplate(id, { title?, created?, seed? }) → canonical stored model (format.js ▸ storeModel); the same id,
//       seed and created date give the same model byte for byte
//
// A template module exports SYSTEM (the designSystem options: brand, neutral, font, …) and build(b, { title, system }).
import { N_ } from "../../i18n/index.js";

export const TEMPLATES = Object.freeze([
  { id: "marketing", label: N_("Marketing website"), description: N_("Landing page, pricing and blog with a shared header and footer"), icon: "window", size: "desktop", for: ["websites", "promote", "apps"], words: "webseite startseite preise blog design entwurf" },
  { id: "mobile", label: N_("Mobile app"), description: N_("Onboarding, home, detail and settings screens in light and dark mode"), icon: "phone", size: "phone", for: ["apps"], words: "handy app telefon oberfläche ui phone design entwurf" },
  { id: "dashboard", label: N_("SaaS dashboard"), description: N_("Sidebar navigation, metric cards, charts and data tables"), icon: "bar-chart", size: "desktop", for: ["apps"], words: "oberfläche verwaltung statistik tabellen ui admin" },
  { id: "design-system", label: N_("Design system starter"), description: N_("Documented color, spacing and type tokens with buttons, inputs and cards"), icon: "palette", size: "desktop", for: ["apps"], words: "farben schrift bausteine komponenten styleguide components" },
  { id: "portfolio", label: N_("Portfolio"), description: N_("A personal site with a work grid, a case study and an about page"), icon: "person-badge", size: "desktop", for: ["job", "websites"], words: "mappe arbeiten persönliche seite designer work" },
]);

const MODULES = {
  marketing: () => import("./marketing.js"),
  mobile: () => import("./mobile.js"),
  dashboard: () => import("./dashboard.js"),
  "design-system": () => import("./design-system.js"),
  portfolio: () => import("./portfolio.js"),
};

/** Builds template `id` as a stored model. */
export async function buildTemplate(id, { title = null, created = null, seed = 1 } = {}) {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) throw new Error(`Unknown Proto template “${id}”. Templates: ${TEMPLATES.map((x) => x.id).join(", ")}.`);
  const [mod, { createBuilder, templateModel }, { designSystem }, { seededRandom }, { storeModel }] = await Promise.all([
    MODULES[id](),
    import("./builder.js"),
    import("./system.js"),
    import("../../engine/proto/ids.js"),
    import("../../engine/proto/format.js"),
  ]);
  const name = title || t.label;
  const random = seededRandom(seed);
  const b = createBuilder(templateModel({ title: name, created, random }), { random });
  const system = designSystem(b, { ...mod.SYSTEM, page: "Components" });
  mod.build(b, { title: name, system });
  return storeModel(b.model);
}

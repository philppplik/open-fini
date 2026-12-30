// The ready scenes of the World Studio: the source of their catalog entries (docs/templates.md). Starters without content
// of their own ("studio", "empty") are kinds, not templates (catalog/kinds.js).
import { N_ } from "../../i18n/index.js";

export const WORLD_TEMPLATES = Object.freeze([
  { id: "aurora-isle", label: N_("Aurora Isle"), description: N_("A small island at dusk, with moving water, light and a camera flight. Look around, then take it apart."), icon: "tree", for: ["threed", "video"], words: "insel meer sonnenuntergang nacht landschaft sea sunset landscape night" },
]);

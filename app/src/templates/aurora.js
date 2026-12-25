// The Café Aurora family: one small café, designed once and used in every studio. Built by scripts/templates-aurora.mjs.
import { N_ } from "../i18n/index.js";

export default {
  id: "aurora",
  label: N_("Café Aurora"),
  description: N_("A small café by the harbor, designed once and used in every studio: one mark, seven colors, two typefaces. Change it into yours."),
  items: [
    { id: "site", studio: "code", label: N_("Landing page"), description: N_("One long page with evening light, menu, opening hours and a drawn map") },
    { id: "poster", studio: "layout", label: N_("Opening poster"), description: N_("Northern lights, a mark and a date, ready for print") },
    { id: "brand", studio: "vector", label: N_("Brand sheet"), description: N_("Logo in four versions, colors and typefaces on one page") },
    { id: "post", studio: "pixel", label: N_("Social media post"), description: N_("Portrait picture with a headline and a date") },
    { id: "island", studio: "world", label: N_("Aurora Isle"), description: N_("The harbor in 3D, with moving light and four cameras") },
    { id: "menu", studio: "layout", label: N_("Menu card"), description: N_("Prices in three groups under a picture") },
    { id: "slides", studio: "office", label: N_("Presentation"), description: N_("Six slides with full pictures, a timeline and a chart") },
    { id: "opener", studio: "scene", label: N_("Short opener"), description: N_("Eight seconds: the camera glides to the island and the titles appear") },
    { id: "prototype", studio: "proto", label: N_("Phone app"), description: N_("Four connected screens for ordering ahead") },
    { id: "app", studio: "vibe", label: N_("Order app"), description: N_("A small app with its own database that takes real orders") },
    { id: "icons", studio: "vector", label: N_("Icon set"), description: N_("Twelve icons with one line width and one accent color") },
    { id: "photo", studio: "pixel", label: N_("Retouched picture"), description: N_("Five adjustments on layers of their own, the original below") },
    { id: "letter", studio: "office", label: N_("Letter"), description: N_("Letterhead, bullet points and a signature") },
    { id: "prices", studio: "office", label: N_("Price list"), description: N_("Change one price and the margin and the chart follow") },
  ],
};

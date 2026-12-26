// The studios in header order (app/src/studios), plus Proto, a preview that is switched on under Settings ▸ Labs.
// Copy lives in site/content/studios/<id>.<lang>.md; screenshots come from scripts/site-shots.mjs.

/** @type {{ id: string, icon: string, docs: string|null, labs?: boolean }[]} */
export const STUDIOS = [
  { id: "vector", icon: "s-vector", docs: "Vector-Studio" },
  { id: "pixel", icon: "s-pixel", docs: "Pixel-Studio" },
  { id: "layout", icon: "s-layout", docs: "Layout-Studio" },
  { id: "code", icon: "s-code", docs: "Code-Studio" },
  { id: "vibe", icon: "s-vibe", docs: "Vibe-Studio" },
  { id: "office", icon: "s-office", docs: "Office-Studio" },
  { id: "scene", icon: "s-scene", docs: "Scene-Studio" },
  { id: "proto", icon: "bounding-box", docs: null, labs: true },
];

export const SHIPPED = STUDIOS.filter((s) => !s.labs);

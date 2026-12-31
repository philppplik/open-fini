// Templates that installed extensions bring (contributes.templates, docs/extensions.md) as catalog entries.
const KIND = { vector: "drawing", pixel: "photo", layout: "page" };
const PURPOSE = { vector: "brand", pixel: "photos", layout: "print" };

/** → entry[] of the enabled extensions; `open(app)` creates the document. */
export function extensionTemplates(app) {
  return (app.extensions?.templates?.() || []).map(({ ext, template: x, open }) => {
    const website = x.kind === "website";
    return { id: `ext:${ext.id}:${x.id}`, own: true, extension: { id: ext.id, name: ext.name }, studio: website ? "code" : x.studio, kind: website ? "code" : KIND[x.studio], template: x.id, name: x.label, about: x.description || "", for: [website ? "websites" : PURPOSE[x.studio]], words: ext.name.toLowerCase(), ...(website ? {} : { size: [x.width, x.height, "px", 96] }), open };
  });
}

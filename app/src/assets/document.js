// The pictures of the open canvas document as an asset source. Nothing is loaded and nothing is credited here; placing
// one uses it again. The components and styles of a Proto design are listed by its own panel (proto/panels/assets.js).
import { t } from "../i18n/index.js";
import { createNode, worldMatrix } from "../core/nodes.js";
import { addNodes } from "../core/ops.js";
import { mul, invert, translate, ident } from "../core/math.js";

const matches = (q, name) => q.toLowerCase().split(/\s+/).every((w) => String(name).toLowerCase().includes(w));

export function documentSource(app) {
  return {
    id: "document",
    local: true,
    online: false,
    get name() {
      return t("In this document");
    },
    get terms() {
      return { summary: t("Pictures of the open document.") };
    },
    async search({ query, limit }) {
      const items = pictures(app, query);
      return { items: items.slice(0, limit), more: items.length > limit };
    },
    find: async (ref) => pictures(app, "").find((x) => x.ref === ref) || null,
    load: async () => null,
  };
}

function pictures(app, query) {
  const doc = app.doc;
  if (!doc?.pages || doc.office) return [];
  return Object.values(doc.assets || {})
    .filter((a) => a.bytes && /^image\//.test(a.mime || "") && a.w > 0 && a.h > 0 && matches(query, a.name || ""))
    .map((a) => ({
      ref: a.id,
      name: a.name || t("Picture"),
      thumb: async () => URL.createObjectURL(new Blob([a.bytes], { type: a.mime })),
      async place(at) {
        const { page } = app;
        const k = Math.min(1, (page.w * 0.4) / a.w, (page.h * 0.4) / a.h);
        const c = at || { x: page.w / 2, y: page.h / 2 };
        const m = mul(invert(worldMatrix(app.context)) || ident(), translate(c.x - (a.w * k) / 2, c.y - (a.h * k) / 2));
        const node = createNode("image", { name: (a.name || t("Picture")).replace(/\.[^.]+$/, ""), assetId: a.id, w: a.w * k, h: a.h * k, m });
        addNodes(app, node, { label: t("Place {name}", { name: node.name }) });
        return [node.id];
      },
    }));
}

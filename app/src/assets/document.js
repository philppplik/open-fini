// What the open document already has, as an asset source: pictures of a canvas document and components of a Proto
// design. Nothing is loaded and nothing is credited here; placing one uses it again.
import { t } from "../i18n/index.js";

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
      return { summary: t("Pictures and components of the open document.") };
    },
    async search({ query, limit }) {
      const items = app.studio === "proto" ? await components(app, query) : pictures(app, query);
      return { items: items.slice(0, limit), more: items.length > limit };
    },
    find: async (ref) => (app.studio === "proto" ? await components(app, "", true) : pictures(app, "")).find((x) => x.ref === ref) || null,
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
        const [{ createNode, worldMatrix }, { addNodes }, { mul, invert, translate, ident }] = await Promise.all([import("../core/nodes.js"), import("../core/ops.js"), import("../core/math.js")]);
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

/** Components come only with a search: the panel's own tab lists all of them. */
async function components(app, query, all = false) {
  const ws = app.protoUI;
  if (!ws || (!query && !all)) return [];
  const { assetList, insertInstanceOp } = await import("../proto/panels/model.js");
  return assetList(ws.model(), { query, page: ws.page }).components.map((c) => ({
    ref: c.id,
    name: c.name,
    async thumb() {
      const { paintList, paintCanvas } = await import("../proto/ai-render.js");
      const l = paintList(ws.model(), c.preview || c.id);
      const k = Math.min(96 / Math.max(1, l.w), 96 / Math.max(1, l.h), 2);
      const cv = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.ceil(l.w * k)), height: Math.max(1, Math.ceil(l.h * k)) });
      paintCanvas(cv.getContext("2d"), l, { scale: k });
      return cv.toDataURL("image/png");
    },
    async place(at) {
      const { placement } = await import("../proto/tools/draw.js");
      const w = placement(ws, at || ws.toWorld(ws.view.size.w / 2, ws.view.size.h / 2));
      const op = insertInstanceOp(ws.model(), c.id, { page: ws.page, parent: w.parent, ...(w.flow ? { index: w.index } : w.at) });
      const res = ws.apply(op, t("Insert instance"));
      if (res?.ids?.[0]) ws.select([res.ids[0]]);
      return res?.ids || [];
    },
  }));
}

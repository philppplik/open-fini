// Asset sources for the assistant (docs/assets.md): the same sources, license records and placement as the Asset
// Library. Switching an online source on stays with the person: the tools say so instead of doing it.
import { tool, S } from "./helpers.js";

export function assetTools(app) {
  const load = async () => {
    const [{ assetSources }, credits] = await Promise.all([import("../../assets/sources.js"), import("../../assets/credits.js")]);
    const sources = assetSources(app);
    await sources.ready;
    return { sources, credits };
  };
  const about = (C, c) => ({ set: c.set, author: c.author || undefined, license: C.licenseLabel(c), ...(["credit", "share", "check"].includes(C.licenseInfo(c.license).kind) ? { note: C.LICENSE_HINTS[C.licenseInfo(c.license).kind] } : {}) });

  return [
    tool("search_assets", "Searches icons in the Asset Library: the icons included with OpenFini, Iconify (more than 200,000 open icons, only when the user has turned it on) and sources of extensions. Returns ids for place_asset with set, author and license. Use one or two English words (house, arrow left).", {
      query: S.str("What to look for, e.g. calendar"),
      license: S.str("all (default), simple (no visible credit needed) or free (public domain)", { enum: ["all", "simple", "free"] }),
      limit: S.num("Results per source (default 12)", { minimum: 1, maximum: 60 }),
    }, ["query"], async (a, c) => {
      const { sources, credits: C } = await load();
      const groups = await sources.search({ query: a.query, filter: a.license || "all", limit: Math.min(60, Math.max(1, Math.round(a.limit || 12))), signal: c?.signal });
      const off = sources.list().filter((s) => s.online && sources.blocked(s.id)).map((s) => `${s.name} is ${sources.blocked(s.id) === "off" ? "off; the user can turn it on in the Asset Library" : "paused by Offline mode"}.`);
      return {
        sources: groups.filter((g) => g.source !== "document").map((g) => ({ source: g.name, ...(g.error ? { error: g.error } : {}), items: g.items.map((i) => ({ id: i.id, name: i.name, ...about(C, i.credit) })), ...(g.more ? { more: true } : {}) })),
        ...(off.length ? { unavailable: off } : {}),
      };
    }, { readOnly: true }),

    tool("place_asset", "Places an icon from search_assets as editable vectors in the open Vector, Pixel, Layout or Proto document (one undo step) and stores its license with it. Without a color it takes the color of the selected or neighboring text, else the current fill. Tell the user when the result says a credit is needed.", {
      id: S.str("Asset id from search_assets, e.g. openfini:calendar or iconify:lucide:house"),
      x: S.num("Center x: on the page, or in the coordinates of `parent` in Proto (default: middle of the view)"), y: S.num("Center y"),
      size: S.num("Longer side in px (default: 24 in Proto, about 5 % of the page elsewhere)", { minimum: 4, maximum: 4000 }),
      color: S.str("Color #rrggbb for one-color icons"), parent: S.str("Proto: id of the frame it goes into (in auto layout it joins the flow)"),
    }, ["id"], async (a, c) => {
      const { sources, credits: C } = await load();
      const { placeAsset } = await import("../../assets/place.js");
      if (a.color && !/^#[0-9a-f]{6}$/i.test(a.color)) throw new Error("color must be #rrggbb.");
      const item = await sources.find(a.id, { signal: c?.signal });
      const at = Number.isFinite(a.x) && Number.isFinite(a.y) ? { x: a.x, y: a.y } : null;
      const proto = app.studio === "proto" ? (await import("../../proto/ai-runtime.js")).protoTarget(app) : null;
      const target = proto && { model: () => proto.model(), page: proto.page, selection: proto.selection, run: (op, label) => proto.run(op.op === "batch" ? op.ops : [op], label) };
      const res = await placeAsset(app, item, { at, size: a.size, color: a.color, parent: a.parent, target, signal: c?.signal, label: proto ? undefined : `AI: Place ${item.name}` });
      return { ids: res.ids, size: res.size, name: item.name, ...(item.credit ? about(C, item.credit) : {}), ...(res.notes.length ? { warnings: res.notes } : {}) };
    }),

    tool("list_asset_credits", "Lists the licenses and authors of the placed assets of the open document, marks those that need a visible credit or a closer look, and returns the credits as text or HTML to put on a page, an imprint or a slide.", {
      format: S.str("text (default) or html", { enum: ["text", "html"] }),
    }, [], async (a) => {
      const { credits: C } = await load();
      if (!app.doc) throw new Error("No document is open.");
      const list = C.collectCredits(app.doc);
      const problems = C.creditProblems(list);
      return {
        assets: list.length,
        needCredit: problems.filter((p) => p.level === "credit").map((p) => p.credit.name),
        checkLicense: problems.filter((p) => p.level === "check").map((p) => p.credit.name),
        ...(list.length ? { credits: (a.format === "html" ? C.creditsHtml : C.creditsText)(list, { title: app.doc.name }) } : {}),
      };
    }, { readOnly: true }),
  ];
}

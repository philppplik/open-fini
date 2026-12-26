// Settings ▸ Artificial intelligence ▸ Knowledge (documents the assistant can search; memory has its own tab, panel-memory.js). Skills live in panel-skills.js.
import { h, empty } from "../../core/util.js";
import { t } from "../../i18n/index.js";
import { vibeStore } from "../../vibe/store.js";
import { pickFiles } from "../code/import.js";
import { iconEl } from "../toolbox.js";

export function createKnowledgePanel(vs) {
  const { app, session } = vs;
  const el = h("div.of-vknow");

  async function embedder() {
    const s = vibeStore.settings;
    if (!s.embedProvider || !s.embedModel) return null;
    const prov = await session.providerFor(s.embedProvider);
    return prov.embed ? (texts) => prov.embed(texts, { model: s.embedModel }) : null;
  }
  async function persist(index) {
    await vibeStore.saveKnowledge(index.toJSON());
  }

  async function render() {
    empty(el);
    const index = await session.knowledgeIndex();
    const st = index.stats?.() || {};
    const docs = index.listDocuments?.() || [];
    el.append(h("p.of-vlead", t("Documents Vibe can search (RAG): brand guides, copy decks, specs, notes. Your open website project is searchable automatically. Everything is indexed on this device.")));
    const card = h("div.of-vcard", h("div.of-vcard__head", h("strong", st.documents != null ? t("Documents ({documents} · {chunks} passages)", { documents: st.documents, chunks: st.chunks }) : t("Documents")), h("button.of-btn", { type: "button", onclick: add }, iconEl("plus-lg"), t("Add files…"))));
    for (const d of docs.filter((x) => !x.id.startsWith("web:"))) card.append(h("div.of-vtool", h("div", h("code", d.title), h("small", t("{n, plural, one {# passage} other {# passages}}", { n: d.chunks ?? 0 }))), h("button.of-btn", { type: "button", onclick: async () => { index.removeDocument(d.id); await persist(index); render(); } }, t("Remove"))));
    const web = docs.filter((x) => x.id.startsWith("web:")).length;
    if (web) card.append(h("div.of-hint", t("{web} files of the open website project are indexed automatically.", { web })));
    if (!docs.length) card.append(h("div.of-empty", t("Nothing indexed yet.")));
    el.append(card);

    const q = h("input.of-side__search", { type: "search", placeholder: t("Try a search…"), "aria-label": t("Test knowledge search") });
    const out = h("div.of-vhits");
    q.addEventListener("keydown", async (e) => {
      e.stopPropagation();
      if (e.key !== "Enter") return;
      empty(out);
      for (const hit of index.search(q.value, { k: 5 })) out.append(h("div.of-vhit", h("strong", hit.title), h("p", hit.text.slice(0, 220) + (hit.text.length > 220 ? "…" : ""))));
      if (!out.children.length) out.append(h("div.of-empty", t("No matches.")));
    });
    el.append(h("div.of-vcard", h("strong", t("Test search")), q, out));

    el.append(h("p.of-hint", t("What Vibe remembers about you across chats is under Memory."), " ", h("button.of-btn.of-btn--sm", { type: "button", onclick: () => vs.openTab("memory") }, t("Open Memory"))));
  }

  async function add() {
    // text files, plus every type a rag-loader engine reads (PDF built in; platform/engines.js)
    const { ensureBuiltinEngines } = await import("../../platform/builtin-engines.js");
    const reg = ensureBuiltinEngines();
    const files = await pickFiles({ accept: [".txt,.md,.csv,.json,.html,.css,.js,.svg,.xml,.yml,.yaml", ...reg.loaderExtensions()].join(",") });
    if (!files.length) return;
    const index = await session.knowledgeIndex();
    const emb = await embedder().catch(() => null);
    if (emb && index.setEmbedder) index.setEmbedder(emb);
    app.status(t("Indexing…"));
    try {
      for (const f of files) {
        const loader = reg.pick("rag-loader", { path: f.name });
        if (loader) {
          const { addFiles } = await import("../../vibe/knowledge-sources.js");
          index.removeDocument(`src:file:${f.name}`);
          const r = await addFiles(index, [{ path: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }], { prefix: "file", loaderFor: () => loader });
          for (const s of r.skipped.slice(0, 3)) app.toast(t("{file}: {reason}", { file: s.path, reason: s.reason }), "warning", 5000);
          continue;
        }
        const text = await f.text();
        index.removeDocument(`file:${f.name}`);
        await index.addDocument({ id: `file:${f.name}`, title: f.name, text, meta: { size: f.size } });
      }
      await persist(index);
      app.toast(t("Indexed {n, plural, one {# file} other {# files}}.", { n: files.length }), "success", 1800);
    } catch (e) {
      app.toast(e.message, "danger", 4000);
    } finally {
      app.status("");
      render();
    }
  }

  render();
  return { el, show: render };
}

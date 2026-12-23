// The player of an exported prototype file (docs/proto-studio.md ▸ Prototypes ▸ Export as an HTML prototype): the
// entry point that scripts/proto-runtime.mjs bundles (with player/core.js, render.js, animate.js, state.js and the
// engine modules they use) into engine/proto/prototype-runtime.gen.js, which engine/proto/prototype-html.js inlines
// into the file. It reads the design from <script type="application/json" id="of-proto-data"> (the exporter escapes
// it), builds a small toolbar (flow picker, back, restart, title) with DOM calls only (text through textContent, no
// HTML parsing, no inline event handlers) and plays the prototype offline: images are data: URLs, nothing is fetched.
// Keys: R restart, Backspace back, ← → previous and next flow (after the prototype's own key interactions). The
// address's hash names the frame on screen (#frame=<id>), so a link can open a given screen.
import { initialState, canBack } from "./state.js";
import { createPlayerCore } from "./core.js";

const URL_RE = /^(https?:\/\/[^\s]+|mailto:[^\s]+|tel:[+0-9()\-\s.]+)$/i;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);

function boot() {
  const doc = document;
  const dataEl = doc.getElementById("of-proto-data");
  if (!dataEl) return;
  /** @type {{ model: object, media: Record<string, string>, flows: {id: string, name: string, start: string}[], flow: string|null, start: string|null, labels: Record<string, string> }} */
  const data = JSON.parse(dataEl.textContent || "{}");
  const model = data.model;
  const L = isObj(data.labels) ? data.labels : {};
  const label = (k, fallback) => (typeof L[k] === "string" ? L[k] : fallback);
  const flows = (Array.isArray(data.flows) ? data.flows : []).filter((f) => isObj(f) && model.nodes[f.start]);
  const media = isObj(data.media) ? data.media : {};
  // images travel as base64 data: URLs and become blob: URLs here (the CSS writer accepts no ";" in a URL)
  const blobs = new Map();
  const mediaUrl = (id) => {
    if (blobs.has(id)) return blobs.get(id);
    let url = "";
    const m = typeof media[id] === "string" ? /^data:(image\/(?:png|jpeg|gif|webp|avif|svg\+xml));base64,([A-Za-z0-9+/=]*)$/.exec(media[id]) : null;
    if (m) {
      try {
        const bin = atob(m[2]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        url = URL.createObjectURL(new Blob([bytes], { type: m[1] }));
      } catch {
        url = "";
      }
    }
    blobs.set(id, url);
    return url;
  };

  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const button = (text, name, fn) => {
    const b = el("button", "of-proto-player__btn", text);
    b.type = "button";
    b.setAttribute("aria-label", name);
    b.title = name;
    b.addEventListener("click", fn);
    return b;
  };

  // ------------------------------------------------------------------------------------------- DOM
  const flowSel = el("select", "of-proto-player__flows");
  flowSel.setAttribute("aria-label", label("flow", "Flow"));
  flowSel.hidden = !flows.length;
  const backBtn = button("←", `${label("back", "Back")} (Backspace)`, () => core.run({ type: "back" }));
  const restartBtn = button("↻", `${label("restart", "Restart")} (R)`, () => core.run({ type: "restart" }));
  const title = el("span", "of-proto-player__title");
  const bar = el("div", "of-proto-player__bar");
  bar.setAttribute("role", "toolbar");
  bar.append(flowSel, backBtn, restartBtn, title);
  const viewport = el("div", "of-proto-player__viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "application");
  viewport.setAttribute("aria-label", label("prototype", "Prototype"));
  const hintLayer = el("div", "of-proto-player__hints");
  hintLayer.setAttribute("aria-hidden", "true");
  const device = el("div", "of-proto-player__device");
  device.append(viewport, hintLayer);
  const fit = el("div", "of-proto-player__fit");
  fit.append(device);
  const stage = el("div", "of-proto-player__stage");
  stage.append(fit);
  const live = el("div", "of-proto-player__live");
  live.setAttribute("aria-live", "polite");
  const root = el("div", "of-proto-player");
  root.append(bar, stage, live);
  doc.body.replaceChildren(root);

  // the starting frame: the address's #frame=<id>, else the exporter's flow or frame
  const hashFrame = (() => {
    const m = /^#frame=([A-Za-z0-9_.:-]{1,64})$/.exec(location.hash || "");
    return m && model.nodes[m[1]] ? m[1] : null;
  })();
  const startFlow = !hashFrame && data.flow ? flows.find((f) => f.id === data.flow) || null : null;
  let scale = 1;
  const core = createPlayerCore({
    viewport,
    hintLayer,
    model: () => model,
    state: initialState(model, { flow: startFlow, start: hashFrame || data.start || null }),
    mediaUrl,
    scale: () => scale,
    layout: () => layout(),
    changed: () => sync(),
    toast: (m) => console.warn(m),
    openUrl(fx) {
      const url = typeof fx.url === "string" ? fx.url.trim() : "";
      if (URL_RE.test(url)) window.open(url, "_blank", "noopener,noreferrer");
    },
    emptyText: label("empty", "There is no frame to play."),
  });

  function layout() {
    if (!core.base) return;
    const { w, h } = core.size();
    viewport.style.width = `${w}px`;
    viewport.style.height = `${h}px`;
    const r = stage.getBoundingClientRect();
    scale = Math.min(1, Math.max(50, r.width - 32) / w, Math.max(50, r.height - 32) / h);
    if (!Number.isFinite(scale) || scale <= 0) scale = 1;
    device.style.transform = `scale(${scale})`;
    fit.style.width = `${w * scale}px`;
    fit.style.height = `${h * scale}px`;
  }

  function sync() {
    const s = core.state;
    // a transparent canvas: what is behind the file (an embedding page) shows through
    const clear = core.clearColor();
    doc.documentElement.classList.toggle("is-clear", !!clear);
    viewport.style.background = clear || "";
    flowSel.replaceChildren();
    const cur = el("option", null, label("current", "Current frame"));
    cur.value = "";
    flowSel.append(cur);
    for (const f of flows) {
      const o = el("option", null, f.name);
      o.value = f.id;
      flowSel.append(o);
    }
    flowSel.value = s.flow && flows.some((f) => f.id === s.flow) ? s.flow : "";
    backBtn.disabled = !canBack(s);
    const name = model.nodes[s.frame]?.name || "";
    title.textContent = name;
    live.textContent = name;
    if (s.frame) {
      try {
        history.replaceState(null, "", `#frame=${encodeURIComponent(s.frame)}`);
      } catch {
        /* a sandboxed frame or an opaque origin: the hash stays */
      }
    }
  }
  flowSel.addEventListener("change", () => core.setFlow(flows.find((f) => f.id === flowSel.value) || null));

  doc.addEventListener(
    "keydown",
    (e) => {
      if (e.target?.closest?.(".of-proto-player__bar") && (e.key === "Enter" || e.key === " ")) return;
      let handled = core.keyInteraction(e);
      if (!handled && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        handled = true;
        if (k === "r") core.run({ type: "restart" });
        else if (k === "Backspace") core.run({ type: "back" });
        else if ((k === "ArrowRight" || k === "ArrowLeft") && flows.length) {
          const i = flows.findIndex((f) => f.id === core.state.flow);
          const dir = k === "ArrowRight" ? 1 : -1;
          core.setFlow(flows[(i + dir + flows.length + (i < 0 && dir < 0 ? 1 : 0)) % flows.length]);
        } else handled = false;
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => layout()).observe(stage);
  else window.addEventListener("resize", () => layout());
  core.showAll();
  requestAnimationFrame(() => {
    layout();
    viewport.focus({ preventScroll: true });
  });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();

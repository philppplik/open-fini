// The shared controls of extension panels (`openfini.kit`, docs/extensions.md): one look, one behavior, so a panel is a
// list of fields, a preview and one or two buttons instead of its own HTML and CSS. Like runtime-src.js this is a normal
// function that the host serializes with toString() into panel frames; it never runs in the app's own context. The
// styles are in html.js (BASE_CSS).
/* eslint-disable no-undef */
function kit(api) {
  const t = api.i18n.t;
  const h = (tag, props, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
      else if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (["value", "checked", "disabled", "hidden", "open", "selected"].includes(k)) el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    el.append(...kids.flat(3).filter((x) => x != null && x !== false));
    return el;
  };
  /** SVG text as a picture: it cannot run scripts or clash with the ids of another one. */
  const svg = (source, label = "") => h("img", { class: "k-svg", alt: label, src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}` });
  const message = (err) => String((err && err.message) || err || t("Something went wrong."));
  let uid = 0;

  /** A button that shows when its work is running and cannot be started twice. */
  function button(label, run, { primary = false, title, danger = false } = {}) {
    const b = h("button", { type: "button", class: `${primary ? "primary" : ""}${danger ? " danger" : ""}`, title }, label);
    b.addEventListener("click", async (e) => {
      if (b.getAttribute("aria-busy") === "true") return;
      b.setAttribute("aria-busy", "true");
      try {
        await run(e);
      } finally {
        b.removeAttribute("aria-busy");
      }
    });
    return b;
  }

  /** What a panel shows when there is nothing to work on: what is missing and, when possible, the way there. */
  const empty = (title, text, action) => h("div", { class: "k-empty" }, h("strong", { text: title }), text && h("p", { text }), action && button(action.label, action.run, { primary: true }));

  /** One labeled control. `change(value, final)`: final is false while a slider moves. */
  function field(c, value, change) {
    const id = `k${++uid}`;
    const hint = c.hint ? h("small", { id: `${id}h`, class: "k-hint", text: c.hint }) : null;
    const common = { id, "aria-describedby": hint ? `${id}h` : null };
    const label = h("label", { for: id, text: c.label });
    const num = (x) => {
      let n = Number(String(x).replace(",", "."));
      if (!Number.isFinite(n) || String(x).trim() === "") n = Number(c.default) || 0;
      return Math.min(c.max ?? Infinity, Math.max(c.min ?? -Infinity, n));
    };
    let set;
    let box;
    if (c.type === "switch") {
      const el = h("input", { ...common, type: "checkbox", role: "switch", checked: !!value });
      el.addEventListener("change", () => change(el.checked, true));
      set = (v) => (el.checked = !!v);
      box = h("div", { class: "k-field k-switch" }, el, label, hint);
    } else if (c.type === "segmented") {
      const group = h("div", { class: "k-seg", role: "radiogroup", "aria-label": c.label, "aria-describedby": common["aria-describedby"] });
      const radios = c.options.map((o) => {
        const r = h("input", { type: "radio", name: id, value: o.value, checked: o.value === value });
        r.addEventListener("change", () => r.checked && change(o.value, true));
        group.append(h("label", { title: o.title }, r, h("span", { text: o.label })));
        return r;
      });
      set = (v) => radios.forEach((r) => (r.checked = r.value === String(v)));
      box = h("div", { class: "k-field" }, h("span", { class: "k-label", text: c.label }), group, hint);
    } else if (c.type === "select") {
      const el = h("select", common);
      const fill = (options) => {
        const groups = new Map();
        el.replaceChildren();
        for (const o of options) {
          let to = el;
          if (o.group) {
            if (!groups.has(o.group)) groups.set(o.group, el.appendChild(h("optgroup", { label: o.group })));
            to = groups.get(o.group);
          }
          to.append(h("option", { value: o.value, text: o.label }));
        }
      };
      fill(c.options);
      el.value = value;
      el.addEventListener("change", () => change(el.value, true));
      set = (v) => (el.value = v);
      box = h("div", { class: "k-field" }, label, el, hint);
      box.options = fill;
    } else if (c.type === "range") {
      const el = h("input", { ...common, type: "range", min: c.min, max: c.max, step: c.step ?? 1, value });
      const n = h("input", { type: "number", min: c.min, max: c.max, step: c.step ?? 1, value, "aria-label": c.label });
      el.addEventListener("input", () => ((n.value = el.value), change(num(el.value), false)));
      el.addEventListener("change", () => change(num(el.value), true));
      n.addEventListener("change", () => ((n.value = el.value = num(n.value)), change(num(n.value), true)));
      set = (v) => (el.value = n.value = v);
      box = h("div", { class: "k-field" }, label, h("div", { class: "k-range" }, el, n, c.unit && h("span", { class: "k-unit", text: c.unit })), hint);
    } else if (c.type === "color") {
      const el = h("input", { ...common, type: "color", value });
      const hex = h("input", { type: "text", value, "aria-label": `${c.label} (hex)`, spellcheck: "false", maxlength: "7" });
      el.addEventListener("input", () => ((hex.value = el.value), change(el.value, false)));
      el.addEventListener("change", () => change(el.value, true));
      hex.addEventListener("change", () => {
        const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.value.trim());
        if (m) el.value = `#${m[1].length === 3 ? [...m[1]].map((x) => x + x).join("") : m[1]}`;
        hex.value = el.value;
        change(el.value, true);
      });
      set = (v) => (el.value = hex.value = v);
      box = h("div", { class: "k-field" }, label, h("div", { class: "k-color" }, el, hex), hint);
    } else {
      const area = c.type === "textarea";
      const number = c.type === "number";
      const el = h(area ? "textarea" : "input", { ...common, type: area ? null : number ? "number" : "text", rows: area ? c.rows || 4 : null, min: c.min, max: c.max, step: number ? c.step ?? 1 : null, placeholder: c.placeholder, spellcheck: c.code ? "false" : null, class: c.code ? "k-code" : null, value: value ?? "" });
      if (number) el.addEventListener("change", () => ((el.value = num(el.value)), change(num(el.value), true)));
      else {
        el.addEventListener("input", () => change(el.value, false));
        el.addEventListener("change", () => change(el.value, true));
      }
      set = (v) => (el.value = v ?? "");
      box = h("div", { class: "k-field" }, label, c.unit ? h("div", { class: "k-range" }, el, h("span", { class: "k-unit", text: c.unit })) : el, hint);
    }
    return { box, set };
  }

  /**
   * A whole panel from a description. See docs/extensions.md for the options.
   * @returns {{ values: object, set(patch): void, note(text, kind?): void, refresh(): void, options(name, list): void }}
   */
  function panel(def) {
    const controls = def.controls || [];
    const values = Object.fromEntries(controls.filter((c) => c.name).map((c) => [c.name, c.default ?? (c.type === "switch" ? false : c.options ? c.options[0]?.value : "")]));
    const fields = new Map();
    const root = h("main", { class: "k-panel" });
    const view = h("div", { class: "k-preview", role: "group", "aria-label": t("Preview") });
    const note = h("p", { class: "k-note", role: "status", "aria-live": "polite", hidden: true });
    const say = (text, kind = "info") => {
      note.textContent = text || "";
      note.dataset.kind = kind;
      note.hidden = !text;
    };
    const buttons = [];
    let seq = 0;
    let timer = 0;
    let saveTimer = 0;
    let missing = null;

    const ui = {
      values,
      set(patch) {
        for (const [k, v] of Object.entries(patch)) {
          values[k] = v;
          fields.get(k)?.set(v);
        }
        changed();
      },
      options(name, list) {
        const c = controls.find((x) => x.name === name);
        c.options = list;
        fields.get(name)?.box.options?.(list);
        if (!list.some((o) => o.value === values[name])) values[name] = list[0]?.value ?? "";
        fields.get(name)?.set(values[name]);
      },
      note: say,
      refresh: () => changed(),
    };

    async function draw() {
      const n = ++seq;
      if (!def.preview) return;
      try {
        let out = await def.preview(values, ui);
        if (n !== seq) return;
        if (typeof out === "string") out = svg(out);
        view.hidden = out == null;
        const interactive = !!out?.querySelector?.("button,input,select,a");
        if (interactive || !(out instanceof HTMLImageElement || out instanceof HTMLCanvasElement)) view.removeAttribute("role");
        else view.setAttribute("role", "img");
        view.replaceChildren(...[out ?? []].flat());
        if (note.dataset.from === "preview") say("");
        note.dataset.from = "";
      } catch (err) {
        if (n !== seq) return;
        view.hidden = true;
        say(message(err), "warning");
        note.dataset.from = "preview";
      }
    }
    function changed() {
      for (const c of controls) if (c.when) fields.get(c.name || c.id).box.hidden = !c.when(values);
      for (const [b, a] of buttons) b.hidden = !!a.when && !a.when(values);
      clearTimeout(timer);
      timer = setTimeout(draw, def.delay ?? 60);
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => api.panel.setState({ ...values }).catch(() => {}), 250);
    }

    const more = [];
    const body = h("div", { class: "k-fields" });
    for (const c of controls) {
      const f = c.type === "custom" ? { box: c.render(ui), set() {} } : field(c, values[c.name], (v, final) => {
        values[c.name] = v;
        c.change?.(v, ui, final);
        changed();
      });
      fields.set(c.name || c.id || (c.id = `c${++uid}`), f);
      if (c.more) more.push(f.box);
      else body.append(f.box);
    }
    const acts = h("div", { class: "k-actions" });
    for (const a of def.actions || []) {
      const b = button(a.label, async () => {
        say("");
        try {
          const run = () => a.run(values, ui);
          const r = await (a.undo ? api.document.group(a.undo, run) : run());
          if (typeof r === "string") say(r, "success");
        } catch (err) {
          say(message(err), "error");
        }
      }, { primary: a.primary, title: a.title });
      buttons.push([b, a]);
      acts.append(b);
    }
    const work = h("div", { class: "k-work" }, def.preview && view, body, more.length > 0 && h("details", { class: "k-more" }, h("summary", { text: def.moreLabel || t("More options") }), h("div", { class: "k-fields" }, more)), acts);
    root.append(...[def.intro && h("p", { class: "k-intro", text: def.intro }), work, note].filter(Boolean));

    /** Without what the panel needs (an open document, a selection) it says so instead of failing later. */
    async function check() {
      if (!def.needs) return;
      let gap = null;
      try {
        const info = await api.document.pageInfo();
        const site = info?.website === true;
        if (!info && !site) gap = ["doc", t("No document is open"), t("Open or create a document to use this panel.")];
      } catch {
        return; // no permission to look: the actions report what is wrong
      }
      if ((gap && gap[0]) === missing) return;
      missing = gap && gap[0];
      root.querySelector(".k-empty")?.remove();
      work.hidden = !!gap;
      if (gap) root.append(empty(gap[1], gap[2]));
    }

    (async () => {
      const saved = await api.panel.getState().catch(() => null);
      if (saved && typeof saved === "object") for (const [k, v] of Object.entries(saved)) if (k in values && typeof v === typeof values[k]) (values[k] = v), fields.get(k)?.set(v);
      document.body.append(root);
      await check();
      if (def.needs) {
        api.events.on("documentChanged", check);
        api.events.on("studioChanged", check);
      }
      if (def.selection) {
        const read = () => api.document.readSelection().then((r) => def.selection(r.selection || [], ui)).catch(() => def.selection([], ui));
        api.events.on("selectionChanged", read);
        await read();
      }
      await def.ready?.(ui);
      changed();
    })().catch((err) => (document.body.append(root), say(message(err), "error")));
    return ui;
  }

  return { h, svg, button, field, empty, panel };
}

export const KIT_SRC = `globalThis.__ofxKit = ${kit.toString()}`;

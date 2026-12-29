// What people do in each studio, under the same names everywhere, for the comparisons of live-cases.mjs. The function
// runs in the page (it is sent as text), so it must not use anything from this file. Every driver works on objects
// called by a label ("a1"):
//   setup()  add(label)  change(label, value)  move(label, by)  del(label)  look(label) → { v, m, i } or null
//   front(label)  page(name)  pages() → names  picture(label)  hasPicture(label)  many(n)
// v = the value changed by change(), m = the place changed by move(), i = the place in the order.
export function installDrivers() {
  const app = window.openfini;
  const doc = () => window.live.current || app.doc;
  const model = () => doc().office.model;
  const { tool } = window.jt;
  const COLORS = { red: "#dd2222", green: "#22aa44", blue: "#2244dd", gray: "#888888" };
  const png = (seed) =>
    new Promise((ok) => {
      const c = Object.assign(document.createElement("canvas"), { width: 300, height: 200 });
      const x = c.getContext("2d");
      const im = x.createImageData(300, 200);
      let s = [...seed].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7) >>> 0;
      for (let i = 0; i < im.data.length; i++) im.data[i] = i % 4 === 3 ? 255 : (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24; // noise: about 180 KB
      x.putImageData(im, 0, 0);
      c.toBlob(async (b) => ok(new Uint8Array(await b.arrayBuffer())), "image/png");
    });
  const commit = async (label, next) => (await import("/src/core/office.js")).commitOffice(doc(), label, next);
  const keysBetween = async (...a) => (await import("/src/collab/fractional.js")).keysBetween(...a);
  const bytesOk = (m) => !!m && m.bytes instanceof Uint8Array && m.bytes.length > 100000;

  // ------------------------------------------------------------ Vector, Pixel, Layout
  const canvas = (studio) => {
    const node = (label) => {
      let hit = null;
      doc().walkAll((n) => void (n.name === label && (hit ||= n)));
      return hit;
    };
    return {
      setup: async () => void (await tool("new_document", { name: "Live", width: 800, height: 600, studio }), app.setStudio(studio)),
      add: (label) => tool("add_shape", { type: "rect", x: 20, y: 20, w: 60, h: 40, name: label, fill: COLORS.gray }),
      change: (label, v) => tool("set_style", { ids: [node(label).id], fill: COLORS[v] }),
      move: (label, by) => tool("transform_layers", { ids: [node(label).id], dx: by, dy: 0 }),
      del: (label) => tool("delete_layers", { ids: [node(label).id] }),
      look(label) {
        const n = node(label);
        if (!n) return null;
        const json = JSON.stringify([n.fill, n.runs]).toLowerCase();
        const page = doc().pages.find((p) => p.root.children.includes(n));
        return { v: Object.keys(COLORS).find((k) => json.includes(COLORS[k])) || "?", m: Math.round(n.m[4]), i: page ? page.root.children.indexOf(n) : -1 };
      },
      front: (label) => tool("reorder_layers", { ids: [node(label).id], action: "front" }),
      page: (name) => tool("add_page", { name, width: 400, height: 300 }),
      pages: () => doc().pages.map((p) => p.name),
      picture: async (label) => {
        await app.run("file.placeFiles", { files: [new File([await png(label)], `${label}.png`, { type: "image/png" })], x: 100, y: 100 });
      },
      hasPicture(label) {
        if (Object.values(doc().assets).some((a) => a.name?.startsWith(label) && a.bytes?.length > 100000)) return true;
        const c = node(label) && doc().pixels.get(node(label).id); // Pixel makes a layer of it
        return !!c && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((x, i) => i % 4 !== 3 && x);
      },
      /** Paints a square into the pixels of a layer, as a brush does. `w`, `h`: gives the layer this size first. */
      paint(label, x, y, color, w, h) {
        const n = node(label);
        let c = doc().pixels.get(n.id);
        if (w) {
          const next = Object.assign(document.createElement("canvas"), { width: w, height: h });
          next.getContext("2d").drawImage(c, 0, 0);
          doc().pixels.set(n.id, (c = next));
        }
        const g = c.getContext("2d");
        g.fillStyle = color;
        g.fillRect(x, y, 10, 10);
        doc().touch(n);
        doc().emit("change", { nodes: [n], structure: false, meta: false });
      },
      dot(label, x, y) {
        const c = doc().pixels.get(node(label)?.id);
        return c ? `${c.width} ${[...c.getContext("2d").getImageData(x + 5, y + 5, 1, 1).data].slice(0, 3)}` : "";
      },
      many: (n) => tool("grid_layout", {}).catch(() => {}).then(async () => {
        for (let i = 0; i < n; i++) await tool("add_shape", { type: "rect", x: (i % 40) * 18, y: Math.floor(i / 40) * 11, w: 14, h: 8, name: `m${i}`, fill: COLORS.gray });
      }),
    };
  };

  // ------------------------------------------------------------ Code
  const web = () => doc().web;
  const step = (fn) => (app.codeUI?.doc === doc() ? app.codeUI.step(fn) : fn());
  const code = {
    async setup() {
      app.newDoc({ name: "Live" });
      app.setStudio("code");
      const { workspaceFor } = await import("/src/ui/code/workspace.js");
      workspaceFor(app, app.doc).createProject({ "index.html": "<h1>Hi</h1>\n", "zz.txt": "end\n" });
      await window.jt.frames(4);
    },
    add: (label) => step(() => web().create(`${label}.txt`, `${label} gray\n`)),
    change: (label, v) => step(() => web().setText(`${label}.txt`, `${label} ${v}\n`, "api")),
    move: (label, by) => web().rename(`${label}.txt`, `${label}-${by}.txt`),
    del: (label) => tool("delete_file", { path: web().paths.find((p) => p.startsWith(label)) }),
    look(label) {
      const p = web().paths.find((x) => x === `${label}.txt` || x.startsWith(`${label}-`));
      return p ? { v: web().text(p).trim().split(" ")[1], m: Number(p.split("-")[1]?.split(".")[0] || 0), i: 0 } : null;
    },
    front: null,
    page: (name) => web().create(`${name}.html`, `<p>${name}</p>\n`),
    pages: () => web().paths.filter((p) => p.endsWith(".html")).map((p) => p.replace(".html", "")),
    picture: async (label) => web().create(`${label}.png`, await png(label)),
    hasPicture: (label) => (web().has(`${label}.png`) && web().bytes(`${label}.png`)?.length > 100000) || false,
    many: (n) => tool("write_file", { path: "large.txt", content: Array.from({ length: n * 10 }, (_, i) => `line ${i} of a long file`).join("\n") }),
  };

  // ------------------------------------------------------------ Office
  const office = (kind) => async () => {
    await (await import("/src/ui/office/open.js")).createOfficeDocument(app, kind, {});
    for (let i = 0; i < 100 && !(app.doc?.office?.kind === kind); i++) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 900));
  };
  const textOf = (b) => (b.runs || []).map((r) => r.text).join("");
  const para = (text) => ({ type: "paragraph", style: "Normal", runs: [{ text }] });
  const blocks = (label, fn) => commit(label, { ...model(), blocks: fn([...model().blocks]) });
  const at = (list, label) => list.findIndex((b) => textOf(b).startsWith(`${label} `));
  const document_ = {
    setup: office("document"),
    add: (label) => blocks("Add", (b) => [...b, para(`${label} gray`)]),
    change: (label, v) => blocks("Change", (b) => ((b[at(b, label)] = { ...b[at(b, label)], runs: [{ text: `${label} ${v}` }] }), b)),
    move: (label, by) => blocks("Move", (b) => ((b[at(b, label)] = { ...b[at(b, label)], para: { ...b[at(b, label)].para, indentLeft: by } }), b)),
    del: (label) => blocks("Delete", (b) => (b.splice(at(b, label), 1), b)),
    look(label) {
      const i = at(model().blocks, label);
      const b = model().blocks[i];
      return b ? { v: textOf(b).split(" ")[1], m: b.para?.indentLeft || 0, i } : null;
    },
    front: (label) => blocks("Order", (b) => [...b.splice(at(b, label), 1), ...b]),
    page: (name) => commit("Header", { ...model(), [name === "p2" ? "footer" : "header"]: [para(name)] }),
    pages: () => [...model().header, ...model().footer].map(textOf),
    picture: async (label) => {
      const bytes = await png(label);
      await commit("Picture", { ...model(), media: { ...model().media, [label]: { id: label, mime: "image/png", name: `${label}.png`, w: 300, h: 200, bytes } }, blocks: [...model().blocks, { type: "paragraph", style: "Normal", runs: [{ image: { src: label, w: 150, h: 100, alt: label }, text: "" }] }] });
    },
    hasPicture: (label) => bytesOk(model().media[label]),
    many: (n) => blocks("Many", (b) => [...b, ...Array.from({ length: n }, (_, i) => para(`m${i} ${"words of a long document ".repeat(8)}`))]),
  };

  const cellAt = (label) => {
    for (const s of model().sheets) for (const [ref, c] of Object.entries(s.cells)) if (c.v === label) return { s, ref, row: Number(ref.replace(/\D/g, "")) };
    return null;
  };
  const rows = { a: 1, b: 21, c: 41 }; // everybody writes in rows of their own
  const sheet = {
    setup: office("sheet"),
    add: (label) => tool("sheet_write_range", { start: `A${rows[label[0]] + Number(label.slice(1))}`, values: [[label, "gray", 0]], sheet: "Sheet1" }),
    change: (label, v) => tool("sheet_write_range", { start: `B${cellAt(label).row}`, values: [[v]], sheet: "Sheet1" }),
    move: (label, by) => tool("sheet_write_range", { start: `C${cellAt(label).row}`, values: [[by]], sheet: "Sheet1" }),
    del: (label) => tool("sheet_write_range", { start: `A${cellAt(label).row}`, values: [["", "", ""]], sheet: "Sheet1" }),
    look(label) {
      const c = cellAt(label);
      return c ? { v: c.s.cells[`B${c.row}`]?.v, m: c.s.cells[`C${c.row}`]?.v || 0, i: c.row } : null;
    },
    front: async (label) => {
      app.officeUI.selectCell?.(`A${cellAt(label).row}`);
      throw new Error("see the case for rows");
    },
    page: (name) => tool("sheet_add_sheet", { name }),
    pages: () => model().sheets.map((s) => s.name),
    picture: null,
    many: async (n) => void (await tool("sheet_write_range", { start: "E1", values: Array.from({ length: n }, (_, i) => Array.from({ length: 6 }, (_x, k) => i * k)) })),
  };

  const slideEl = (label) => {
    for (const s of model().slides) for (const e of s.elements) if (e.text === label) return { s, e };
    return null;
  };
  const putEl = (label, fn) => commit("Change", { ...model(), slides: model().slides.map((s) => ({ ...s, elements: s.elements.flatMap((e) => (e.text === label ? fn(e) : [e])) })) });
  const slides = {
    setup: office("slides"),
    add: (label) => tool("slides_add_shape", { slide: 1, shape: "rect", x: 40, y: 40, w: 120, h: 60, fill: COLORS.gray, text: label }),
    change: (label, v) => putEl(label, (e) => [{ ...e, fill: COLORS[v] }]),
    move: (label, by) => putEl(label, (e) => [{ ...e, x: e.x + by }]),
    del: (label) => putEl(label, () => []),
    look(label) {
      const h = slideEl(label);
      return h ? { v: Object.keys(COLORS).find((k) => COLORS[k] === h.e.fill), m: h.e.x, i: [...h.s.elements].sort((a, b) => (a.z < b.z ? -1 : 1)).indexOf(h.e) } : null;
    },
    front: async (label) => {
      const top = slideEl(label).s.elements.map((e) => e.z).sort().pop();
      const [z] = await keysBetween(top, null, 1);
      await putEl(label, (e) => [{ ...e, z }]);
    },
    page: (name) => tool("slides_add_slide", { layout: "title", title: name }),
    pages: () => model().slides.map((s) => s.elements.find((e) => e.ph === "title")?.text || ""),
    picture: async (label) => {
      const bytes = await png(label);
      await tool("slides_add_image", { slide: 1, data_uri: `data:image/png;base64,${btoa(bytes.reduce((s, b) => s + String.fromCharCode(b), ""))}`, x: 10, y: 10, w: 60, h: 40 });
      window.live.pics = (window.live.pics || 0) + 1;
    },
    hasPicture: (label, count) => Object.values(model().media).filter(bytesOk).length >= count,
    many: async (n) => {
      const zs = await keysBetween(null, null, 40);
      const base = model().slides[0];
      const ord = await keysBetween([...model().slides].map((s) => s.ord).sort().pop(), null, Math.ceil(n / 40));
      await commit("Many", { ...model(), slides: [...model().slides, ...ord.map((o, k) => ({ ...base, id: `many${k}`, ord: o, elements: zs.map((z, i) => ({ ...base.elements[0], id: `me${k}x${i}`, ph: undefined, z, text: `m${k}x${i}`, x: i * 20, y: k * 5, w: 18, h: 20 })) }))] });
    },
  };

  const boardEl = (label) => Object.values(model().elements).find((e) => JSON.stringify(e.text ?? "").includes(label));
  const board = {
    setup: office("board"),
    add: (label) => tool("board_add_sticky", { text: label, x: 40, y: 40 }),
    change: (label, v) => tool("board_update", { ids: [boardEl(label).id], fill: COLORS[v] }),
    move: (label, by) => tool("board_update", { ids: [boardEl(label).id], x: boardEl(label).x + by }),
    del: (label) => tool("board_delete", { ids: [boardEl(label).id] }),
    look(label) {
      const e = boardEl(label);
      return e ? { v: Object.keys(COLORS).find((k) => JSON.stringify(e).includes(COLORS[k])) || "gray", m: Math.round(e.x), i: Object.values(model().elements).filter((o) => o.z < e.z).length } : null;
    },
    front: (label) => tool("board_arrange", { ids: [boardEl(label).id], order: "front" }),
    page: (name) => tool("board_page", { action: "add", name }),
    pages: () => model().pages.map((p) => p.name),
    picture: async (label) => {
      const bytes = await png(label);
      if (!Object.keys(model().elements).length) await board.add("like");
      const like = Object.values(model().elements)[0];
      await commit("Picture", { ...model(), media: { ...model().media, [label]: { id: label, mime: "image/png", name: label, w: 300, h: 200, bytes } }, elements: { ...model().elements, [`i${label}`]: { ...like, id: `i${label}`, type: "image", media: label, text: "", x: 0, y: 300, w: 150, h: 100, z: `${like.z}V` } } });
    },
    hasPicture: (label) => bytesOk(model().media[label]),
    many: async (n) => {
      if (!Object.keys(model().elements).length) await board.add("like");
      const like = Object.values(model().elements)[0];
      const zs = await keysBetween(like.z, null, n);
      await commit("Many", { ...model(), elements: { ...model().elements, ...Object.fromEntries(zs.map((z, i) => [`many${i}`, { ...like, id: `many${i}`, z, text: `m${i}`, x: (i % 40) * 50, y: Math.floor(i / 40) * 50 }])) } });
    },
  };

  // ------------------------------------------------------------ Scene, Proto, Sound
  const clip = (label) => Object.values(model().clips).find((c) => c.name === label);
  const scene = {
    setup: async () => void (await (await import("/src/scene/host.js")).newScene(app, { template: "title" }), await new Promise((r) => setTimeout(r, 900))),
    add: (label) => tool("scene_add_layer", { type: "solid", color: COLORS.gray, name: label, start: 6 + rows[label[0]] + 6 * Number(label.slice(1)), dur: 2 }),
    change: (label, v) => tool("scene_update_clips", { ids: [clip(label).id], props: { color: COLORS[v] } }),
    move: (label, by) => tool("scene_update_clips", { ids: [clip(label).id], props: { x: 960 + by } }),
    del: (label) => tool("scene_delete_clips", { ids: [clip(label).id] }),
    look(label) {
      const c = clip(label);
      return c ? { v: Object.keys(COLORS).find((k) => COLORS[k] === c.color), m: c.x, i: model().tracks.findIndex((t) => t.id === c.track) } : null;
    },
    front: null,
    page: (name) => tool("scene_track", { action: "add", kind: "video", name }),
    pages: () => model().tracks.map((t) => t.name),
    picture: async (label) => {
      const bytes = await png(label);
      await commit("Picture", { ...model(), media: { ...model().media, [label]: { id: label, mime: "image/png", kind: "image", name: label, w: 300, h: 200, bytes } } });
    },
    hasPicture: (label) => bytesOk(model().media[label]),
    many: async (n) => {
      const like = Object.values(model().clips).find((c) => c.type === "solid");
      await commit("Many", { ...model(), clips: { ...model().clips, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`many${i}`, { ...like, id: `many${i}`, name: `m${i}`, start: 200 + i, dur: 1 }])) } });
    },
  };

  const pnode = (label) => Object.values(model().nodes).find((n) => n.name === label);
  const proto = {
    setup: async () => void (await (await import("/src/proto/host.js")).newProto(app, { starter: "desktop" }), await new Promise((r) => setTimeout(r, 900))),
    add: (label) => tool("proto_create", { nodes: [{ type: "rect", name: label, x: 20, y: 20, w: 100, h: 60, fill: COLORS.gray }], parent: Object.values(model().nodes).find((n) => n.name === "Desktop").id }),
    change: (label, v) => tool("proto_update", { updates: [{ id: pnode(label).id, set: { fill: COLORS[v] } }] }),
    move: (label, by) => tool("proto_update", { updates: [{ id: pnode(label).id, set: { x: pnode(label).x + by } }] }),
    del: (label) => tool("proto_delete", { ids: [pnode(label).id] }),
    look(label) {
      const n = pnode(label);
      return n ? { v: Object.keys(COLORS).find((k) => JSON.stringify(n.fills).toLowerCase().includes(COLORS[k])), m: n.x, i: Object.values(model().nodes).filter((o) => o.parent === n.parent && o.ord < n.ord).length } : null;
    },
    front: (label) => tool("proto_move", { ids: [pnode(label).id], parent: pnode(label).parent }),
    page: async (name) => {
      const last = Object.values(model().pages).map((p) => p.ord).sort().pop();
      const [ord] = await keysBetween(last, null, 1);
      await commit("Page", { ...model(), pages: { ...model().pages, [name]: { id: name, name, ord, bg: "#f4f4f5", flows: [] } } });
    },
    pages: () => Object.values(model().pages).map((p) => p.name),
    picture: async (label) => {
      const bytes = await png(label);
      await commit("Picture", { ...model(), media: { ...model().media, [label]: { id: label, mime: "image/png", name: label, w: 300, h: 200, bytes } } });
    },
    hasPicture: (label) => bytesOk(model().media[label]),
    many: async (n) => {
      const nodes = Array.from({ length: n }, (_, i) => ({ type: "rect", name: `m${i}`, x: (i % 40) * 30, y: Math.floor(i / 40) * 20, w: 24, h: 14, fill: COLORS.gray }));
      for (let i = 0; i < n; i += 100) await tool("proto_create", { nodes: nodes.slice(i, i + 100) });
    },
  };

  const track = (label) => Object.entries(model().tracks).map(([id, t]) => ({ ...t, id })).find((t) => t.name === label);
  const op = async (...ops) => commit("Edit", (await import("/src/engine/sound/ops.js")).applyAll(model(), ops).model);
  const sound = {
    setup: async () => void (await (await import("/src/sound/index.js")).newSound(app, { start: "song" }), await new Promise((r) => setTimeout(r, 900))),
    add: (label) => op({ op: "track.create", type: "pattern", fields: { name: label } }),
    change: (label, v) => op({ op: "track.update", id: track(label).id, set: { color: COLORS[v] } }),
    move: (label, by) => op({ op: "track.update", id: track(label).id, set: { pan: by / 100 } }),
    del: (label) => op({ op: "track.delete", ids: [track(label).id] }),
    look(label) {
      const t = track(label);
      return t ? { v: Object.keys(COLORS).find((k) => COLORS[k] === t.color), m: Math.round(t.pan * 100), i: Object.values(model().tracks).filter((o) => o.ord < t.ord).length } : null;
    },
    front: (label) => op({ op: "track.move", ids: [track(label).id], before: Object.entries(model().tracks).filter(([id]) => id !== "master").sort((a, b) => (a[1].ord < b[1].ord ? -1 : 1))[0][0] }),
    page: (name) => op({ op: "section.create", fields: { name, start: 0, len: 960 * 4 } }),
    pages: () => Object.values(model().sections).map((x) => x.name),
    picture: null,
    many: null,
  };

  // ------------------------------------------------------------ one text that two people write in
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const texts = {
    canvas: {
      make: () => tool("add_text", { text: "The quick fox", x: 60, y: 200, fontSize: 30, name: "txt" }),
      read: () => { let s = ""; doc().walkAll((n) => { if (n.name === "txt") s = doc().stories?.[n.storyId] ? JSON.stringify(doc().stories[n.storyId]) : JSON.stringify(n); }); return s; },
      point: async () => { app.setTool("move"); await window.jt.quiet(); let n; doc().walkAll((x) => { if (x.name === "txt") n = x; }); const [x, y] = app.pageToScreen(n.m[4] + 30, n.m[5] + 15); const r = app.cv.stage.getBoundingClientRect(); return { x: r.left + x, y: r.top + y, count: 2 }; },
    },
    code: {
      make: () => tool("write_file", { path: "txt.txt", content: "The quick fox" }),
      read: () => web().text("txt.txt") || "",
      point: async () => { await app.codeUI.openFile("txt.txt"); await wait(300); const r = [...document.querySelectorAll(".cm-line")].find((e) => e.getBoundingClientRect().width).getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2, count: 1 }; },
    },
    document: {
      make: () => blocks("Text", (b) => [...b, para("The quick fox")]),
      read: () => model().blocks.map(textOf).filter((x) => x.includes("fox") || x.includes("quick")).join("|"),
      point: () => { const w = document.createTreeWalker(document.querySelector(".of-oed") || document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.data.includes("quick")) break; const g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, count: 1 }; },
    },
    slides: {
      make: () => tool("slides_set_text", { slide: 1, placeholder: "title", text: "The quick fox" }),
      read: () => JSON.stringify(model().slides[0].elements.find((e) => e.ph === "title")?.text ?? ""),
      point: () => { const id = model().slides[0].elements.find((x) => x.ph === "title").id; const w = (e) => e.getBoundingClientRect().width; const el = [...document.querySelectorAll("[data-id]")].filter((e) => e.dataset.id === id).sort((a, b) => w(b) - w(a))[0]; const r = el.getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2, count: 2 }; },
    },
    board: {
      make: () => tool("board_add_sticky", { text: "The quick fox", x: 100, y: 100 }),
      read: () => JSON.stringify(Object.values(model().elements).find((e) => /quick|fox/.test(e.text))?.text ?? ""),
      key: "Enter",
      select: () => { const e = Object.values(model().elements).find((x) => /quick/.test(x.text)); app.officeUI.select?.([e.id]); (window.live.view || app.officeUI)?.select?.([e.id]); },
    },
    proto: {
      make: () => tool("proto_create", { nodes: [{ type: "text", name: "txt", x: 100, y: 200, text: "The quick fox" }] }),
      read: () => (pnode("txt")?.text?.runs || []).map((r) => r.t).join(""),
      point: () => { const n = pnode("txt"); const ws = app.protoUI; ws.select([n.id]); const p = ws.toStage(n.x + 30, n.y + 8); const r = document.querySelector("[class*=proto][class*=stage]").getBoundingClientRect(); return { x: r.x + p.x, y: r.y + p.y, count: 2 }; },
    },
  };
  texts.vector = texts.pixel = texts.layout = texts.canvas;
  window.live.text = async (studio, what) => {
    const f = texts[studio]?.[what];
    if (!f) return "missing";
    const r = await f();
    return what === "make" ? null : r;
  };

  window.live.drivers = { vector: canvas("vector"), pixel: canvas("pixel"), layout: canvas("layout"), code, document: document_, sheet, slides, board, scene, proto, sound };
  /** Calls one function of a driver; "missing" when the studio has nothing like it. */
  window.live.do = async (studio, what, ...args) => {
    const fn = window.live.drivers[studio][what];
    if (!fn) return "missing";
    const r = await fn(...args);
    return ["look", "pages", "hasPicture", "dot"].includes(what) ? r : null;
  };
}

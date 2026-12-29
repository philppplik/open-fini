// Proto Studio: frames look right at every zoom, after every change and on every screen, and a picture of a frame looks
// like the frame. The functions run in the page (they are sent as text), so they must not use anything from this file.

const options = { studio: "proto", prefs: { labsProto: true } };

const open = async (j, what) => {
  await j.eval(async (what) => {
    const host = await import("/src/proto/host.js");
    if (what === "blank") host.newProto(window.openfini, { starter: "blank" });
    else await host.newProtoFromTemplate(window.openfini, what);
  }, what);
  await j.until(() => window.openfini.protoUI?.view.size.w > 0, "a design on the canvas");
  await j.eval(() => {
    const F = (value) => ({ mode: "fixed", value });
    window.pt = {
      F,
      solid: (color, more) => ({ type: "solid", color, ...more }),
      frames: async (n = 4) => {
        for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
      },
      frame: (id, x, color, more = {}, children = []) => {
        const u = window.openfini.protoUI;
        u.run({ op: "node.create", type: "frame", id, page: u.page, fields: { name: id, x, y: 0, w: F(200), h: F(200), fills: [{ type: "solid", color }], ...more }, children });
      },
    };
  });
  await j.eval(() => window.pt.frames(6));
};

export const journeys = [
  {
    name: "proto-frames-zoom",
    options,
    async run(j) {
      await open(j, "design-system");
      const r = await j.eval(() => {
        const u = window.openfini.protoUI;
        return { zoom: u.view.camera.zoom, states: [...u.view.roots.values()].map((x) => x.state) };
      });
      j.ok(r.zoom < 0.1, "a large template opens zoomed out");
      j.ok(r.states.every((s) => s === "live"), `frames of a normal page are drawn in full, not as gray boxes: ${r.states}`);
      // every page has its own view, fitted the first time
      const pages = await j.eval(async () => {
        const u = window.openfini.protoUI;
        const first = u.view.camera;
        const m = u.model();
        const other = Object.keys(m.pages).find((p) => p !== u.page);
        const back = u.page;
        const top = (p) => Object.values(m.nodes).find((n) => n.page === p && n.parent == null).id;
        const go = async (p) => {
          u.goTo(top(p));
          await window.pt.frames();
        };
        await go(other);
        const cam = u.view.camera;
        u.view.setCamera({ x: 7, y: 8, zoom: 0.5 });
        await go(back);
        u.view.setCamera(first);
        await go(other);
        return { cam, first, again: u.view.camera, n: u.view.roots.size };
      });
      j.ok(JSON.stringify(pages.cam) !== JSON.stringify(pages.first), "another page does not keep the camera of the first one");
      j.ok(pages.n > 0, "and shows its layers");
    },
  },
  {
    name: "proto-frames-changes",
    options,
    async run(j) {
      await open(j, "blank");
      const r = await j.eval(async () => {
        const u = window.openfini.protoUI;
        const { frame, frames, F } = window.pt;
        frame("fa", 0, "#ff0000");
        frame("fb", 50, "#00ff00");
        frame("fc", 100, "#0000ff");
        u.view.setCamera({ x: 50, y: 50, zoom: 1 });
        await frames();
        const out = {};
        const { hitTest } = await import("/src/proto/geometry.js");
        const top = () => hitTest(u.view.geo, 150, 100)[0]?.id;
        out.top = top();
        u.run({ op: "node.move", ids: ["fa"], parent: null, page: u.page, after: "fc" });
        await frames();
        out.reordered = top();
        // far away and back
        u.run({ op: "node.update", id: "fb", set: { x: 90000 } });
        await frames();
        u.run({ op: "node.update", id: "fb", set: { x: 50 } });
        await frames(6);
        out.back = [u.view.roots.get("fb").state, u.box("fb").x];
        // changed while small
        u.view.setCamera({ x: 300, y: 200, zoom: 0.2 });
        await frames();
        u.run({ op: "node.update", id: "fc", set: { "w.value": 400 } });
        await frames(6);
        out.small = u.box("fc").w;
        // a level line is drawn
        u.run({ op: "node.create", type: "line", id: "ln", page: u.page, fields: { x: 0, y: 300, w: F(100), h: F(0), strokes: [{ color: "#000000", w: 2, align: "center" }] } });
        await frames();
        const svg = u.view.elementOf("ln").querySelector("svg");
        out.line = [svg.clientWidth, svg.clientHeight, svg.querySelector("line").getBBox().height];
        return out;
      });
      j.equal(r.top, "fc", "the last frame is in front");
      j.equal(r.reordered, "fa", "a click hits the frame that was brought to the front");
      j.equal(JSON.stringify(r.back), JSON.stringify(["live", 50]), "a frame that was far away shows again where it is");
      j.equal(r.small, 400, "changes made while zoomed out show");
      j.equal(JSON.stringify(r.line), JSON.stringify([100, 1, 0]), "a level line has a box the browser draws");
    },
  },
  {
    name: "proto-frames-typing",
    options,
    async run(j) {
      await open(j, "blank");
      await j.eval(async () => {
        const { frame, frames } = window.pt;
        frame("fa", 0, "#ffffff", { clip: true }, [{ type: "text", id: "tx", fields: { x: 150, y: 150, text: { runs: [{ t: "Hi", s: {} }], style: { font: "Inter", size: 16 }, autoSize: "width" } } }]);
        window.openfini.protoUI.view.setCamera({ x: 100, y: 50, zoom: 1 });
        await frames();
        window.openfini.protoUI.editText("tx");
        await frames();
      });
      await j.type(" and a long text that goes over the edge of its frame");
      const moved = await j.eval(() => {
        const v = window.openfini.protoUI.view;
        const list = [v.stage];
        for (const r of v.roots.values()) list.push(...r.els.values());
        return list.filter((el) => el.scrollLeft || el.scrollTop).length;
      });
      j.equal(moved, 0, "the content of the frame does not scroll away while typing");
    },
  },
  {
    name: "proto-frames-turned",
    options,
    async run(j) {
      await open(j, "blank");
      const at = await j.eval(async () => {
        const u = window.openfini.protoUI;
        window.pt.frame("fa", 100, "#ffffff", { rot: 30, "w": window.pt.F(300) });
        u.view.setCamera({ x: 200, y: 200, zoom: 1 });
        u.select(["fa"]);
        await window.pt.frames();
        const { corners } = await import("/src/proto/geometry.js");
        const c = corners(u.box("fa"));
        const s = u.view.stage.getBoundingClientRect();
        return c.map((p) => ({ x: s.x + 200 + p.x, y: s.y + 200 + p.y }));
      });
      // the middle of the right edge, 60 px along the turned direction
      const mid = { x: (at[1].x + at[2].x) / 2, y: (at[1].y + at[2].y) / 2 };
      const a = Math.PI / 6;
      await j.drag(j.point(mid.x, mid.y), j.point(mid.x + 60 * Math.cos(a), mid.y + 60 * Math.sin(a)));
      const r = await j.eval(async () => {
        const u = window.openfini.protoUI;
        await window.pt.frames();
        const { corners } = await import("/src/proto/geometry.js");
        const n = u.model().nodes.fa;
        const s = u.view.stage.getBoundingClientRect();
        const p = corners(u.box("fa"))[0];
        return { w: n.w.value, h: n.h.value, rot: n.rot, x: s.x + 200 + p.x, y: s.y + 200 + p.y };
      });
      j.ok(Math.abs(r.w - 360) <= 1 && r.h === 200 && r.rot === 30, `a turned frame grows along its own edge: ${JSON.stringify(r)}`);
      j.ok(Math.hypot(r.x - at[0].x, r.y - at[0].y) < 1.5, "and the opposite corner stays");
    },
  },
  {
    name: "proto-frames-picture",
    options: { ...options, view: { width: 1700, height: 1000 } },
    async run(j) {
      await open(j, "blank");
      const box = await j.eval(async () => {
        const u = window.openfini.protoUI;
        const { F, solid, frames } = window.pt;
        const st = (w, align, color = "#111827", more = {}) => ({ color, w, align, ...more });
        const lin = { type: "linear", angle: 60, stops: [{ at: 0, color: "#ff0080" }, { at: 1, color: "#0080ff" }] };
        const R = (x, y, w, h, f) => ({ type: "rect", fields: { x, y, w: F(w), h: F(h), ...f } });
        const Fr = (f, children = []) => ({ type: "frame", fields: { x: 20, y: 20, w: F(80), h: F(80), clip: false, fills: [solid("#dbeafe")], ...f }, children });
        const shadow = (more) => ({ type: "shadow", x: 4, y: 8, blur: 12, spread: 0, color: "#000000aa", ...more });
        const cells = {
          sides: [Fr({ strokes: [st(4, "inside", "#111827", { sides: [2, 6, 12, 0] })] })],
          strokes: [Fr({ radius: 12, strokes: [st(4, "inside", "#dc2626"), st(6, "center", "#16a34a"), st(10, "outside", "#2563eb")] })],
          hidden: [Fr({ strokes: [st(8, "inside", "#111827", { visible: false })] })],
          clear: [Fr({ fills: [], strokes: [st(2, "inside")], effects: [shadow()] })],
          inset: [Fr({ effects: [shadow({ inset: true })] })],
          turned: [Fr({ rot: 25, clip: true }, [R(40, 10, 60, 30, { fills: [solid("#1d4ed8")] })])],
          clip: [Fr({ clip: true, radius: 20, strokes: [st(8, "inside")] }, [R(-10, 40, 60, 60, { fills: [solid("#f43f5e")] })])],
          faded: [Fr({ opacity: 0.5 }, [R(20, 20, 80, 40, { fills: [solid("#22c55e")] })])],
          blend: [R(20, 20, 60, 60, { fills: [solid("#facc15")] }), R(40, 40, 60, 60, { blend: "multiply", fills: [solid("#22d3ee")] })],
          radial: [R(10, 30, 100, 50, { fills: [{ type: "radial", center: [0.3, 0.3], stops: lin.stops }] })],
          repeat: [R(20, 20, 80, 80, { fills: [{ type: "linear", angle: 90, spread: "repeat", period: 0.25, stops: lin.stops }] })],
          line: [{ type: "line", fields: { x: 10, y: 60, w: F(90), h: F(0), strokes: [st(6, "center", "#111827", { cap: "round", end: "triangle" })] } }],
          stack: [{ type: "frame", fields: { x: 10, y: 30, w: { mode: "hug" }, h: { mode: "hug" }, clip: false, fills: [], layout: { type: "flex", dir: "row", gap: 0, reverseZ: true } }, children: ["#ef4444", "#22c55e"].map((c) => ({ type: "frame", fields: { w: F(30), h: F(40), clip: false, pos: "flow", fills: [solid(c)] }, children: [R(15, 10, 30, 10, { fills: [solid(c)] })] })) }],
          fractions: [R(20.3, 40.7, 60.4, 30.6, { fills: [solid("#ffffff")], strokes: [st(1, "inside")] })],
        };
        const names = Object.keys(cells);
        const res = u.run({ op: "node.create", type: "frame", page: u.page, fields: { x: 0, y: 0, w: F(840), h: F(240), fills: [solid("#f8fafc")] }, children: names.map((name, i) => ({ type: "frame", fields: { name, x: (i % 7) * 120, y: Math.floor(i / 7) * 120, w: F(120), h: F(120), clip: false, fills: [] }, children: cells[name] })) });
        window.pt.root = res.ids[0];
        window.pt.names = names;
        u.clear();
        u.view.setCamera({ x: 20, y: 20, zoom: 1 });
        u.view.canvas.style.visibility = u.tools.el.style.visibility = "hidden";
        await frames();
        const s = u.view.stage.getBoundingClientRect();
        return { x: s.x + 20, y: s.y + 20, width: 840, height: 240 };
      });
      const { data } = await j.s("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } });
      const off = await j.eval(async (shot) => {
        const { exportImage } = await import("/src/proto/export-image.js");
        const model = window.openfini.protoUI.model();
        const read = async (bytes, type) => {
          const url = URL.createObjectURL(new Blob([bytes], { type }));
          const img = new Image();
          img.src = url;
          await img.decode();
          const c = new OffscreenCanvas(840, 240).getContext("2d");
          c.drawImage(img, 0, 0, 840, 240);
          URL.revokeObjectURL(url);
          return c.getImageData(0, 0, 840, 240).data;
        };
        const a = await read(Uint8Array.from(atob(shot), (c) => c.charCodeAt(0)), "image/png");
        const out = [];
        // SVG files have no inner shadows, and edges between pixels stay between pixels
        for (const [format, skip] of [["png", []], ["svg", ["inset", "fractions"]]]) {
          const r = await exportImage(model, { ids: [window.pt.root], format });
          const b = await read(r.bytes, r.mime);
          const n = window.pt.names.map(() => 0);
          for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 48) n[Math.floor(i / 4 / 840 / 120) * 7 + Math.floor(((i / 4) % 840) / 120)]++;
          window.pt.names.forEach((name, i) => n[i] > 90 && !skip.includes(name) && out.push(`${format} ${name}: ${n[i]} px`));
        }
        return out;
      }, data);
      j.equal(off.join(", "), "", "pictures of a frame look like the frame on the canvas");
    },
  },
  {
    name: "logo-without-a-tile",
    options: { studio: "vector" },
    async run(j) {
      const look = () =>
        j.eval(() => {
          const el = document.querySelector("button.of-brand .of-brand__logo");
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return { mask: s.maskImage || s.webkitMaskImage, ink: s.backgroundColor, text: getComputedStyle(el.parentElement).color, border: s.borderTopWidth, radius: s.borderTopLeftRadius, shadow: s.boxShadow, w: r.width, h: r.height };
        });
      for (const [key, value] of [["theme", "light"], ["theme", "dark"], ["highContrast", true]]) {
        await j.eval((k, v) => window.openfini.setPref(k, v), key, value);
        const s = await look();
        j.ok(s.mask.includes("mark-black") && s.ink === s.text, `the mark itself in the text color (${key} ${value})`);
        j.ok(s.border === "0px" && s.radius === "0px" && s.shadow === "none" && s.w >= 18 && s.w === s.h, `no box around it (${key} ${value})`);
      }
    },
  },
];

// Pixel tools on a photo that was just opened: every tool changes the photo at once, one undo brings it back, and no
// tool leaves an empty layer behind. Also: an adjustment is selected, the photo is locked, nothing is there to work on.
const at = { from: [150, 120], to: [230, 160] };

/** Opens a photo-like picture in a new tab and closes the others. */
async function openPhoto(j) {
  await j.eval(async () => {
    const app = window.openfini;
    for (const d of [...app.docs]) d.saved = true, app.closeDoc(d);
    const c = Object.assign(document.createElement("canvas"), { width: 400, height: 300 });
    const g = c.getContext("2d");
    const sky = g.createLinearGradient(0, 0, 400, 300);
    sky.addColorStop(0, "#5d88b8");
    sky.addColorStop(1, "#b98a55");
    g.fillStyle = sky;
    g.fillRect(0, 0, 400, 300);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `hsl(${(i * 47) % 360} 45% ${30 + ((i * 13) % 45)}%)`;
      g.fillRect((i * 71) % 400, (i * 37) % 300, 6 + (i % 9), 5 + (i % 7));
    }
    g.fillStyle = "#d01818"; // a red eye
    g.beginPath();
    g.arc(150, 120, 9, 0, 7);
    g.fill();
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const { openDroppedFiles } = await import("/src/ui/open-drop.js");
    await openDroppedFiles(app, [{ path: "photo.png", file: new File([blob], "photo.png", { type: "image/png" }) }]);
    app.style.primary = "#12c04a";
    window.toasts = [];
    if (!window.listening) (window.listening = true), app.on("toast", (t) => window.toasts.push(t.message));
    window.hash = () => {
      const p = app.page.root.children.find((n) => n.type === "pixel");
      const d = app.doc.getPixels(p).getContext("2d").getImageData(0, 0, p.w, p.h).data;
      let h = 7;
      for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619);
      return h;
    };
  });
  await j.until(() => window.openfini.doc?.name === "photo" && window.openfini.studio === "pixel" && window.openfini.page.w === 400, "the photo");
  await j.settle();
  await j.settle();
}

const look = (j) => j.eval(() => ({
  hash: window.hash(), layers: window.openfini.page.root.children.map((n) => n.name), active: window.openfini.activeNode?.name ?? null,
  steps: window.openfini.doc.history.index, area: !!window.openfini.state.pixelMask, toasts: window.toasts.splice(0),
}));

async function use(j, id) {
  await j.eval((t) => window.openfini.setTool(t), id);
  await j.until((t) => window.openfini.tool.id === t && (window.openfini.tool.impl !== null || t === "fill" || t === "gradient"), `the tool ${id}`, 15000, id);
  const [from, to] = [await j.point(...at.from), await j.point(...at.to)];
  if (id === "clone" || id === "heal") await j.click(await j.point(320, 60), { modifiers: 1 }); // the source
  if (id === "patch") {
    const ring = await Promise.all(Array.from({ length: 13 }, (_, i) => j.point(150 + 30 * Math.cos(i * 0.5236), 120 + 30 * Math.sin(i * 0.5236))));
    const mouse = (type, p, down) => j.s("Input.dispatchMouseEvent", { type, ...p, button: "left", buttons: down, clickCount: 1 });
    await mouse("mousePressed", ring[0], 1);
    for (const p of ring) await mouse("mouseMoved", p, 1);
    await mouse("mouseReleased", ring[12], 0);
    await j.settle();
  }
  if (id === "transform-3d") {
    await j.drag(await j.point(0, 0), to);
    await j.key("Enter");
  } else if (["magic-eraser", "fill", "wand", "color-range", "redeye"].includes(id)) await j.click(from);
  else await j.drag(from, to);
  if (id === "liquify") await j.key("Enter");
}

/** The tool changes the photo as one step; `patch` has a step for its outline before that. */
async function changesPhoto(j, id, when, steps = id === "patch" ? 2 : 1) {
  const before = await look(j);
  await use(j, id);
  await j.until((h) => window.hash() !== h, `${id} to change the photo (${when})`, 9000, before.hash);
  const after = await look(j);
  j.equal(after.layers, before.layers, `${id} leaves no new layer (${when})`);
  j.equal(after.active, "Background", `${id} shows which layer it works on (${when})`);
  j.equal(after.steps - before.steps, steps, `${id} is one step (${when})`);
  await j.key("Mod+Z");
  await j.until((h) => window.hash() === h, `one undo to bring the photo back after ${id} (${when})`, 5000, before.hash);
}

const ALL = ["brush", "pixel-pencil", "eraser", "magic-eraser", "clone", "heal", "spot-heal", "patch", "object-eraser", "redeye", "smudge", "blur", "sharpen", "dodge", "burn", "sponge", "liquify", "transform-3d", "fill", "gradient"];
const each = (name, tools) => ({
  name,
  options: { studio: "pixel" },
  async run(j) {
    for (const id of tools) {
      await openPhoto(j);
      j.equal((await look(j)).active, "Background", "an opened photo is selected");
      await changesPhoto(j, id, "photo just opened");
      await openPhoto(j);
      await j.eval(() => window.openfini.clearSelection());
      await changesPhoto(j, id, "nothing selected");
    }
  },
});

export const journeys = [
  each("pixel-tools-paint", ALL.slice(0, 7)),
  each("pixel-tools-repair", ALL.slice(7, 13)),
  each("pixel-tools-tone", ALL.slice(13)),
  {
    name: "pixel-tools-with-adjustment",
    options: { studio: "pixel" },
    async run(j) {
      for (const id of ["brush", "eraser", "spot-heal", "dodge", "liquify", "transform-3d", "fill"]) {
        await openPhoto(j);
        await j.eval(async () => {
          const { addEffectLayer } = await import("/src/core/raster.js");
          await addEffectLayer(window.openfini, "adjustment", "curves");
        });
        j.equal((await look(j)).active, "Curves", "the new adjustment is selected");
        await changesPhoto(j, id, "adjustment selected");
      }
      for (const id of ["wand", "color-range"]) {
        await openPhoto(j);
        await j.eval((t) => {
          window.openfini.clearSelection();
          window.openfini.setToolOption(t, "sample", "layer");
        }, id);
        await use(j, id);
        const s = await look(j);
        j.ok(s.area && s.active === "Background" && !s.toasts.length, `${id} selects on the photo at once: ${JSON.stringify(s)}`);
      }
    },
  },
  {
    name: "pixel-tools-nothing-there",
    options: { studio: "pixel" },
    async run(j) {
      // a locked photo: a message, nothing else
      await openPhoto(j);
      await j.eval(() => {
        const app = window.openfini;
        app.doc.set(app.page.root.children[0], { locked: true });
        app.clearSelection();
      });
      for (const id of ["eraser", "magic-eraser", "clone", "spot-heal", "object-eraser", "liquify", "transform-3d"]) {
        const before = await look(j);
        await use(j, id);
        await j.settle();
        const after = await look(j);
        j.equal([after.hash, after.layers, after.steps], [before.hash, before.layers, before.steps], `${id} leaves a locked photo alone`);
        j.ok(after.toasts.some((m) => /locked/.test(m)), `${id} says that the photo is locked: ${JSON.stringify(after.toasts)}`);
        await j.eval(() => window.openfini.setTool("move"));
      }
      // painting starts a layer of its own there; the layer and the stroke are one step
      for (const id of ["brush", "gradient", "fill"]) {
        const before = await look(j);
        await use(j, id);
        await j.until((n) => window.openfini.page.root.children.length === n && window.openfini.doc.history.canUndo, `a layer of ${id}`, 5000, 2);
        const made = await look(j);
        j.equal(made.steps - before.steps, 1, `${id} with its layer is one step`);
        if (id === "fill") j.ok(made.toasts.some((m) => /whole layer/.test(m)), "filling over the photo says so");
        if (id === "gradient") {
          // a changed option replaces the gradient, still one step with its layer
          await j.eval(() => window.openfini.setToolOption("gradient", "type", "radial"));
          await j.settle();
          const changed = await look(j);
          j.equal([changed.layers.length, changed.steps], [2, made.steps], "a changed gradient stays one step on one layer");
        }
        await j.key("Mod+Z");
        await j.settle();
        const undone = await look(j);
        j.equal([undone.hash, undone.layers], [before.hash, before.layers], `one undo takes back ${id} and its layer`);
        await j.eval(() => window.openfini.clearSelection());
      }
      // a click without a gradient leaves nothing
      await j.eval(() => window.openfini.setTool("gradient"));
      await j.click(await j.point(200, 200));
      j.equal((await look(j)).layers, ["Background"], "a click with the gradient tool leaves no layer");
      // an empty page: retouching says what to do
      await j.eval(() => window.openfini.doc.remove(window.openfini.page.root.children[0]) || window.openfini.clearSelection());
      await j.eval(() => {
        window.hash = () => 0;
        window.toasts.length = 0;
      });
      await use(j, "smudge");
      const s = await look(j);
      j.ok(!s.layers.length && s.toasts.some((m) => /no picture layer/.test(m)), `smudging nothing: ${JSON.stringify(s)}`);
    },
  },
];

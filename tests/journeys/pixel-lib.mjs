// Shared by the Pixel journeys.
export const at = (j, x, y) => j.point(x, y);

/** A blue 400 x 300 picture with a red square at 100,100 (20 px) that is selected. */
export async function blank(j) {
  await j.eval(async () => {
    const app = window.openfini;
    for (const d of [...app.docs]) d.saved = true, app.closeDoc(d);
    const c = Object.assign(document.createElement("canvas"), { width: 400, height: 300 });
    const g = c.getContext("2d");
    g.fillStyle = "#0000ff";
    g.fillRect(0, 0, 400, 300);
    g.fillStyle = "#ff0000";
    g.fillRect(100, 100, 20, 20);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const { openDroppedFiles } = await import("/src/ui/open-drop.js");
    await openDroppedFiles(app, [{ path: "square.png", file: new File([blob], "square.png", { type: "image/png" }) }]);
  });
  await j.until(() => window.openfini.doc?.name === "square" && window.openfini.studio === "pixel" && window.openfini.page.w === 400, "the picture");
  await j.settle();
  await j.eval(async () => {
    const app = window.openfini;
    const [{ Mask }, { setMask }] = await Promise.all([import("/src/engine/pixel/selection.js"), import("/src/core/pixel.js")]);
    setMask(app, Mask.rect(400, 300, 100, 100, 20, 20), "Select");
  });
  await j.settle();
}

// Shared by the journeys of the export dialogs.
/** Opens a picture from the app's own files as a Pixel document: `width` px wide. Saving is noted in window.exported. */
export async function picture(j, { url = "/assets/launch/artwork.webp", width = 2400, name = "hibiscus-valley", holes = false } = {}) {
  await j.eval(async (o) => {
    const app = window.openfini;
    for (const d of [...app.docs]) d.saved = true, app.closeDoc(d);
    const bmp = await createImageBitmap(await (await fetch(o.url)).blob());
    const c = Object.assign(document.createElement("canvas"), { width: o.width, height: Math.round((o.width * 2) / 3) });
    const g = c.getContext("2d");
    const k = Math.max(c.width / bmp.width, c.height / bmp.height);
    g.drawImage(bmp, (c.width - bmp.width * k) * 0.33, (c.height - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
    if (o.holes) g.clearRect(0, 0, c.width / 4, c.height / 4);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const { openDroppedFiles } = await import("/src/ui/open-drop.js");
    await openDroppedFiles(app, [{ path: `${o.name}.png`, file: new File([blob], `${o.name}.png`, { type: "image/png" }) }]);
    const { platform } = await import("/src/platform/index.js");
    window.exported = [];
    platform.saveFile = async (s) => {
      const bytes = s.bytes ?? (await s.bytesFor(s.suggestedName));
      window.exported.push({ name: s.suggestedName, bytes: new Uint8Array(bytes.buffer ? bytes : await bytes.arrayBuffer()) });
      return { name: s.suggestedName };
    };
  }, { url, width, name, holes });
  await j.until((n) => window.openfini.doc?.name === n && window.openfini.studio === "pixel", "the picture", 15000, name);
  await j.settle();
}

export const sum = (j) => j.eval(() => document.querySelector(".of-exp__sum strong")?.textContent);
/** Waits until the preview has settled: the size below is there and the tiles are measured. */
export async function ready(j, timeout = 30000) {
  await j.until(() => { const s = document.querySelector(".of-exp__sum strong")?.textContent; return s && !s.includes("…") && document.querySelector(".of-exp__busy")?.hidden; }, "the preview", timeout);
  await j.settle();
}
export async function openExport(j, format) {
  await j.eval((f) => void window.openfini.run("file.export", f), format);
  await j.until(() => document.querySelector("sl-dialog.of-exportframe[open] .of-exp__foot"), "the export dialog");
  await ready(j);
}
export const nav = (j, id) => j.click(`.of-set__tab[data-nav="${id}"]`);

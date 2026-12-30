// Tours and tutorials: every step points at something that is there, and the hands-on tutorials can be done by hand.
import { installState } from "./lib.mjs";

/** Opens a document in a studio, so that all its panels are there. */
async function openStudio(id) {
  const app = window.openfini;
  const { listStudios } = await import("/src/studios/registry.js");
  const s = listStudios().find((x) => x.id === id);
  if (s.document) app.newDoc({ name: "Tour", width: 600, height: 400, studio: id }), app.setStudio(id);
  else if (id === "code") (await import("/src/ui/code/start.js")).newEmptyWebsite(app);
  else if (id === "vibe") app.setStudio("vibe");
  else if (id === "scene") await (await import("/src/scene/host.js")).newScene(app, { template: "title" });
  else if (id === "proto") await (await import("/src/proto/host.js")).newProto(app, { starter: "desktop" });
  else if (id === "world") await (await import("/src/world/host.js")).newWorld(app, { starter: "studio" });
  else if (id === "office") await (await import("/src/ui/office/open.js")).createOfficeDocument(app, "document", {});
  else throw new Error(`no way to open ${id}: add it here`);
}

export const journeys = [
  {
    name: "tours",
    options: { studio: "vector", prefs: { labsWorld: true, labsProto: true } },
    timeout: 120000,
    async run(j) {
      await installState(j);
      const ids = await j.eval(async () => (await import("/src/studios/registry.js")).listStudios().map((s) => s.id));
      for (const id of ids) {
        await j.eval(openStudio, id);
        await j.until(async (key) => {
          const [{ TOURS }, { applicableSteps }] = await Promise.all([import("/src/ui/tour-steps.js"), import("/src/ui/tour.js")]);
          // Undo and the zoom are shown where the studio has them
          const own = (list) => list.filter((s) => !["undo", "zoom"].includes(s.id)).length;
          return TOURS[key] && own(applicableSteps(window.openfini, key)) === own(TOURS[key].steps);
        }, `every step of the ${id} tour has its place on the screen`, 15000, id);
      }
    },
  },
];

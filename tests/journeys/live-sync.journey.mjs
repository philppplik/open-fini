// Two people in one room, in every studio that can be edited together: work without a connection is not lost, and people
// are told what came together. The short choice of scripts/live-audit.mjs, which compares every case (npm run audit:live).
import { Room } from "./live-lib.mjs";
import { CASES, Work } from "./live-cases.mjs";

const DROPS = "the connection drops, both go on";
const BOTH = "both change the same without connection";
const TEXT = "two write in the same paragraph";
const CHOICE = { vector: [TEXT, DROPS, BOTH], pixel: [DROPS], layout: [DROPS], document: [TEXT, DROPS, BOTH], sheet: [DROPS], slides: [DROPS, BOTH], board: [DROPS], scene: [DROPS], proto: [DROPS], sound: [DROPS] };

const inRoom = (name, fn) => async (j) => {
  const room = await new Room({ cdp: { send: j.page.send, listen: j.page.listen }, base: j.base, shots: j.shots, name }).start();
  try {
    await fn(j, room);
    for (const p of room.people) p.checkErrors();
  } finally {
    await room.close();
  }
};

export const journeys = [
  ...Object.entries(CHOICE).map(([studio, cases]) => ({
    name: `live-${studio}`,
    timeout: 120000,
    run: inRoom(`live-${studio}`, async (j, room) => {
      const w = new Work(room, studio);
      await w.start();
      for (const name of cases) j.equal(JSON.stringify(await CASES[name](w)), "[]", `${studio}: ${name}`);
    }),
  })),
  {
    name: "live-world-says-no",
    run: inRoom("live-world-says-no", async (j, room) => {
      const a = await room.person("Ada", { prefs: { labsWorld: true } });
      await room.host(a);
      await a.eval(async () => {
        const app = window.openfini;
        window.said = [];
        app.on("toast", (m) => window.said.push(m.message));
        await (await import("/src/world/host.js")).newWorld(app);
      });
      await a.until(() => window.said.some((m) => /cannot be edited together yet/.test(m)), "the warning");
      await a.eval(() => window.openfini.run("collab.open"));
      await a.until(() => [...document.querySelectorAll(".of-collab-note")].some((e) => /cannot be edited together yet/.test(e.textContent)), "the note in the room");
      await a.shot("room");
    }),
  },
];

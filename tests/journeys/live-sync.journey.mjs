// Two people in one room, in every studio that can be edited together: work without a connection is not lost, and people
// are told what came together. The short choice of scripts/live-audit.mjs, which compares every case (npm run audit:live).
import { Room } from "./live-lib.mjs";
import { CASES, Work } from "./live-cases.mjs";

const DROPS = "the connection drops, both go on";
const BOTH = "both change the same without connection";
const TEXT = "two write in the same paragraph";
const PIXELS = "strokes on pixels, by who joins late and after the connection drops";
const JUMP = "a counter that jumps wins nothing";
const CHOICE = { code: ["create", "move, change, delete", "one deletes, one changes the same object", "pictures", DROPS, BOTH], vector: [TEXT, DROPS, BOTH, JUMP], pixel: [DROPS, PIXELS], layout: [DROPS], document: [TEXT, DROPS, BOTH], sheet: [DROPS, JUMP], slides: [TEXT, DROPS, BOTH], board: [DROPS], scene: [DROPS], proto: [TEXT, DROPS], sound: [DROPS] };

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
      await a.shot("room");
    }),
  },
];

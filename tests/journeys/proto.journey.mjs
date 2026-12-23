// Proto Studio: layers copied from one design to another.
import { installState } from "./lib.mjs";

const options = { studio: "proto", prefs: { labsProto: true } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const journeys = [
  {
    // Pasting into another design was refused as soon as a layer used a component, a variable or a style.
    name: "proto-paste-between-designs",
    options,
    async run(j) {
      await installState(j);
      await j.eval(async () => {
        const { newProtoFromTemplate } = await import("/src/proto/host.js");
        await newProtoFromTemplate(window.openfini, "mobile");
      });
      await j.eval(wait, 600);
      const name = await j.eval(async () => {
        const app = window.openfini;
        const ws = app.protoUI;
        const m = ws.model();
        const top = (n) => (n.parent == null ? n : top(m.nodes[n.parent]));
        const frame = Object.values(m.nodes).filter((n) => n.type === "instance").map(top).find((n) => n.type === "frame");
        ws.setPage(frame.page);
        ws.select([frame.id]);
        await app.run("proto.copy");
        const { newProto } = await import("/src/proto/host.js");
        newProto(app, { starter: "blank", title: "Target" });
        return frame.name;
      });
      await j.eval(wait, 600);
      await j.eval(() => void window.openfini.protoUI.pasteLocal());
      await j.settle();
      const got = await j.eval(() => {
        const m = window.openfini.protoUI.model();
        const all = Object.values(m.nodes);
        return { frames: all.filter((n) => n.type === "frame" && n.parent == null).map((n) => n.name), broken: all.filter((n) => n.type === "instance" && !m.nodes[n.of]).length, vars: Object.keys(m.vars.items).length };
      });
      j.ok(got.frames.includes(name), `“${name}” was pasted (${got.frames})`);
      j.equal(got.broken, 0, "every instance has its component");
      j.ok(got.vars > 0, "the variables came along");
      await j.eval(() => void window.openfini.run("edit.undo"));
      j.equal(await j.eval(() => Object.values(window.openfini.protoUI.model().nodes).filter((n) => n.type !== "frame").length), 0, "one undo removes all of it");
    },
  },
];

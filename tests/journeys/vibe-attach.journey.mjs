// A real photo from a camera is attached: the model gets a smaller copy in a browser that really decodes it, a broken file is
// named, and a run that stops at the person's own limit goes on with one click.
import { installState } from "./lib.mjs";

export const journeys = [
  {
    name: "vibe-attach-photo",
    async run(j) {
      await installState(j);
      const r = await j.eval(async () => {
        const [{ getVibeHub }, { createMockProvider }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/providers/mock.js")]);
        const hub = getVibeHub(window.openfini);
        let seen = [];
        hub.providerFor = async () => createMockProvider({ script: async function* ({ messages }) {
          seen = messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []));
          yield { type: "text", delta: "I looked at it." };
        } });
        window.openfini.setStudio("vibe");
        // 4000 × 3000 with noise, as large as a photo
        const c = new OffscreenCanvas(4000, 3000);
        const g = c.getContext("2d");
        const noise = new ImageData(500, 500);
        for (let i = 0; i < noise.data.length; i++) noise.data[i] = i % 4 === 3 ? 255 : Math.random() * 255;
        for (let x = 0; x < 4000; x += 500) for (let y = 0; y < 3000; y += 500) g.putImageData(noise, x, y);
        const photo = new File([await c.convertToBlob({ type: "image/jpeg", quality: 0.95 })], "photo.jpg", { type: "image/jpeg" });
        const broken = new File([(await photo.arrayBuffer()).slice(0, 300)], "broken.jpg", { type: "image/jpeg" });
        await hub.active.send("What is this?", [photo, broken]);
        const pics = seen.filter((b) => b.type === "image");
        const bytes = Uint8Array.from(atob(pics[0].data), (ch) => ch.charCodeAt(0));
        const back = await createImageBitmap(new Blob([bytes], { type: pics[0].mime }));
        return { before: photo.size, after: bytes.length, w: back.width, h: back.height, mime: pics[0].mime, pics: pics.length, named: seen.some((b) => b.type === "text" && b.text.includes("broken.jpg") && b.text.includes("could not be shown")) };
      });
      j.ok(r.before > 5_000_000, `a large photo: ${r.before}`);
      j.equal([r.w, r.h, r.mime, r.pics], [2000, 1500, "image/jpeg", 1]);
      j.ok(r.after < r.before / 2, `${r.before} → ${r.after} bytes`);
      j.ok(r.named, "the model knows about the broken one");
      await j.until(() => document.body.textContent.includes("I looked at it."), "an answer");
      j.ok(await j.eval(() => document.body.textContent.includes("broken.jpg")), "the person sees which file is broken");
    },
  },
  ...[false, true].map((seen) => ({
    name: `vibe-own-limit${seen ? "" : "-unseen"}`,
    async run(j) {
      await installState(j);
      await j.eval(async (seen) => {
        const [{ getVibeHub }, { createMockProvider }] = await Promise.all([import("/src/vibe/hub.js"), import("/src/ai/providers/mock.js")]);
        const hub = getVibeHub(window.openfini);
        let n = 0;
        hub.providerFor = async () => createMockProvider({ script: async function* () {
          if (++n > 5) return yield { type: "text", delta: "All five are there." };
          yield { type: "tool_call", name: "add_shape", input: { type: "rect", x: n * 50, y: 0, w: 40, h: 40, name: `Box ${n}` } };
        } });
        // the first run ends before its chat is on screen, the second one while the person looks at it
        window.openfini.setStudio("vibe");
        if (seen) while (!document.querySelector(".of-composer")) await new Promise((r) => setTimeout(r, 50));
        hub.active.setOverrides({ approval: "auto", runSteps: 2 });
        window.shapes = () => n;
        await hub.active.send("Draw five boxes");
      }, seen);
      await j.until(() => [...document.querySelectorAll(".of-vend .of-btn")].some((b) => b.textContent.includes("Continue without this limit")), "a way to go on");
      j.ok((await j.eval(() => window.shapes())) < 5, "the limit of the person holds");
      await j.shot("limit");
      await j.eval(() => void [...document.querySelectorAll(".of-vend .of-btn")].find((b) => b.textContent.includes("Continue without this limit")).click());
      await j.until(() => document.body.textContent.includes("All five are there."), "the job is done after one click");
    },
  })),
];

// A second person in a room, without a browser: joins with an invite code and sends live edits of a Code project. For
// tests that have only one app (scripts/desktop-app-test.mjs); it knows nothing of the document but its id and a path.
//   const g = await joinAsGuest(invite, "Guest")   g.write(docId, path, text)  text at the start of a file
//   g.create(docId, path, text)                    a new file                  g.leave()
import { CollabSession } from "../../app/src/collab/session.js";
import { createRelayTransport } from "../../app/src/collab/transport.js";

export async function joinAsGuest(invite, nick) {
  const s = await CollabSession.join({ invite, profile: { nick }, transportFactory: (o) => createRelayTransport(o) });
  s.app = "test";
  await s.start();
  for (let i = 0; !s.members.length && i < 100; i++) await new Promise((r) => setTimeout(r, 100));
  if (!s.members.length) throw new Error("the guest finds nobody in the room");
  let clock = 5000; // later than everything a small test writes
  const write = (doc, path, text) => {
    const l = clock;
    clock += text.length + 1;
    return s.op({ doc, kind: "text", path, ops: [{ o: "ins", a: null, l, t: text }] });
  };
  return {
    write,
    async create(doc, path, text) {
      await s.op({ doc, kind: "text", ops: [{ o: "add", f: path, p: path, c: clock++ }] });
      await write(doc, path, text);
    },
    leave: () => s.leave(),
  };
}

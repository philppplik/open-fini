// A room for journeys and for scripts/live-audit.mjs: several browsers, each with its own storage, connected through the
// real relay on a port of its own. Every person reaches the relay through a small forwarder, so the connection of one
// person can be cut and come back. Functions given to eval run in the page.
import { connect, createServer } from "node:net";
import { newPage, sleep } from "../../scripts/lib/cdp.mjs";
import { Journey } from "../../scripts/lib/journey.mjs";
import { startRelay } from "../../scripts/relay.mjs";
import { installState } from "./lib.mjs";

/** Forwards connections to `port` until cut(); while it is cut, every connection ends at once. */
async function forwarder(port) {
  const open = new Set();
  let cut = false;
  const server = createServer((a) => {
    if (cut) return a.destroy();
    const b = connect(port, "127.0.0.1");
    for (const [x, y] of [[a, b], [b, a]]) {
      open.add(x);
      x.on("error", () => {});
      x.on("close", () => (open.delete(x), y.destroy()));
      x.pipe(y);
    }
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const drop = () => [...open].forEach((s) => s.destroy());
  return {
    port: server.address().port,
    cut: () => ((cut = true), drop()),
    mend: () => (cut = false),
    close: () => (drop(), server.close()),
  };
}

let shared = 0;

export class Room {
  /** @param {{ cdp: object, base: string, prefs?: object, log?: Function }} o */
  constructor(o) {
    Object.assign(this, o);
    this.people = [];
  }

  async start() {
    const relay = startRelay({ port: 0, log: false });
    this.relay = await relay;
    this.port = this.relay.port;
    return this;
  }

  /** Opens the app for one more person. */
  async person(name, options = {}) {
    const page = await newPage(this.cdp);
    const j = new Journey(page, { base: this.base, shots: this.shots });
    j.name = `${this.name || "live"}-${name}`;
    j.net = await forwarder(this.port);
    j.allow(/WebSocket connection to/); // while a connection is cut on purpose
    this.people.push(j);
    await j.open({ studio: "vector", ...options, prefs: { labsProto: true, labsSound: true, collabNick: name, ...options.prefs } });
    await installState(j);
    await j.eval(installLive);
    return j;
  }

  /** The first person makes the room. */
  async host(j) {
    this.code = await j.eval(async (port) => {
      const { getCollab } = await import("/src/ui/collab/runtime.js");
      const c = getCollab(window.openfini);
      await c.ready;
      const s = await c.createRoom({ relay: `ws://127.0.0.1:${port}/` });
      return s.shareInviteCode;
    }, j.net.port);
  }

  async join(j) {
    await j.eval(async (code) => {
      const { getCollab } = await import("/src/ui/collab/runtime.js");
      const c = getCollab(window.openfini);
      await c.ready;
      await c.joinRoom(code);
    }, this.code.replace(/127\.0\.0\.1:\d+/, `127.0.0.1:${j.net.port}`));
  }

  /** Shares the open document and returns its id. */
  async share(j) {
    this.doc = await j.eval(async (name) => {
      const app = window.openfini;
      app.doc.name = name; // somebody who joins late sees a card for every shared document
      await (await app.collab.live()).share(app.doc, "live");
      return app.doc.id;
    }, (this.docName = `Shared ${++shared}`));
    return this.doc;
  }

  /** Accepts the card of the shared document, as a person does. */
  async open(j) {
    await j.until((name) => {
      const card = [...document.querySelectorAll(".of-live-card")].find((c) => c.innerText.includes(`“${name}”`));
      if (card) card.dataset.current = name;
      return !!card;
    }, "the card of the shared document", 20000, this.docName);
    await j.click("text=Open live", { within: `.of-live-card[data-current="${this.docName}"]` });
    await j.until(() => document.querySelector("sl-dialog[open] sl-button[variant=primary]"), "the question");
    await j.click("text=Open live", { within: "sl-dialog[open]" });
    await j.until((id) => window.openfini.doc?.id === id && window.openfini.collab.liveStatus(window.openfini.doc).live, "the shared document", 40000, this.doc);
    await j.eval(() => window.jt.quiet());
  }

  state(j) {
    return j.eval((id) => window.live.state(id), this.doc);
  }

  /** Waits until all people have the same document and it stays so. Returns "" or the first differences. */
  async settle(people = this.people, timeout = 12000) {
    const end = Date.now() + timeout;
    let states = [];
    let same = 0;
    let last = "";
    while (Date.now() < end) {
      states = [];
      for (const j of people) states.push(await this.state(j));
      if (states.every((s) => s === states[0])) {
        same = states[0] === last || !same ? same + 1 : 1;
        last = states[0];
        if (same >= 3) return "";
      } else same = 0;
      await sleep(150);
    }
    const other = states.findIndex((s) => s !== states[0]);
    if (other < 0) return "never came to rest";
    return `${people[0].name} and ${people[other].name} differ: ${await people[0].eval((a, b) => window.jt.diff(a, b), states[0], states[other])}`;
  }

  async close() {
    for (const j of this.people) {
      await j.page.close().catch(() => {});
      j.net.close();
    }
    this.people = [];
    await this.relay.close();
  }
}

/** window.live: the shared document as text, for comparing. */
function installLive() {
  const hash = (bytes) => {
    let h = 2166136261;
    for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 16777619);
    return `${bytes.length}:${(h >>> 0).toString(16)}`;
  };
  const doc = (id) => (id ? window.openfini.docs.find((d) => d.id === id) : window.openfini.doc);
  window.live = {
    doc,
    state(id) {
      const d = doc(id);
      const json = JSON.parse(window.jt.state(d));
      delete json.studio; // the studio somebody works in is their own
      if (json.office?.type !== "slides" && json.office?.pages?.[0]?.z) json.office.pages.sort((a, b) => (a.z < b.z || (a.z === b.z && a.id < b.id) ? -1 : 1)); // shown in this order
      json.assets &&= Object.values(json.assets).sort((a, b) => (a.id < b.id ? -1 : 1)); // a list to look things up in, its order means nothing
      const bytes = {};
      for (const [k, m] of Object.entries(d.office?.model?.media || {})) bytes[k] = m.bytes ? hash(m.bytes) : "missing";
      for (const [k, a] of Object.entries(d.assets || {})) bytes[k] = a.bytes ? hash(a.bytes) : "missing";
      return JSON.stringify({ ...json, bytes: Object.fromEntries(Object.entries(bytes).sort(([a], [b]) => (a < b ? -1 : 1))) });
    },
  };
}

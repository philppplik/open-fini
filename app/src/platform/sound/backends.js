// Where the engine runs while it plays. All backends have one form:
//
//   { kind, send(message, transfer), close() }      messages as in host.js; what comes back goes to `receive`
//
// The AudioWorklet is the first choice. Without it the sound is computed in a worker, or on the page when that fails too,
// and handed to the browser in short pieces a little ahead of time.
import { createHost } from "./host.js";
import { BLOCK } from "./wasm.js";

const PIECE = 16 * BLOCK;
const AHEAD = 0.18; // seconds that wait at the device; the price of the fallback is this delay

export async function openWorklet(ctx, code, receive, lost) {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === "undefined") throw new Error("This browser has no AudioWorklet.");
  await ctx.audioWorklet.addModule(new URL("./worklet.js", import.meta.url));
  const node = new AudioWorkletNode(ctx, "openfini-sound", { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { code } });
  node.port.onmessage = (e) => receive(e.data);
  node.onprocessorerror = () => lost("The sound engine stopped.");
  node.connect(ctx.destination);
  return {
    kind: "worklet",
    send: (m, list = []) => node.port.postMessage(m, list),
    close() {
      node.onprocessorerror = null;
      node.port.postMessage({ t: "close" });
      node.disconnect();
    },
  };
}

/** A host in a worker: { handle(message), pull(frames) } and its answers through `receive`. */
function openWorker(code, rate, receive, lost) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module", name: "openfini-sound" });
    worker.onerror = (e) => (e.preventDefault?.(), worker.terminate(), fail(new Error(e.message || "The worker did not start.")), lost("The sound engine stopped."));
    worker.onmessage = ({ data }) => {
      if (data.t === "open") done({ handle: (m, list) => worker.postMessage(m, list), pull: (frames) => worker.postMessage({ t: "pull", frames }), close: () => worker.terminate() });
      else receive(data);
    };
    worker.postMessage({ t: "open", code, rate });
  });
}

function openHere(code, rate, receive) {
  const host = createHost(code, receive, rate);
  let frame = 0;
  return {
    handle: (m) => host.handle(m),
    pull(frames) {
      const channels = [new Float32Array(frames), new Float32Array(frames)];
      for (let at = 0; at < frames; at += BLOCK, frame += BLOCK) {
        const x = host.block(frame);
        if (x) channels[0].set(x.subarray(0, BLOCK), at), channels[1].set(x.subarray(BLOCK), at);
      }
      receive({ t: "sound", channels });
    },
    close() {},
  };
}

export async function openStream(ctx, code, receive, lost, { worker = true } = {}) {
  let next = 0; // frame of the audio clock at which the next piece begins
  let made = 0; // frames computed so far
  let waiting = 0; // pieces on their way
  let late = 0;
  let closed = false;
  let states = [];
  let source = null;
  const now = () => Math.ceil(ctx.currentTime * ctx.sampleRate);

  function more() {
    // a pull that answers at once calls this again
    while (!closed && next + waiting * PIECE < now() + AHEAD * ctx.sampleRate) {
      waiting++;
      source.pull(PIECE);
    }
  }
  function take(m) {
    if (m.t === "state") return void states.push(m); // its frame gets a time with the piece it belongs to
    if (m.t !== "sound") return receive(m);
    if (closed) return;
    waiting--;
    if (next < now()) {
      // too late: a gap. The first piece always is
      if (made > 0 && ctx.state === "running" && ++late === 4) receive({ t: "load", load: 1 });
      next = now() + 2 * BLOCK;
    }
    const buffer = ctx.createBuffer(2, PIECE, ctx.sampleRate);
    m.channels.forEach((c, i) => buffer.copyToChannel(c, i));
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    node.onended = more; // not a timer: those sleep on hidden pages
    node.start(next / ctx.sampleRate);
    for (const s of states) receive({ ...s, frame: s.frame - made + next });
    states = [];
    next += PIECE;
    made += PIECE;
    more();
  }
  try {
    if (!worker) throw new Error("not wanted");
    source = await openWorker(code, ctx.sampleRate, take, lost);
  } catch {
    source = openHere(code, ctx.sampleRate, take);
  }
  more();
  return {
    kind: "worker",
    send: (m, list = []) => source.handle(m, list),
    close() {
      closed = true;
      source.close();
    },
  };
}

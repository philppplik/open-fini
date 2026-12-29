// The ears of the voice bar: one recognizer behind one small interface, whichever engine does the work
// (vibe/speech-runtime.js: the system's recognizer, or an `stt` engine from the engine registry, platform/engines.js).
// A local speech pack or a cloud voice plugs in there; nothing here or in the voice bar changes for it.
//
//   const input = createVoiceInput({ settings(), lang(), onHear({ text, final, id }), onState(listening), onProblem(code) })
//   input.start({ once })   one utterance (once) or until stop();  input.stop();  input.listening
//   input.finish()          done speaking: what was said still counts, where the recognizer can do that
//   input.where() → Promise<"device" | "browser" | "setup" | "none" | "off">    where speech becomes text
//   PROBLEMS[code] → the sentence for the person; every code has a next step in ui/voice-bar.js
//   createOnset(…) → { reset(), push(level) → boolean }   pure: a person starts to speak over the app's own voice
//   watchOnset(fn) → stop()                               the same with the microphone (echo cancelled), while the app speaks
import { N_ } from "../i18n/index.js";

export const PROBLEMS = {
  denied: N_("The microphone is blocked. Allow it in the address bar or in the privacy settings of your computer, then try again."),
  nomic: N_("No microphone was found. Connect one and try again, or type what to do."),
  none: N_("This browser cannot turn speech into text. Type what to do, or use Chrome, Edge or Safari for voice."),
  setup: N_("Speech recognition on this device is not set up yet. It needs one download, then it works without the internet."),
  memory: N_("Not enough free memory for speech recognition on this device. Close other programs and try again, or type what to do."),
  engine: N_("Speech recognition on this device did not start. Try again, or type what to do."),
  off: N_("Speech input is switched off in the settings."),
  offline: N_("Speech recognition did not answer. It needs the internet in this browser. Check the connection, or type what to do."),
  refused: N_("The online speech service did not accept the request, although you are online. This is a known fault of some versions of Edge and of the Windows web view, not of your microphone. Type what to do, or try again."),
  offlineMode: N_("Offline mode is on, and this browser needs an online service to understand speech. Type what to do, or switch offline mode off."),
  failed: N_("Listening did not work. Try again, or type what to do."),
  silence: N_("I heard nothing. Press the microphone and speak, or type what to do."),
};
const CODES = { "not-allowed": "denied", "service-not-allowed": "offline", "audio-capture": "nomic", network: "offline", "language-not-supported": "none", NOT_INSTALLED: "setup", NO_ENGINE: "none", LOW_MEMORY: "memory", ENGINE_MEMORY: "memory", ENGINE_START: "engine", ENGINE_ENDED: "engine", SPEECH_FAILED: "failed" };
/** The entry of PROBLEMS for an error of the recognizer. */
export function problemOf(err, online = globalThis.navigator?.onLine !== false) {
  if (err?.code === "network" && online) return "refused";
  return CODES[err?.code] || (/denied/i.test(err?.message) ? "denied" : "failed");
}
const QUIET_MS = 120_000; // an open microphone nobody speaks into goes off

export function createVoiceInput({ settings, lang, complete, onHear, onState, onProblem }) {
  let rec = null;
  let run = 0; // every start gets a number; events of an older one are ignored
  let seq = 0;

  const runtime = () => import("./speech-runtime.js");
  async function where() {
    const { stt } = settings();
    const R = await runtime();
    const who = await R.speechInput(stt);
    if (who === "local") return "device";
    if (who !== "system") return who;
    return (await R.systemSttOnDevice(lang())) ? "device" : "browser";
  }

  function stop() {
    run++;
    const r = rec;
    rec = null;
    r?.stop();
    if (r) onState(false);
  }

  let finishing = false;
  function finish() {
    if (!rec?.finish) return stop();
    finishing = true;
    rec.finish();
  }

  async function start({ once = true } = {}) {
    stop();
    const my = ++run;
    finishing = false;
    const place = await where();
    if (my !== run) return;
    if (["off", "none", "setup"].includes(place)) return void onProblem(place);
    const R = await runtime();
    const local = (await R.speechInput(settings().stt)) === "local";
    if (my !== run) return;
    let heardAt = Date.now();
    let heard = false;
    let quickEnds = 0;
    const open = async () => {
      const began = Date.now();
      const base = (seq += 1000); // utterances of one recognizer are numbered from here
      let ended = false;
      const r = await (local ? R.listenLocal : R.listen)({
        lang: lang(), continuous: !once, complete, onDevice: place === "device",
        onResult: ({ text, final, index }) => {
          if (my !== run || !text.trim()) return;
          heard = true;
          heardAt = Date.now();
          onHear({ text, final, id: base + index });
        },
        onError: (err) => {
          if (my !== run) return;
          if (err.code === "no-speech" || err.code === "aborted") return; // the end follows
          stop();
          onProblem(problemOf(err));
        },
        onEnd: () => {
          ended = true;
          if (my !== run) return;
          if (once || finishing) {
            stop();
            if (!heard && !finishing) onProblem("silence");
            return;
          }
          // recognizers end by themselves after a pause: go on, but not for ever and not in a tight loop
          quickEnds = Date.now() - began < 800 ? quickEnds + 1 : 0;
          if (Date.now() - heardAt > QUIET_MS) return stop(), onProblem("silence");
          if (quickEnds > 4) return stop(), onProblem("failed");
          setTimeout(() => my === run && open().catch(fail), quickEnds ? 500 : 60);
        },
      });
      if (my !== run) return void r.stop();
      if (!ended) rec = r;
    };
    const fail = (err) => {
      if (my !== run) return;
      stop();
      onProblem(problemOf(err));
    };
    onState(true);
    rec = { stop() {} };
    await open().catch(fail);
  }

  return { start, stop, finish, where, get listening() { return !!rec; } };
}

/**
 * Somebody speaks while the app is speaking: clearly louder than what the microphone picks up of the app itself.
 * The first `learn` readings measure the app's own voice; then `hits` loud readings in a row count as a person.
 */
export function createOnset({ learn = 10, hits = 3, floor = 0.02, over = 1.6 } = {}) {
  let n = 0;
  let own = 0;
  let loud = 0;
  return {
    reset() {
      n = own = loud = 0;
    },
    push(level) {
      if (++n <= learn) return (own = Math.max(own, level)), false;
      loud = level > Math.max(floor, own * over) ? loud + 1 : 0;
      return loud >= hits;
    },
  };
}

/** Calls `fn` once when a person begins to speak; the sound is only measured, never kept or sent. */
export function watchOnset(fn, { every = 40 } = {}) {
  let stream = null;
  let ctx = null;
  let timer = 0;
  let off = false;
  const stop = () => {
    off = true;
    clearInterval(timer);
    for (const track of stream?.getTracks() || []) track.stop();
    ctx?.close().catch(() => {});
    ctx = null;
  };
  (async () => {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (off) return stop();
    ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    const onset = createOnset();
    timer = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let s = 0;
      for (const v of buf) s += v * v;
      if (onset.push(Math.sqrt(s / buf.length))) {
        stop();
        fn();
      }
    }, every);
  })().catch(stop); // without it, the first recognized words end the speech
  return stop;
}

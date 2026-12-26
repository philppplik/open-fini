// A backend without sound, for places without an audio device (Node.js, tests): only its clock runs.
export function createSilentClock(now = () => performance.now()) {
  let plan = null;
  let since = null; // clock value at the last start, null while stopped
  let from = 0;
  let loop = null;
  return {
    load(next) {
      (plan = next), (since = null), (from = 0);
    },
    patch(next) {
      // the song goes on from where it is, also when the rate changed
      const at = this.position();
      from = next.rate === plan.rate ? at : Math.round((at * next.rate) / plan.rate);
      plan = next;
      if (since !== null) since = now();
    },
    start(at, range) {
      (loop = range), (from = at), (since = now());
    },
    stop() {
      from = this.position();
      since = null;
      return from;
    },
    seek(at) {
      from = at;
      if (since !== null) since = now();
    },
    get playing() {
      return since !== null;
    },
    position() {
      if (since === null || !plan) return from;
      const at = from + Math.round(((now() - since) * plan.rate) / 1000);
      return loop && at >= loop[1] && from < loop[1] ? loop[0] + ((at - loop[0]) % (loop[1] - loop[0])) : at;
    },
  };
}

// Playing as a small state machine between the studio and the sound runtime (platform/sound/index.js). No DOM, so every
// transition is tested (tests/sound/player.test.js).
//
//   createPlayer({ runtime, plan, media, range }) → player
//       plan() → the plan to play now      media(id) → the file of a source      range() → [from, to] in frames | null: the loop
//
//   state      idle      nothing was played yet, or the start was given up before the first sound
//              loading   Play was pressed; engine, device or recordings are on their way. Stop gives up
//              playing   → paused by stop(), → ended at the end of a song that is not repeated, → failed
//              paused    the playhead rests where it was stopped
//              ended     Play begins at the start again
//              failed    `problem` says why: "load" | "no-output" | "blocked" | "lost". Play and restart() begin with a new
//                        engine and a new device. "blocked" (the browser waits for a click) also ends by itself
//   active     loading or playing: what a Play button shows and what a second press ends
//   playing    the state "playing"
//   position() · start(at?) · stop() · toggle() · seek(frames) · restart()
//   refresh(needed?)     gives the runtime the newest plan and loop; one at a time, the newest wins
//   loop()               the loop changed: heard without a gap
//   fail(error)          for sounds that are played by hand
//   on(fn) → off()       after every change of the state, and "empty": there is nothing to play
//
// Nothing here rejects or throws because of sound: what goes wrong is the state "failed". Only refresh() reports to its caller.
export function createPlayer({ runtime, plan, media, range }) {
  const listeners = new Set();
  let state = "idle";
  let problem = null;
  let turn = 0; // the newest wish; whoever finds another number gives up
  let loaded = null; // the plan the runtime has
  let looped = null; // the loop it has
  let ready = false; // it finished loading a first plan
  let sending = null;
  let mending = null;

  function become(next, why = null) {
    if (state === next && problem === why) return;
    [state, problem] = [next, why];
    for (const fn of [...listeners]) fn(state);
  }
  const say = (what) => [...listeners].forEach((fn) => fn(what));
  const same = (a, b) => a === b || (!!a && !!b && a[0] === b[0] && a[1] === b[1]);

  async function refresh(needed = false) {
    if (!needed && !loaded) return;
    while (sending) await sending.catch(() => {});
    if (!needed && !loaded) return;
    const [next, loop, before] = [plan(), range(), loaded];
    if (next === before) return;
    loaded = next;
    looped = loop;
    sending = (before ? runtime.patch(next, { loop }) : runtime.load(next, media)).finally(() => (sending = null));
    try {
      await sending;
      ready = true;
    } catch (err) {
      if (loaded === next) loaded = before; // the next try sends it again
      throw err;
    }
  }

  async function start(at = null) {
    const mine = ++turn;
    const again = state === "failed";
    become("loading");
    try {
      if (again) await fresh();
      await refresh(true);
      if (mine !== turn) return;
      const loop = range();
      if (!loaded.length && !loop) return become("idle"), say("empty");
      let from = at ?? runtime.position();
      // behind the loop the song would end in silence; at the end it begins again
      if (loop && from >= loop[1]) from = loop[0];
      else if (!loop && from >= loaded.length) from = 0;
      looped = loop;
      const on = await runtime.start(from, { loop });
      if (mine !== turn) return;
      if (on === false) become("paused");
      else if (state === "loading") become("playing"); // it may be blocked, or over already
    } catch (err) {
      if (mine === turn) fail(err);
    }
  }

  function fail(err) {
    turn++;
    runtime.stop();
    become("failed", err?.code === "no-output" ? "no-output" : ready ? "lost" : "load");
  }

  function stop() {
    turn++;
    const before = state;
    runtime.stop();
    if (before === "playing" || (before === "failed" && problem === "blocked")) become("paused");
    else if (before === "loading") become(ready ? "paused" : "idle");
  }

  /** Everything new: the engine, the device and what they hold. */
  async function fresh() {
    mending ||= (async () => {
      const at = runtime.position();
      ready = false;
      loaded = null;
      await sending?.catch(() => {});
      await runtime.release();
      loaded = null;
      await refresh(true);
      await runtime.seek(Math.min(at, loaded.length));
    })().finally(() => (mending = null));
    await mending;
  }

  const offState = runtime.onState((what, code) => {
    if (what === "ended" && state === "playing") become("ended");
    else if (what === "ended" && state === "loading") become("ended");
    else if (what === "blocked" && (state === "playing" || state === "loading")) become("failed", "blocked");
    else if (what === "running" && state === "failed" && problem === "blocked") become("playing");
    else if (what === "failed") fail({ code });
  });

  return {
    get state() {
      return state;
    },
    get problem() {
      return problem;
    },
    get playing() {
      return state === "playing";
    },
    get active() {
      return state === "loading" || state === "playing";
    },
    get ready() {
      return ready;
    },
    get length() {
      return loaded?.length ?? 0;
    },
    position: () => runtime.position(),
    start,
    stop,
    toggle: () => (state === "loading" || state === "playing" ? stop() : start()),
    async seek(frames) {
      const mine = turn;
      try {
        await refresh(true);
        await runtime.seek(frames);
        if (mine === turn && state === "ended") become("paused");
        else say(state);
      } catch (err) {
        if (mine === turn) fail(err);
      }
    },
    restart: () => {
      state = "failed"; // also a song that says it plays gets a new engine
      return start(runtime.position());
    },
    refresh,
    fail,
    async loop() {
      if (!loaded) return;
      const mine = turn;
      try {
        const old = plan() !== loaded; // the loop belongs to the changed song
        if (old) await refresh(true);
        const loop = range();
        if (mine !== turn || (!old && same(loop, looped))) return;
        looped = loop;
        await runtime.loop(loop);
      } catch (err) {
        if (state === "playing") fail(err);
      }
    },
    /** The runtime without a device has no end of its own: called once per picture. */
    tick() {
      if (state !== "playing" || runtime.kind !== "silent" || runtime.position() < loaded.length) return;
      const loop = range();
      if (!loop) return runtime.stop(), become("ended");
      if (runtime.position() >= loop[1]) runtime.start(loop[0], { loop });
    },
    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose() {
      turn++;
      listeners.clear();
      offState();
      runtime.dispose();
    },
  };
}

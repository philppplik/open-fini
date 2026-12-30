// Counters of live edits. The later of two writes wins, so a counter far ahead of everybody else's would win for good and
// could use up the numbers. Honest members never jump: every edit they see moves their counter. Somebody who was away for
// long, or joins an old room, takes over the counter with the state of the others and not from an edit.
export const CLOCK_JUMP = 100_000;
export const CLOCK_MAX = 2 ** 48;
const PER_SECOND = 1000; // far more than a room writes for long

/** May these counters, in the order they were sent, follow `now`? One that may not refuses the whole message. */
export function inReach(counters, now) {
  for (const c of counters) {
    if (c > now + CLOCK_JUMP) return false;
    if (c > now) now = c;
  }
  return true;
}
/** How far a room can have come after `ms` without a connection. */
export const reachAfter = (now, ms = 0) => now + CLOCK_JUMP + Math.ceil(Math.max(0, ms) / 1000) * PER_SECOND;
/** May the counter of a state follow `now` after `ms` without a connection? */
export const stateInReach = (counter, now, ms = 0) => !(counter > reachAfter(now, ms));

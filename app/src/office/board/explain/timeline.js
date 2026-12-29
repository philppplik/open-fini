// Steps of an explanation in time. Pure; the player (player.js) shows them.
import { inkStrokes } from "../model.js";

/** Index of the step that runs at `time`. */
export function stepAt(film, time) {
  let i = 0;
  while (i + 1 < film.steps.length && film.steps[i + 1].start <= time + 1e-6) i++;
  return i;
}

/** Where one step forward or back leads: to the moment when a step is complete, to the start, or to the end. */
export function stepTarget(film, time, d) {
  const stops = [0, ...film.steps.slice(0, -1).map((s) => s.end - 0.01), film.duration]; // just before the next step begins
  return d > 0 ? (stops.find((v) => v > time + 0.02) ?? film.duration) : (stops.findLast((v) => v < time - 0.02) ?? 0);
}

const ends = new WeakMap();
/** When the last stroke of an element is finished (seconds after the start of the explanation). */
export function lastStroke(el) {
  let v = ends.get(el);
  if (v === undefined) {
    v = el.at + Math.max(0, ...inkStrokes(el).map((s) => s.points[s.points.length - 1]?.[3] || 0));
    ends.set(el, v);
  }
  return v;
}

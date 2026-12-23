// Movement: the logic of world_animate. Pure. Ready-made motions write ordinary keys, so a person finds them in the
// timeline and can change them there. The timeline repeats, so every motion that can ends where it starts.
import { bad, label, listed, nodeOf, nodesOf, Plan, plural, pointOf, round, shapesOf, worldOf } from "./scene.js";
import { aim, standOn } from "./build.js";
import { hexToLinear } from "../../../engine/world/tonemap.js";
import { subtree, worldMatrix } from "../../../engine/world/tree.js";
import { eulerXf } from "../../../engine/world/anim-presets.js";
import { MOTIONS } from "./words.js";

const AX = { x: 0, y: 1, z: 2 };
/** Friendly names of values in keys. */
const VALUE = { position: "xf.p", rotation: "xf.r", scale: "xf.s", visible: "visible", power: "light.power", color: "light.color", fov: "cam.fov", focus: "cam.dof.focus", along: "track.along" };

export async function planAnimate(ctx, a) {
  const plan = new Plan(worldOf(ctx));
  const tl = () => plan.model.timeline;
  if (["duration", "fps", "loop"].some((k) => a[k] !== undefined)) {
    const start = tl().start || 0;
    plan.do({ op: "timeline.update", set: { ...(a.duration !== undefined && { end: start + a.duration }), ...(a.fps !== undefined && { fps: a.fps }), ...(a.loop !== undefined && { loop: a.loop }) } }, "duration");
  }
  if (!a.motion) {
    if (!plan.ops.length) bad("motion", `is one of ${MOTIONS.join(", ")}; or set duration, fps or loop.`);
    return { plan, result: { summary: `The timeline runs ${round(tl().end - tl().start)} s at ${tl().fps} fps.`, timeline: tl() } };
  }
  const [t0, t1] = [a.start ?? tl().start ?? 0, a.end ?? tl().end];
  if (!(t1 > t0)) bad("end", "must be later than start.");
  if (t1 > tl().end + 1e-6) {
    plan.do({ op: "timeline.update", set: { end: t1 } }, "end");
    plan.note(`The timeline is now ${round(t1)} s long.`);
  }
  const S = await shapesOf(plan.model, plan.scene);
  const camera = () => {
    const id = a.objects ? nodeOf(plan, a.objects, "objects") : plan.model.scenes[plan.scene].camera;
    if (plan.node(id)?.type !== "camera") bad("objects", id ? `${label(plan.node(id))} is not a camera.` : "the scene has no camera; make one with world_camera.");
    return id;
  };
  const need = () => nodesOf(plan, a.objects ?? bad("objects", `${a.motion} needs the objects that move.`), "objects");
  const xf = (id) => ({ p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ...plan.node(id).xf });
  const euler = (id) => plan.node(id).xf?.q && plan.update(id, { xf: eulerXf(plan.node(id).xf) });
  const wipe = (id, ...paths) => {
    const has = Object.keys(plan.node(id).anim || {}).filter((k) => paths.some((p) => k === p || k.startsWith(`${p}.`)));
    for (const path of has) plan.do({ op: "anim.set", id, path, track: null });
  };
  const track = (id, path, kf) => plan.do({ op: "anim.set", id, path, track: { kf: kf.map(([t, v, e]) => ({ t: round(t, 4), v: typeof v === "number" ? round(v, 5) : v, ...(e && { e }) })) } }, "motion");
  /** A wave that starts and ends at `mid`: `times` swings. */
  const wave = (id, path, mid, amount, times, phase = 0) => {
    // eight keys for a swing follow a sine closely; the first and last value and slope are the same
    const n = Math.max(1, Math.round(times)) * 8;
    track(id, path, Array.from({ length: n + 1 }, (_, k) => [t0 + ((t1 - t0) * k) / n, mid + amount * (Math.sin(((k + phase * 8) * Math.PI) / 4) - Math.sin(phase * 2 * Math.PI)), "linear"]));
    // smooth handles instead of straight lines
    const kf = plan.node(id).anim[path].kf;
    const w = (Math.PI * 2 * (n / 8)) / (t1 - t0);
    plan.do({ op: "anim.set", id, path, track: { kf: kf.map((q, k) => { const s = amount * w * Math.cos(((k + phase * 8) * Math.PI) / 4); return { t: q.t, v: q.v, i: [round(s, 5), 1 / 3], o: [round(s, 5), 1 / 3] }; }) } });
  };
  const heightOf = (id) => {
    const b = S.bounds([id], plan.model);
    return b ? b[1][1] - b[0][1] : 1;
  };
  let ids = [];
  let said = "";
  switch (a.motion) {
    case "keys": {
      ids = need();
      if (!a.keys?.length) bad("keys", "needs a list such as [{\"t\":0,\"position\":[0,0,0]},{\"t\":2,\"position\":[0,3,0]}].");
      for (const id of ids)
        for (const [i, k] of a.keys.entries()) {
          const set = { ...k.set };
          for (const [name, path] of Object.entries(VALUE)) if (k[name] !== undefined) set[path] = name === "scale" && typeof k[name] === "number" ? [k[name], k[name], k[name]] : k[name];
          if (!Object.keys(set).length) bad(`keys[${i}]`, `needs a value: ${Object.keys(VALUE).join(", ")}, or set with a path.`);
          plan.anim({ op: "anim.key", id, t: k.t, set, ...((k.ease ?? a.ease) !== undefined && { ease: k.ease ?? a.ease }) }, `keys[${i}]`);
          if (k.t > tl().end) plan.do({ op: "timeline.update", set: { end: k.t } });
        }
      said = `Set ${plural(a.keys.length, "key")}`;
      break;
    }
    case "turntable":
    case "spin": {
      ids = need();
      const i = a.motion === "spin" ? AX[a.axis ?? "y"] : 1;
      for (const id of ids) {
        euler(id);
        wipe(id, `xf.r.${i}`);
        const r = xf(id).r;
        track(id, `xf.r.${i}`, [[t0, r[i], "linear"], [t1, r[i] + 360 * (a.times ?? 1)]]);
      }
      said = `${plural(Math.abs(a.times ?? 1), "turn")}`;
      break;
    }
    case "orbit": {
      const id = camera();
      ids = [id];
      wipe(id, "xf.p", "track");
      const t = a.target === undefined ? null : Array.isArray(a.target) ? { center: a.target } : { target: nodeOf(plan, a.target, "target") };
      const { subject } = await import("./look.js");
      const b = subject(plan, S)?.bounds;
      plan.anim({ op: "anim.orbit", camera: id, ...(t || (b && { center: b[0].map((v, k) => round((v + b[1][k]) / 2)) })) }, "target");
      said = "The camera travels once around";
      break;
    }
    case "dolly": {
      const id = camera();
      ids = [id];
      const p = a.target === undefined ? undefined : pointOf(plan, S, a.target, "target");
      if (p) aim(plan, id, p, "target");
      plan.anim({ op: "anim.dolly", camera: id, ...(p && { center: p }), amount: a.amount ?? 0.35 }, "amount");
      said = (a.amount ?? 0.35) < 0 ? "The camera moves away" : "The camera moves in";
      break;
    }
    case "path": {
      ids = need();
      if (a.path) {
        // through the points, smoothly, as keys: no helper object needed
        const L = [0];
        for (let i = 1; i < a.path.length; i++) L.push(L[i - 1] + Math.hypot(...a.path[i].map((v, k) => v - a.path[i - 1][k])));
        for (const id of ids) {
          wipe(id, "xf.p");
          for (const [i, p] of a.path.entries()) plan.anim({ op: "anim.key", id, t: round(t0 + (t1 - t0) * (L.at(-1) ? L[i] / L.at(-1) : i / (a.path.length - 1)), 4), set: { "xf.p": p }, ...(a.ease !== undefined && { ease: a.ease }) }, `path[${i}]`);
        }
      } else plan.anim({ op: "anim.followPath", ids, center: pointOf(plan, S, a.target ?? [0, 0, 0], "target") }, "objects");
      said = a.path ? `Along ${plural(a.path.length, "point")}` : "Around in a circle";
      break;
    }
    case "look-at": {
      ids = need();
      plan.anim({ op: "anim.lookAt", ids, target: a.target === undefined || a.target === null ? null : nodeOf(plan, a.target, "target") }, "target");
      said = a.target == null ? "No longer looks at anything" : `Always looks at “${a.target}”`;
      break;
    }
    case "bounce": {
      ids = need();
      for (const [n, id] of ids.entries()) {
        wipe(id, "xf.p.1");
        const y = xf(id).p[1];
        const h = a.amount ?? heightOf(id) * 1.2;
        const hops = Math.max(1, Math.round(a.times ?? 2));
        const kf = [];
        const D = (t1 - t0) / hops;
        const slope = (4 * h) / D; // a throw: fast at the ground, still at the top
        for (let k = 0; k < hops; k++) kf.push({ t: round(t0 + k * D, 4), v: y, i: [round(-slope, 4), 1 / 3], o: [round(slope, 4), 1 / 3] }, { t: round(t0 + (k + 0.5) * D, 4), v: round(y + h, 5), i: [0, 1 / 3], o: [0, 1 / 3] });
        kf.push({ t: round(t1, 4), v: y, i: [round(-slope, 4), 1 / 3], o: [0, 1 / 3] });
        plan.do({ op: "anim.set", id, path: "xf.p.1", track: { kf } }, `objects[${n}]`);
      }
      said = `${plural(Math.max(1, Math.round(a.times ?? 2)), "bounce")}`;
      break;
    }
    case "float":
      ids = need();
      ids.forEach((id, k) => (wipe(id, "xf.p.1"), wave(id, "xf.p.1", xf(id).p[1], a.amount ?? heightOf(id) * 0.08, a.times ?? 1, (k * 0.37) % 1)));
      said = "Floats up and down";
      break;
    case "sway": {
      ids = need();
      const i = AX[a.axis ?? "z"];
      ids.forEach((id, k) => (euler(id), wipe(id, `xf.r.${i}`), wave(id, `xf.r.${i}`, xf(id).r[i], a.amount ?? 4, a.times ?? 1, (k * 0.37) % 1)));
      said = "Sways";
      break;
    }
    case "pulse":
      ids = need();
      for (const id of ids) {
        if (plan.node(id).type === "light") wipe(id, "light.power"), wave(id, "light.power", plan.node(id).light.power, plan.node(id).light.power * Math.min(1, a.amount ?? 0.4), a.times ?? 2);
        else [0, 1, 2].forEach((c) => (wipe(id, `xf.s.${c}`), wave(id, `xf.s.${c}`, xf(id).s[c], xf(id).s[c] * (a.amount ?? 0.08), a.times ?? 2)));
      }
      said = "Pulses";
      break;
    case "reveal": {
      ids = need();
      // one after the other, growing from their origin; at the end everything stands as before
      const each = Math.min(0.6, (t1 - t0) / Math.max(1.5, ids.length * 0.5 + 0.5));
      const gap = ids.length > 1 ? (t1 - t0 - each) / (ids.length - 1) : 0;
      ids.forEach((id, k) => {
        const s = xf(id).s;
        const at = t0 + Math.min(gap, each * 0.6) * k;
        [0, 1, 2].forEach((c) => (wipe(id, `xf.s.${c}`), track(id, `xf.s.${c}`, [[at, s[c] * 0.001, a.ease || "back"], [at + each, s[c]]])));
      });
      said = "Appears step by step";
      break;
    }
    case "cut": {
      const id = camera();
      ids = [id];
      plan.anim({ op: "anim.cut", t: t0, camera: id }, "start");
      said = `From ${round(t0)} s the scene is seen through ${label(plan.node(id))}`;
      break;
    }
    case "marker":
      plan.anim({ op: "anim.marker", t: t0, name: a.name || bad("name", "a marker needs a name.") }, "name");
      return { plan, result: { summary: `Marker “${a.name}” at ${round(t0)} s.`, timeline: tl() } };
    case "clear":
      ids = a.objects ? nodesOf(plan, a.objects) : listed(plan.model, plan.scene).filter((n) => n.anim || n.track).map((n) => n.id);
      for (const id of ids.flatMap((x) => (a.objects ? [x] : subtree(plan.model, [x])))) {
        const n = plan.node(id);
        for (const path of Object.keys(n.anim || {})) plan.do({ op: "anim.set", id, path, track: null });
        if (n.track) {
          const m = worldMatrix(plan.model, id);
          plan.update(id, { track: null });
          plan.place(id, m);
        }
      }
      said = "Removed the movement";
      break;
  }
  const loops = tl().loop !== false && !["keys", "path", "dolly", "reveal"].includes(a.motion);
  return { plan, select: ids, result: { summary: `${said}: ${ids.slice(0, 4).map((id) => label(plan.node(id))).join(", ")}${ids.length > 4 ? ` and ${ids.length - 4} more` : ""}, ${round(t0)} to ${round(t1)} s.`, ids, timeline: { start: tl().start, end: tl().end, fps: tl().fps, loop: tl().loop !== false }, ...(loops && { seamless: true }) } };
}
export { standOn, hexToLinear };

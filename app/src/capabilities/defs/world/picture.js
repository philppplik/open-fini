// A look at the scene for a model (world_screenshot): through the GPU view of the open window, otherwise with the
// software preview. Pure except for the call into the workspace.
import { bad, listed, nodeOf, nodesOf, round, shapesOf, worldOf } from "./scene.js";
import { aspectOf, anglesOf, fitView, subject } from "./look.js";
import { evaluateAt } from "../../../engine/world/evaluate.js";
import { nodeDefaults } from "../../../engine/world/schema.js";
import { quatFromMatrix, quatToEuler } from "../../../engine/world/math.js";
import { renderPreview } from "../../../engine/world/preview.js";
import { encodePng } from "../../../engine/export/png.js";

const EYE = "ofiniPicture";
/** The transform of a camera that stands where fitView says. */
const look = ({ eye, right, up, back }) => ({ p: eye, r: quatToEuler(quatFromMatrix([...right, 0, ...up, 0, ...back, 0, 0, 0, 0, 1]), "YXZ"), s: [1, 1, 1], ro: "YXZ" });

function base64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Several pictures beside each other, two in a row. */
export function sheet(list) {
  const { width: w, height: h } = list[0];
  const W = w * 2;
  const H = h * Math.ceil(list.length / 2);
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  list.forEach((img, k) => {
    const [ox, oy] = [(k % 2) * w, Math.floor(k / 2) * h];
    for (let y = 0; y < h; y++) data.set(img.data.subarray(y * w * 4, (y + 1) * w * 4), ((oy + y) * W + ox) * 4);
  });
  return { width: W, height: H, data };
}

export async function picture(ctx, a) {
  const w = worldOf(ctx);
  const time = a.time ?? w.time;
  const base = evaluateAt(w.model, time);
  const S = await shapesOf(base, w.scene);
  const ids = a.objects ? nodesOf(w, a.objects) : null;
  const focus = ids ? S.bounds(ids) || bad("objects", "has no shape to look at.") : null;
  const aspect = aspectOf(base, w.scene);
  const width = Math.min(1600, a.width);
  const height = Math.max(16, Math.min(1600, Math.round(width / aspect)));
  let view = a.view ?? (focus || !base.nodes[base.scenes[w.scene].camera] ? "hero" : "camera");
  if (!listed(base, w.scene).length) bad("view", "the scene is empty; there is nothing to look at.");
  const own = a.camera ? nodeOf(w, a.camera, "camera") : base.scenes[w.scene].camera;
  if (view === "camera" && !base.nodes[own]) bad("view", "the scene has no camera. Use another view, or add one with world_camera.");
  if (a.camera) {
    if (base.nodes[own].type !== "camera") bad("camera", `“${a.camera}” is not a camera.`);
    view = "camera";
  }
  const views = view === "sheet" ? ["hero", "front", "right", "top"] : [view];
  const size = view === "sheet" ? [Math.round(width / 2), Math.round(height / 2)] : [width, height];
  const images = [];
  let engine = "gpu";
  const notes = new Set();
  for (const v of views) {
    let model = base;
    let camera = own;
    if (v !== "camera") {
      const seen = subject({ model: base, scene: w.scene }, S, ids);
      const b = seen?.bounds || [[-1, -1, -1], [1, 1, 1]];
      const [yaw, pitch] = anglesOf(v);
      const flat = v === "isometric" || ["front", "back", "left", "right", "top"].includes(v);
      const p = fitView(b, { yaw, pitch: flat && v !== "isometric" ? Math.round(pitch / 90) * 90 || 0 : pitch, fov: 35, aspect: size[0] / size[1], ortho: flat, points: seen?.points });
      camera = EYE;
      const cam = nodeDefaults("camera");
      model = { ...base, nodes: { ...base.nodes, [EYE]: { ...cam, id: EYE, type: "camera", scene: w.scene, parent: null, ord: "a0", xf: look(p), cam: { ...cam.cam, kind: flat ? "ortho" : "persp", fov: 35, size: round(p.size * 2, 5), near: Math.max(0.001, p.dist / 1000), far: p.dist * 100 + 1000 } } } };
    }
    const shot = await w.ws?.picture?.({ model, scene: w.scene, camera, width: size[0], height: size[1] }).catch((e) => void notes.add(e.message));
    if (shot) images.push(shot);
    else {
      engine = "software preview";
      const r = await renderPreview(model, { width: size[0], height: size[1], scene: w.scene, camera, background: backdrop(base, w.scene) });
      r.warnings.forEach((x) => notes.add(x));
      images.push(r.images[0]);
    }
  }
  const img = images.length > 1 ? sheet(images) : images[0];
  const mid = focus && [0, 1, 2].map((i) => round((focus[0][i] + focus[1][i]) / 2));
  return {
    summary: view === "sheet" ? "Four views: hero and front above, right and top below." : `The scene ${view === "camera" ? "through its camera" : `from the view “${view}”`} at ${round(time)} s.`,
    view,
    width: img.width,
    height: img.height,
    engine,
    ...(engine !== "gpu" && { note: "Approximate: plain light, average colors, no shadows or reflections. Judge shapes and places, not light." }),
    ...(mid && { center: mid }),
    ...(notes.size && { problems: [...notes].slice(0, 6) }),
    images: [{ mime: "image/png", data: base64(encodePng(img, { color: "rgb" })) }],
  };
}

/** A background of the software preview that resembles the surroundings. */
function backdrop(model, scene) {
  const e = model.envs[model.scenes[scene].env];
  if (e?.bg === "color" || e?.type === "color") return e.color || "#202024";
  if (e?.type === "sky") return "#a9c4e4";
  if (e?.type === "gradient" && e.stops?.length) return [...e.stops].sort((p, q) => Math.abs(p.at - 0.55) - Math.abs(q.at - 0.55))[0].color;
  return "#8a8c92";
}


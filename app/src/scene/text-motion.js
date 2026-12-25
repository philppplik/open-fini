// Text animations on a clip (docs/scene-studio.md ▸ Text animation). Pure; used by the inspector, the effects browser
// and the assistant.   withTextMotion(m, clipId, edge, preset | null, over?) → model
//   motionOf(clip, edge) → { id: preset id | "custom" | null, ani }
import * as M from "./model.js";
import { TEXT_PRESETS, textPreset } from "./type.js";

const edgeOf = (a) => a.edge || "in";

export function withTextMotion(m, id, edge, preset, over = {}) {
  const c = m.clips[id];
  if (c?.type !== "text") throw new Error(`Clip “${id}” is not a text.`);
  if (preset && !TEXT_PRESETS[preset]) throw new Error(`Unknown text animation “${preset}”. There are: ${Object.keys(TEXT_PRESETS).join(", ")}.`);
  if (preset && !!TEXT_PRESETS[preset].loop !== (edge === "loop")) throw new Error(`“${preset}” ${edge === "loop" ? "does not run continuously: use it with edge in or out" : "runs continuously: use it with edge loop"}.`);
  const rest = (c.text.ani || []).filter((a) => edgeOf(a) !== edge);
  const ani = [...rest, ...(preset ? textPreset(preset, edge, over) : [])];
  // the older whole-text animation of the same edge would run on top
  const anim = edge === "loop" ? {} : { [edge]: "none" };
  return M.updateClip(m, id, { text: { ani: ani.length ? ani : undefined, anim } });
}

const KEYS = ["x", "y", "s", "rot", "o", "blur", "clip"];
export function motionOf(c, edge) {
  const ani = (c.text?.ani || []).find((a) => edgeOf(a) === edge);
  if (!ani) return { id: null, ani: null };
  const same = (p, keys) => keys.every((q) => (textPreset(p, edge)[0][q] ?? null) === (ani[q] ?? null));
  const list = Object.keys(TEXT_PRESETS).filter((p) => !!TEXT_PRESETS[p].loop === (edge === "loop"));
  // changed pieces or order still belong to the preset; an exact match wins
  const id = list.find((p) => same(p, [...KEYS, "by", "order"])) || list.find((p) => same(p, KEYS));
  return { id: id || "custom", ani };
}

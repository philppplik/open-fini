// The Scene panel of the World Studio (docs/concepts/world-studio.md §6.3): the scenes of the document, the active
// camera, the environment (HDRI with import, procedural sky, gradient or color; intensity, rotation, background) and
// the render settings (quality tier, tone mapping, exposure). Every field is one operation (one undo step).
//
//   createScenePanel(ws) → { el, render(force?) }
import { h, kids } from "../../core/util.js";
import { t, N_ } from "../../i18n/index.js";
import { ENV_TYPES, ENV_BG, RENDER_TIERS, TONE_MAPPINGS } from "../../engine/world/schema.js";
import { sceneList, walk } from "../../engine/world/tree.js";
import { section, numField, vecField, selectField, colorField, textField, button, note, empty, keepFocus, keyed, checkField } from "./form.js";

const ENV_NAMES = { hdri: N_("HDRI image"), sky: N_("Procedural sky"), gradient: N_("Gradient"), color: N_("Plain color") };
const BG_NAMES = { env: N_("Environment"), blur: N_("Blurred environment"), color: N_("Color"), transparent: N_("Transparent") };
const TIER_NAMES = { draft: N_("Draft"), balanced: N_("Balanced"), quality: N_("Quality") };
const TONE_NAMES = { none: N_("None"), linear: N_("Linear"), reinhard: N_("Reinhard"), aces: N_("ACES"), agx: N_("AgX"), neutral: N_("Neutral") };

export function createScenePanel(ws) {
  const el = h("div.of-world-props.of-world-scene");
  const refresh = keepFocus(el);
  let shown = null;

  function render(force = false) {
    const m = ws.model();
    if (!m) return;
    const s = m.scenes[ws.scene];
    const key = [s, m.envs, m.renders, m.media, m.nodes, ws.readOnly, m.timeline, ws.project.model.envs, ws.animation?.time];
    if (!force && shown && key.every((v, i) => v === shown[i])) return;
    if (refresh(() => build(m, s))) shown = key;
  }

  function build(m, s) {
    if (!s) return el.replaceChildren(empty());
    const ro = ws.readOnly;
    const scenes = sceneList(m);
    const cameras = [];
    walk(m, s.id, (n) => void (n.type === "camera" && cameras.push(n)));
    const env = s.env ? m.envs[s.env] : null;
    const rs = s.render ? m.renders[s.render] : null;
    const envSet = (set, label = t("Environment"), unset) => env && ws.apply({ op: "env.update", id: env.id, set, ...(unset ? { unset } : {}) }, label);
    const rSet = (set) => rs && ws.apply({ op: "render.update", id: rs.id, set }, t("Render settings"));
    el.replaceChildren(...kids(
      section(
        t("Scene"),
        scenes.length > 1 ? selectField(t("Scene shown"), s.id, scenes.map((x) => ({ value: x.id, label: x.name || x.id })), (v) => ws.setScene(v)) : null,
        textField(t("Name"), s.name, (v) => v.trim() && ws.apply({ op: "scene.update", id: s.id, set: { name: v.trim().slice(0, 200) } }, t("Rename scene")), { disabled: ro }),
        selectField(t("Active camera"), s.camera || "", [{ value: "", label: t("None") }, ...cameras.map((c) => ({ value: c.id, label: c.name || c.id }))], (v) => ws.apply({ op: "scene.update", id: s.id, set: { camera: v || null } }, t("Active camera")), { disabled: ro }),
      ),
      env
        ? section(
            t("Environment"),
            selectField(t("Type"), env.type, ENV_TYPES.map((k) => ({ value: k, label: t(ENV_NAMES[k] || k) })), (v) => changeType(m, env, v), { disabled: ro }),
            env.type === "hdri" ? note(m.media[env.media]?.name || t("No image")) : null,
            env.type === "hdri" ? h("div.of-world-form__buttons", button(t("Import HDRI…"), "image", () => ws.importHdri(), { disabled: ro })) : null,
            env.type === "color" || env.bg === "color" ? colorField(t("Color"), env.color || "#202024", (v) => envSet({ color: v }), { disabled: ro }) : null,
            env.type === "sky" ? vecField(t("Sun"), Array.isArray(env.sky?.sun) ? env.sky.sun : [35, 135], (v) => envSet({ "sky.sun": v }), { names: [t("Elevation"), t("Azimuth")], step: 5, unit: "°", disabled: ro }) : null,
            env.type === "sky" ? numField(t("Turbidity"), env.sky?.turbidity ?? 3, (v) => envSet({ "sky.turbidity": v }), { step: 0.5, min: 1, max: 10, disabled: ro }) : null,
            keyed(ws, numField(t("Intensity"), env.intensity ?? 1, (v) => envSet({ intensity: v }), { step: 0.1, min: 0, disabled: ro }), "env", env, ["intensity"]),
            keyed(ws, numField(t("Rotation"), env.rot ?? 0, (v) => envSet({ rot: v }), { step: 15, unit: "°", disabled: ro }), "env", env, ["rot"]),
            selectField(t("Background"), env.bg || "env", ENV_BG.map((k) => ({ value: k, label: t(BG_NAMES[k] || k) })), (v) => envSet({ bg: v }), { disabled: ro }),
            env.bg === "blur" ? numField(t("Blur"), env.blur ?? 0.2, (v) => envSet({ blur: v }), { step: 0.05, min: 0, max: 1, disabled: ro }) : null,
          )
        : section(t("Environment"), note(t("The scene uses the default studio light."))),
      rs
        ? section(
            t("Render"),
            selectField(t("Quality"), rs.tier || "balanced", RENDER_TIERS.map((k) => ({ value: k, label: t(TIER_NAMES[k] || k) })), (v) => rSet({ tier: v }), { disabled: ro }),
            selectField(t("Tone mapping"), rs.tone || "agx", TONE_MAPPINGS.map((k) => ({ value: k, label: t(TONE_NAMES[k] || k) })), (v) => rSet({ tone: v }), { disabled: ro }),
            numField(t("Exposure"), rs.exposure ?? 0, (v) => rSet({ exposure: v }), { step: 0.25, unit: "EV", disabled: ro }),
            vecField(t("Output size"), Array.isArray(rs.size) ? rs.size : [1920, 1080], (v) => rSet({ size: v.map((x) => Math.max(1, Math.min(16384, Math.round(x)))) }), { names: ["W", "H"], step: 1, unit: "px", disabled: ro }),
          )
        : null,
      animationSection(ro),
    ));
  }

  function animationSection(ro) {
    const r = ws.animation.range;
    const set = (o) => ws.animation.setRange(o);
    return section(
      t("Animation"),
      numField(t("Start"), r.start, (v) => set({ start: v }), { step: 0.5, min: 0, unit: "s", disabled: ro }),
      numField(t("End"), r.end, (v) => set({ end: v }), { step: 0.5, min: 0, unit: "s", disabled: ro }),
      numField(t("Frame rate"), r.fps, (v) => set({ fps: Math.round(v) }), { step: 1, min: 1, max: 120, unit: t("fps"), disabled: ro }),
      checkField(t("Play in a loop"), r.loop, (v) => set({ loop: v }), { disabled: ro }),
    );
  }

  function changeType(m, env, type) {
    if (type === env.type) return;
    const set = { type };
    const unset = [];
    if (type === "hdri") {
      const media = env.media && m.media[env.media] ? env.media : Object.values(m.media).find((x) => /radiance|exr/.test(x.mime))?.id;
      if (!media) return ws.importHdri();
      set.media = media;
    } else if (env.media) unset.push("media");
    if (type === "sky" && !env.sky) set.sky = { sun: [35, 135], turbidity: 3, ground: "#3a3630" };
    if (type === "gradient" && !env.stops) set.stops = [{ at: 0, color: "#1a1a1e" }, { at: 1, color: "#6a7080" }];
    if (type === "color" && !env.color) set.color = "#202024";
    ws.apply({ op: "env.update", id: env.id, set, ...(unset.length ? { unset } : {}) }, t("Environment"));
  }

  return { el, render };
}

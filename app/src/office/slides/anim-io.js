// Animations in PowerPoint (p:timing) and OpenDocument (anim:par) files. Pure; tests/office/slides-anim.test.js.
// Both formats describe the same tree: one group per click, in it one group per moment ("after previous" starts a new
// one), in it the effects, each with a preset id. Reading goes by the preset ids; writing adds the behaviors that make
// the effect move in the other programs.
//
//   readPptxAnims(slideXml, { target(spid) → element ids, size, report }) → Anim[]
//   pptxTiming(slide, { spid(elementId) → number, size }) → "<p:timing>…" | ""
//   readOdpAnims(page, { target(xmlId) → { el, para? } | null, size, report }) → Anim[]
//   odpTiming(slide, { ref(elementId, para) → xml id, size }) → "<anim:par>…" | ""
import { find, findAll, child, children, attr } from "../../engine/office/xml.js";
import { showSteps, parsePath, formatPath, scalePath, pathPoint } from "./anim.js";

const NOTE = {
  effect: "Some animation effects became a similar simple one.",
  repeat: "Repeated animations play once.",
  trigger: "Animations that start with a click on an object, and media actions, were left out.",
};
const START = { clickEffect: "click", withEffect: "with", afterEffect: "after", "on-click": "click", "with-previous": "with", "after-previous": "after" };
const inverse = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const ms = (s) => Math.max(1, Math.round(s * 1000));
const toFile = (path, { w, h }) => formatPath(scalePath(parsePath(path), 1 / w, 1 / h), 5).replace(/([MLCZ])/g, " $1 ").trim();
const fromFile = (text, { w, h }) => {
  const p = parsePath(text);
  return p && formatPath(scalePath(p, w, h));
};

// ---------------------------------------------------------------- PowerPoint

const PRESET = { appear: 1, fly: 2, fade: 10, wipe: 22, zoom: 23 };
const PRESET_IN = { ...inverse(PRESET), 53: "zoom", 12: "wipe", 47: "fly", 42: "fly" };
const EMPHASIS = { grow: 6, spin: 8, pulse: 26, teeter: 32 };
const SIDE = { top: 1, right: 2, bottom: 4, left: 8 };
const SIDE_IN = { ...inverse(SIDE), 9: "left", 12: "left", 3: "right", 6: "right" };
const EXACT = new Set(["1", "2", "10", "22", "23", "53"]);

export function readPptxAnims(doc, { target, size, report }) {
  const timing = find(doc, "timing");
  if (!timing) return [];
  const out = [];
  const walk = (el, main) => {
    for (const c of children(el)) {
      let inMain = main;
      if (c.local === "cTn") {
        const type = attr(c, "nodeType");
        if (type === "mainSeq") inMain = true;
        if (type === "interactiveSeq") {
          report?.dropped(NOTE.trigger);
          continue;
        }
        if (attr(c, "presetClass")) {
          if (inMain && START[type]) out.push(...pptxEffect(c, START[type], { target, size, report }));
          continue;
        }
      }
      walk(c, inMain);
    }
  };
  walk(timing, false);
  return out;
}

const condDelay = (cTn) => (Number(attr(child(child(cTn, "stCondLst"), "cond"), "delay")) || 0) / 1000;

function pptxEffect(node, start, { target, size, report }) {
  const cls = attr(node, "presetClass");
  const id = attr(node, "presetID");
  if (cls === "verb" || cls === "mediacall") {
    report?.dropped(NOTE.trigger);
    return [];
  }
  const tgt = find(node, "spTgt");
  const els = tgt ? target(attr(tgt, "spid")) : [];
  if (!els.length) return [];
  let dur = 0;
  for (const c of findAll(node, "cTn")) {
    if (c === node || !attr(c, "dur") || attr(c, "dur") === "1") continue;
    dur = Math.max(dur, condDelay(c) + ((Number(attr(c, "dur")) || 0) / 1000) * (attr(c, "autoRev") === "1" ? 2 : 1));
  }
  if (findAll(node, "cTn").some((c) => attr(c, "repeatCount")) || attr(node, "repeatCount")) report?.flattened(NOTE.repeat);
  const a = { start, delay: condDelay(node), ...(dur ? { dur } : {}) };
  if (cls === "path") {
    const path = fromFile(attr(find(node, "animMotion"), "path"), size);
    if (!path) return report?.flattened(NOTE.effect), [];
    Object.assign(a, { kind: "path", effect: "path", path });
  } else if (cls === "emph") {
    const effect = inverse(EMPHASIS)[id];
    if (!effect) report?.flattened(NOTE.effect);
    Object.assign(a, { kind: "emphasis", effect: effect || "pulse" });
    if (effect === "grow") {
      const by = child(find(node, "animScale"), "by") || child(find(node, "animScale"), "to");
      a.amount = Number(attr(by, "x")) / 100000 || 1.5;
    }
    if (effect === "spin") a.amount = Number(attr(find(node, "animRot"), "by")) / 60000 || 360;
  } else {
    if (!EXACT.has(id)) report?.flattened(NOTE.effect);
    Object.assign(a, { kind: cls === "exit" ? "out" : "in", effect: PRESET_IN[id] || "fade" });
    const dir = SIDE_IN[attr(node, "presetSubtype")];
    if (dir) a.dir = dir;
  }
  const range = find(tgt, "pRg");
  if (!range && children(tgt).length) report?.flattened("Animations of single words or chart parts move the whole object.");
  const from = Number(attr(range, "st")) || 0;
  const to = range ? Math.min(from + 200, Number(attr(range, "end")) || from) : from;
  const list = [];
  for (const el of els) for (let k = from; k <= to; k++) list.push({ ...a, el, ...(range ? { para: k } : {}), ...(list.length ? { start: "with" } : {}) });
  return list;
}

export function pptxTiming(slide, { spid, size }) {
  const steps = showSteps(slide);
  if (!steps.length) return "";
  const els = new Map(slide.elements.map((e) => [e.id, e]));
  let n = 2;
  const cTn = (attrs, inner = "") => `<p:cTn id="${++n}"${attrs}${inner ? `>${inner}</p:cTn>` : "/>"}`;
  const cond = (delay, more = "") => `<p:stCondLst><p:cond delay="${delay}"/>${more}</p:stCondLst>`;
  const kids = (s) => `<p:childTnLst>${s}</p:childTnLst>`;
  const builds = new Map();

  const effect = ({ anim: a }) => {
    const e = els.get(a.el);
    const id = spid(a.el);
    const text = e.type === "text" || e.type === "shape";
    const grp = a.para === undefined ? 0 : 1;
    if (text) builds.set(`${id}/${grp}`, `<p:bldP spid="${id}" grpId="${grp}"${grp ? ' build="p"' : e.type === "shape" || e.fill ? ' animBg="1"' : ""}/>`);
    const tgt = `<p:tgtEl><p:spTgt spid="${id}"${grp ? `><p:txEl><p:pRg st="${a.para}" end="${a.para}"/></p:txEl></p:spTgt>` : "/>"}</p:tgtEl>`;
    const D = ms(a.dur);
    const out = a.kind === "out";
    const bhvr = (dur, names = [], { delay = 0, attrs = "", timing = "" } = {}) => `<p:cBhvr${attrs}>${cTn(` dur="${dur}"${timing}`, cond(delay))}${tgt}${names.length ? `<p:attrNameLst>${names.map((x) => `<p:attrName>${x}</p:attrName>`).join("")}</p:attrNameLst>` : ""}</p:cBhvr>`;
    const set = (value, delay) => `<p:set>${bhvr(1, ["style.visibility"], { delay, timing: ' fill="hold"' })}<p:to><p:strVal val="${value}"/></p:to></p:set>`;
    const tween = (name, from, to) => `<p:anim calcmode="lin" valueType="num">${bhvr(D, [name], { attrs: ' additive="base"', timing: ' fill="hold"' })}<p:tavLst>${[[0, from], [100000, to]].map(([tm, v]) => `<p:tav tm="${tm}"><p:val>${typeof v === "number" ? `<p:fltVal val="${v}"/>` : `<p:strVal val="${v}"/>`}</p:val></p:tav>`).join("")}</p:tavLst></p:anim>`;
    const filter = (f) => `<p:animEffect transition="${out ? "out" : "in"}" filter="${f}">${bhvr(D)}</p:animEffect>`;
    const rotate = (deg, dur, delay = 0, timing = ' fill="hold"') => `<p:animRot by="${Math.round(deg * 60000)}">${bhvr(dur, ["r"], { delay, timing })}</p:animRot>`;
    const scale = (k, dur, timing) => `<p:animScale>${bhvr(dur, [], { timing })}<p:by x="${Math.round(k * 100000)}" y="${Math.round(k * 100000)}"/></p:animScale>`;

    let cls;
    let preset;
    let sub = 0;
    let body = "";
    if (a.kind === "path") {
      const [x, y] = pathPoint(a.path, 1);
      const straight = /^M0 0L[-\d. ]+$/.test(a.path) && (x === 0 || y === 0);
      cls = "path";
      preset = !straight ? 0 : y === 0 ? (x < 0 ? 35 : 63) : y < 0 ? 64 : 42;
      body = `<p:animMotion origin="layout" path="${toFile(a.path, size)} E" pathEditMode="relative" ptsTypes="">${bhvr(D, ["ppt_x", "ppt_y"], { timing: ' accel="50000" decel="50000" fill="hold"' })}</p:animMotion>`;
    } else if (a.kind === "emphasis") {
      cls = "emph";
      preset = EMPHASIS[a.effect];
      if (a.effect === "grow") body = scale(a.amount, D, ' fill="hold"');
      else if (a.effect === "spin") body = rotate(a.amount, D);
      else if (a.effect === "pulse") body = `<p:animEffect transition="out" filter="fade">${bhvr(D, [], { timing: ' tmFilter="0, 0; .2, .5; .8, .5; 1, 0"' })}</p:animEffect>${scale(1.05, Math.max(1, Math.round(D / 2)), ' autoRev="1" fill="hold"')}`;
      else body = [2, -4, 4, -4, 2].map((d, i) => rotate(d, Math.max(1, Math.round(D * (i ? 0.2 : 0.1))), Math.round(D * 0.2 * i))).join("");
    } else {
      cls = out ? "exit" : "entr";
      preset = PRESET[a.effect];
      if (a.dir) sub = SIDE[a.dir];
      const v = out ? "" : "#"; // leaving effects start from the current value
      if (a.effect === "fade") body = filter("fade");
      else if (a.effect === "wipe") body = filter(`wipe(${{ top: "up", bottom: "down" }[a.dir] || a.dir})`);
      else if (a.effect === "zoom") {
        sub = out ? 32 : 16;
        body = ["ppt_w", "ppt_h"].map((k) => (out ? tween(k, k, 0) : tween(k, 0, `#${k}`))).join("");
      } else if (a.effect === "fly") {
        const away = { left: [`0-${v}ppt_w/2`, `${v}ppt_y`], right: [`1+${v}ppt_w/2`, `${v}ppt_y`], top: [`${v}ppt_x`, `0-${v}ppt_h/2`], bottom: [`${v}ppt_x`, `1+${v}ppt_h/2`] }[a.dir];
        const home = [`${v}ppt_x`, `${v}ppt_y`];
        body = ["ppt_x", "ppt_y"].map((k, i) => (out ? tween(k, home[i], away[i]) : tween(k, away[i], home[i]))).join("");
      }
      body = out ? body + set("hidden", a.dur ? Math.max(0, D - 1) : 0) : set("visible", 0) + body;
    }
    const type = Object.keys(START).find((k) => START[k] === a.start);
    return `<p:par>${cTn(` presetID="${preset}" presetClass="${cls}" presetSubtype="${sub}" fill="hold"${text ? ` grpId="${grp}"` : ""} nodeType="${type}"`, cond(Math.round(a.delay * 1000)) + kids(body))}</p:par>`;
  };

  const groups = steps.map((s) => {
    const moments = moment(s).map(([base, items]) => `<p:par>${cTn(' fill="hold"', cond(Math.round(base * 1000)) + kids(items.map(effect).join("")))}</p:par>`).join("");
    return `<p:par>${cTn(' fill="hold"', cond("indefinite", s.auto ? '<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : "") + kids(moments))}</p:par>`;
  }).join("");
  const nav = (tag, evt) => `<p:${tag}><p:cond evt="${evt}" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:${tag}>`;
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq">${kids(groups)}</p:cTn>${nav("prevCondLst", "onPrev")}${nav("nextCondLst", "onNext")}</p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>${builds.size ? `<p:bldLst>${[...builds.values()].join("")}</p:bldLst>` : ""}</p:timing>`;
}

/** The items of a step by the moment they count from: [[base, items], …]. */
function moment(step) {
  const out = [];
  for (const it of step.items) {
    if (out.length && it.anim.start !== "after") out.at(-1)[1].push(it);
    else out.push([it.base, [it]]);
  }
  return out;
}

// ---------------------------------------------------------------- OpenDocument

const ODF_CLASS = { entrance: "in", exit: "out", emphasis: "emphasis", "motion-path": "path" };
const ODF_IN = { appear: "appear", disappear: "appear", "fade-in": "fade", "fade-out": "fade", "fly-in": "fly", "fly-out": "fly", wipe: "wipe", zoom: "zoom", "fade-in-and-zoom": "zoom", "fade-out-and-zoom": "zoom", "grow-and-shrink": "grow", spin: "spin", teeter: "teeter", "flash-bulb": "pulse" };
const clock = (v) => {
  const m = /^([\d.]+)(ms|s|min)?$/.exec(String(v || "").trim());
  return m ? +m[1] * ({ ms: 0.001, min: 60 }[m[2]] || 1) : 0;
};

export function readOdpAnims(page, { target, size, report }) {
  const out = [];
  const walk = (el) => {
    for (const c of children(el)) {
      if (!c.name.startsWith("anim:")) continue;
      const type = attr(c, "presentation:node-type");
      if (type === "interactive-sequence") {
        report?.dropped(NOTE.trigger);
        continue;
      }
      if (START[type]) out.push(...odpEffect(c, START[type], { target, size, report }));
      else walk(c);
    }
  };
  walk(page);
  return out;
}

const everything = (el, out = []) => {
  for (const c of children(el)) everything(c, (out.push(c), out));
  return out;
};

function odpEffect(node, start, { target, size, report }) {
  const cls = attr(node, "presentation:preset-class");
  const kind = ODF_CLASS[cls];
  if (!kind) return report?.dropped(NOTE.trigger), [];
  const parts = everything(node);
  const to = parts.map((p) => attr(p, "smil:targetElement")).find(Boolean);
  const at = to && target(to);
  if (!at) return [];
  let dur = 0;
  for (const p of parts) if (p.name !== "anim:set") dur = Math.max(dur, (clock(attr(p, "smil:begin")) + clock(attr(p, "smil:dur"))) * (attr(p, "smil:autoReverse") === "true" ? 2 : 1));
  if (parts.concat(node).some((p) => attr(p, "smil:repeatCount"))) report?.flattened(NOTE.repeat);
  const a = { ...at, kind, start, delay: clock(attr(node, "smil:begin")), ...(dur ? { dur } : {}) };
  if (kind === "path") {
    const path = fromFile(attr(parts.find((p) => p.name === "anim:animateMotion"), "svg:path"), size);
    if (!path) return report?.flattened(NOTE.effect), [];
    return [{ ...a, effect: "path", path }];
  }
  const id = String(attr(node, "presentation:preset-id") || "").replace(/^ooo-(entrance|exit|emphasis)-/, "");
  a.effect = ODF_IN[id];
  if (!a.effect) {
    report?.flattened(NOTE.effect);
    a.effect = kind === "emphasis" ? "pulse" : "fade";
  }
  const by = attr(parts.find((p) => p.name === "anim:animateTransform"), "smil:by");
  if (a.effect === "grow") a.amount = parseFloat(by) || 1.5;
  if (a.effect === "spin") a.amount = parseFloat(by) || 360;
  const dir = /^from-(left|right|top|bottom)/.exec(attr(node, "presentation:preset-sub-type") || "")?.[1];
  if (dir) a.dir = dir;
  return [a];
}

export function odpTiming(slide, { ref, size }) {
  const steps = showSteps(slide);
  if (!steps.length) return "";
  const s = (v) => `${Math.round(v * 1000) / 1000}s`;
  const effect = ({ anim: a }) => {
    const out = a.kind === "out";
    const tgt = ` smil:targetElement="${ref(a.el, a.para)}"${a.para === undefined ? "" : ' anim:sub-item="text"'}`;
    const D = s(Math.max(0.001, a.dur));
    const hold = ' smil:fill="hold"';
    const set = (value, begin) => `<anim:set smil:begin="${s(begin)}" smil:dur="0.001s"${hold}${tgt} smil:attributeName="visibility" smil:to="${value}"/>`;
    const tween = (name, from, to) => `<anim:animate smil:begin="0s" smil:dur="${D}"${hold}${tgt} smil:attributeName="${name}" smil:values="${from};${to}" smil:keyTimes="0;1" presentation:additive="base"/>`;
    const filter = (f) => `<anim:transitionFilter smil:begin="0s" smil:dur="${D}"${tgt} ${f}${out ? ' smil:mode="out"' : ""}/>`;
    const turn = (type, by, dur, begin = 0, more = "") => `<anim:animateTransform smil:begin="${s(begin)}" smil:dur="${s(dur)}"${hold}${tgt} smil:by="${by}" svg:type="${type}"${more}/>`;
    let cls = out ? "exit" : "entrance";
    let id = "";
    let body = "";
    if (a.kind === "path") {
      cls = "motion-path";
      id = "ooo-motionpath-curve";
      body = `<anim:animateMotion smil:begin="0s" smil:dur="${D}"${hold}${tgt} smil:accelerate="0.5" smil:decelerate="0.5" svg:path="${toFile(a.path, size)}"/>`;
    } else if (a.kind === "emphasis") {
      cls = "emphasis";
      id = `ooo-emphasis-${{ grow: "grow-and-shrink", pulse: "flash-bulb" }[a.effect] || a.effect}`;
      if (a.effect === "grow") body = turn("scale", `${a.amount},${a.amount}`, a.dur);
      else if (a.effect === "spin") body = turn("rotate", a.amount, a.dur);
      else if (a.effect === "pulse") body = turn("scale", "1.05,1.05", a.dur / 2, 0, ' smil:autoReverse="true"');
      else body = [2, -4, 4, -4, 2].map((d, i) => turn("rotate", d, a.dur * (i ? 0.2 : 0.1), a.dur * 0.2 * i)).join("");
    } else {
      id = a.effect === "appear" ? (out ? "disappear" : "appear") : a.effect === "fade" || a.effect === "fly" ? `${a.effect}-${out ? "out" : "in"}` : a.effect;
      id = `ooo-${cls}-${id}`;
      if (a.effect === "fade") body = filter('smil:type="fade" smil:subtype="crossfade"');
      else if (a.effect === "wipe") body = filter(`smil:type="barWipe" smil:subtype="${a.dir === "left" || a.dir === "right" ? "leftToRight" : "topToBottom"}"${a.dir === "right" || a.dir === "bottom" ? ' smil:direction="reverse"' : ""}`);
      else if (a.effect === "zoom") body = ["width", "height"].map((k) => (out ? tween(k, k, 0) : tween(k, 0, k))).join("");
      else if (a.effect === "fly") {
        const away = { left: ["0-width/2", "y"], right: ["1+width/2", "y"], top: ["x", "0-height/2"], bottom: ["x", "1+height/2"] }[a.dir];
        body = ["x", "y"].map((k, i) => (out ? tween(k, k, away[i]) : tween(k, away[i], k))).join("");
      }
      body = out ? body + set("hidden", Math.max(0, a.dur - 0.001)) : set("visible", 0) + body;
    }
    const type = Object.keys(START).findLast((k) => START[k] === a.start);
    return `<anim:par smil:begin="${s(a.delay)}"${hold} presentation:node-type="${type}" presentation:preset-class="${cls}" presentation:preset-id="${id}"${a.dir ? ` presentation:preset-sub-type="from-${a.dir}"` : ""}>${body}</anim:par>`;
  };
  const groups = steps.map((st) => `<anim:par smil:begin="${st.auto ? "0s" : "next"}"${' smil:fill="hold"'}>${moment(st).map(([base, items]) => `<anim:par smil:begin="${s(base)}" smil:fill="hold">${items.map(effect).join("")}</anim:par>`).join("")}</anim:par>`).join("");
  return `<anim:par presentation:node-type="timing-root"><anim:seq presentation:node-type="main-sequence">${groups}</anim:seq></anim:par>`;
}

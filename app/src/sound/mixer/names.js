// Names of effects and their controls for people. The ids come from the engine (platform/sound/catalog.js).
import { t, N_ } from "../../i18n/index.js";

const EFFECTS = {
  eq: [N_("Equalizer"), "bar-chart", N_("Brighter or darker")], compressor: [N_("Compressor"), "arrows-collapse", N_("Evens out loud and quiet")], limiter: [N_("Limiter"), "shield-check", N_("Keeps loud parts from distorting")],
  gate: [N_("Gate"), "door-closed", N_("Silences quiet noise between sounds")], reverb: [N_("Reverb"), "house", N_("Puts the sound in a room")], delay: [N_("Delay"), "repeat", N_("Echoes in time")],
  saturation: [N_("Saturation"), "fire", N_("Warmth and grit")], chorus: [N_("Chorus"), "people", N_("Wide and floating")], filter: [N_("Filter"), "funnel", N_("Cuts highs or lows")], width: [N_("Stereo Width"), "arrows-expand-vertical", N_("Narrow or wide")],
};
export const effectName = (type) => (EFFECTS[type] ? t(EFFECTS[type][0]) : type);
export const effectIcon = (type) => EFFECTS[type]?.[1] || "stars";
export const effectHint = (type) => (EFFECTS[type] ? t(EFFECTS[type][2]) : "");

const PARAMS = {
  tilt: N_("Dark to bright"), lowCut: N_("Cut lows below"), low: N_("Lows"), lowFreq: N_("Lows up to"), lowMid: N_("Low mids"), lowMidFreq: N_("Low mids at"), lowMidQ: N_("Low mids focus"), highMid: N_("High mids"), highMidFreq: N_("High mids at"), highMidQ: N_("High mids focus"), high: N_("Highs"), highFreq: N_("Highs from"), highCut: N_("Cut highs above"),
  amount: N_("Amount"), style: N_("Style"), threshold: N_("Threshold"), ratio: N_("Ratio"), knee: N_("Soft knee"), attack: N_("Attack"), release: N_("Release"), makeup: N_("Make up level"), mix: N_("Mix"), gain: N_("Level"), ceiling: N_("Ceiling"), range: N_("Range"), hold: N_("Hold"),
  size: N_("Room size"), decay: N_("Length"), damp: N_("Softness"), predelay: N_("Delay before"), width: N_("Width"), sync: N_("In time"), time: N_("Time"), feedback: N_("Repeats"), tone: N_("Tone"), pingPong: N_("Left and right in turn"),
  drive: N_("Drive"), type: N_("Type"), output: N_("Output"), rate: N_("Speed"), depth: N_("Depth"), delay: N_("Delay"), cutoff: N_("Cutoff"), resonance: N_("Resonance"), slope: N_("Slope"), lfoAmount: N_("Movement"), lfoRate: N_("Movement speed"), lfoSync: N_("Movement in time"), bassMono: N_("Bass in the middle below"), balance: N_("Balance"), swap: N_("Swap left and right"),
};
export const paramName = (id) => (PARAMS[id] ? t(PARAMS[id]) : id);

const CHOICES = {
  clean: N_("Clean"), punch: N_("Punch"), glue: N_("Glue"), pump: N_("Pump"), tape: N_("Tape"), tube: N_("Tube"), clip: N_("Clip"), fold: N_("Fold"), lowpass: N_("Keep lows"), highpass: N_("Keep highs"), bandpass: N_("Keep the middle"), notch: N_("Cut the middle"), off: N_("Off"),
};
export const choiceName = (v) => (CHOICES[v] ? t(CHOICES[v]) : /^\d+$/.test(v) ? `${v} dB` : v);

export function formatParam(p, v) {
  if (p.unit === "" && p.max <= 2) return `${Math.round(v * 100)} %`;
  if (p.unit === "Hz" && v >= 1000) return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} kHz`;
  const digits = Math.abs(v) >= 100 ? 0 : p.max - p.min > 200 ? 0 : 1;
  return `${v.toFixed(digits).replace("-", "−")}${p.unit === ":1" ? "" : " "}${p.unit}`.trim();
}

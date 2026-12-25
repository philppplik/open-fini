// Keys and MIDI for the pads.
//
//   PAD_KEYS                      code of the key for pad 0 (bottom left) to 15 (top right): the four rows 1234, QWER, ASDF
//                                 and ZXCV by their place on the keyboard, so they are a square on every layout
//   keyNames() → Promise<{ code: text }>      what is printed on these keys, where the browser knows it
//   connectMidi(beat, { onChange }) → Promise<midi>   asks for permission, so it is only called after a click.
//        midi: { names(): [text], close() }   Throws an Error with a sentence for the person when it is not possible.
import { t } from "../../i18n/index.js";

const ROWS = [["KeyZ", "KeyX", "KeyC", "KeyV"], ["KeyA", "KeyS", "KeyD", "KeyF"], ["KeyQ", "KeyW", "KeyE", "KeyR"], ["Digit1", "Digit2", "Digit3", "Digit4"]];
export const PAD_KEYS = Object.freeze(ROWS.flat());

export async function keyNames() {
  const plain = Object.fromEntries(PAD_KEYS.map((c) => [c, c.replace(/^(Key|Digit)/, "")]));
  try {
    const map = await navigator.keyboard.getLayoutMap();
    for (const c of PAD_KEYS) if (map.get(c)?.length === 1 && c.startsWith("Key")) plain[c] = map.get(c).toUpperCase();
  } catch {
    // Firefox and Safari do not tell; the letters of the US layout are shown
  }
  return plain;
}

export async function connectMidi(beat, { onChange = () => {} } = {}) {
  if (!navigator.requestMIDIAccess) throw new Error(t("This browser cannot reach MIDI devices. Chrome, Edge and Firefox can."));
  let access;
  try {
    access = await navigator.requestMIDIAccess();
  } catch {
    throw new Error(t("OpenFini may not use MIDI devices. You can allow it in the site settings of the browser."));
  }
  const held = new Map(); // "device/channel/note" → release
  const inputs = () => [...access.inputs.values()].filter((i) => i.state === "connected");
  const receive = (input) => (e) => {
    const [status, note, velocity] = e.data;
    const kind = status & 0xf0;
    if (kind !== 0x90 && kind !== 0x80) return;
    const key = `${input.id}/${status & 0x0f}/${note}`;
    held.get(key)?.();
    held.delete(key);
    if (kind === 0x90 && velocity > 0) held.set(key, beat.hit(note, velocity, { when: e.timeStamp || performance.now() }));
  };
  const listen = () => {
    for (const i of access.inputs.values()) i.onmidimessage = i.state === "connected" ? receive(i) : null;
    onChange();
  };
  access.onstatechange = listen;
  listen();
  return {
    names: () => inputs().map((i) => i.name || t("MIDI device")),
    close() {
      access.onstatechange = null;
      for (const i of access.inputs.values()) i.onmidimessage = null;
      for (const release of held.values()) release();
      held.clear();
    },
  };
}

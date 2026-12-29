// QR codes and barcodes as drawings in millimeters, with the checks a printer would make.
import { N_, tr } from "../../_shared/text.js";
import { qr } from "../../_shared/qr.js";
import { circle, contrast, f, group, path, rect, svg, text } from "../../_shared/svg.js";
import {} from "../../_shared/tools.js";

// ------------------------------------------------------------------ what a QR code says

const wifiEsc = (s) => s.replace(/([\\;,:"])/g, "\\$1");
const cardEsc = (s) => s.replace(/([\\;,])/g, "\\$1").replace(/\n/g, "\\n");
/** Remainder of an IBAN (letters as 10-35, first four characters last): 1 for a valid one. */
export function ibanValid(iban) {
  const s = iban.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  let r = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) for (const d of String(parseInt(ch, 36))) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}

/** The text inside the QR code for each kind of content. Throws what is missing in plain words. */
export function payload(v) {
  const need = (x, what) => {
    if (!String(x || "").trim()) throw new Error(what);
    return String(x).trim();
  };
  if (v.kind === "wifi") return `WIFI:T:${v.password ? "WPA" : "nopass"};S:${wifiEsc(need(v.network, tr("Enter the name of the network.")))};${v.password ? `P:${wifiEsc(v.password)};` : ""}${v.hidden ? "H:true;" : ""};`;
  if (v.kind === "contact") {
    const name = need(v.name, tr("Enter a name."));
    const parts = name.split(/\s+/);
    const last = parts.length > 1 ? parts.pop() : "";
    return ["BEGIN:VCARD", "VERSION:3.0", `N:${cardEsc(last)};${cardEsc(parts.join(" "))};;;`, `FN:${cardEsc(name)}`, v.company && `ORG:${cardEsc(v.company)}`, v.phone && `TEL:${v.phone}`, v.email && `EMAIL:${v.email}`, v.web && `URL:${v.web}`, "END:VCARD"].filter(Boolean).join("\n");
  }
  if (v.kind === "payment") {
    const iban = need(v.iban, tr("Enter the IBAN.")).replace(/\s/g, "").toUpperCase();
    if (!ibanValid(iban)) throw new Error(tr("This IBAN is not correct. Check the digits."));
    const amount = v.amount ? Number(String(v.amount).replace(",", ".")) : 0;
    if (v.amount && !(amount >= 0.01 && amount <= 999999999.99)) throw new Error(tr("The amount must be between 0.01 and 999,999,999.99 euros."));
    return ["BCD", "002", "1", "SCT", "", need(v.name, tr("Enter a name.")).slice(0, 70), iban, amount ? `EUR${amount.toFixed(2)}` : "", "", "", (v.reference || "").slice(0, 140)].join("\n");
  }
  return need(v.content, tr("Enter a text or an address."));
}

// ------------------------------------------------------------------ barcodes

const EAN_L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const EAN_PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
const flip = (s) => [...s].map((c) => (c === "0" ? "1" : "0")).join("");
const back = (s) => [...s].reverse().join("");
const eanDigit = (d, set) => (set === "L" ? EAN_L[d] : set === "R" ? flip(EAN_L[d]) : back(flip(EAN_L[d])));

/** Check digit of GS1 numbers (EAN, UPC, ITF-14): weights 3 and 1 from the right. */
export const checkDigit = (digits) => String((10 - ([...digits].reverse().reduce((s, d, i) => s + Number(d) * (i % 2 ? 1 : 3), 0) % 10)) % 10);

/** Digits with their check digit: added when it is missing, compared when it is there. */
export function gs1(input, length) {
  const s = String(input || "").replace(/[\s-]/g, "");
  if (!/^\d+$/.test(s) || (s.length !== length && s.length !== length - 1)) throw new Error(tr("This barcode needs {n} digits; the last one is calculated if you leave it out.", { n: length }));
  const want = checkDigit(s.slice(0, length - 1));
  if (s.length === length && s[length - 1] !== want) throw new Error(tr("The last digit is wrong: it should be {digit}. Check the number.", { digit: want }));
  return s.slice(0, length - 1) + want;
}

const C128 = "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232".split(" ");
const widthsToBits = (w) => [...w].map((n, i) => (i % 2 ? "0" : "1").repeat(Number(n))).join("");

/** Code 128 as modules; pairs of digits use the denser set C. */
export function code128(input) {
  const s = String(input || "");
  if (!s) throw new Error(tr("Enter a text or an address."));
  if (s.length > 60) throw new Error(tr("At most {n} characters fit into this barcode.", { n: 60 }));
  if (/[^ -~]/.test(s)) throw new Error(tr("This barcode takes only letters without accents, digits and common signs. Use a QR code for other characters."));
  const codes = [];
  let set = "";
  for (let i = 0; i < s.length; ) {
    const run = /^\d*/.exec(s.slice(i))[0].length;
    const c = set === "C" ? run >= 2 : run >= 4 && run % 2 === 0; // an odd run starts with one digit in set B
    if (c) {
      if (set !== "C") codes.push(set ? 99 : 105);
      set = "C";
      codes.push(Number(s.slice(i, i + 2)));
      i += 2;
    } else {
      if (set !== "B") codes.push(set ? 100 : 104);
      set = "B";
      codes.push(s.charCodeAt(i) - 32);
      i++;
    }
  }
  codes.push(codes.reduce((sum, v, i) => sum + v * Math.max(1, i), 0) % 103);
  return { bits: codes.map((c) => widthsToBits(C128[c])).join("") + widthsToBits("2331112"), label: s, codes };
}

export function ean(input, length) {
  const s = gs1(input, length);
  if (length === 8) return { bits: `101${[...s.slice(0, 4)].map((d) => eanDigit(d, "L")).join("")}01010${[...s.slice(4)].map((d) => eanDigit(d, "R")).join("")}101`, label: s };
  const e = length === 12 ? `0${s}` : s;
  const sets = EAN_PARITY[Number(e[0])];
  return { bits: `101${[...e.slice(1, 7)].map((d, i) => eanDigit(d, sets[i])).join("")}01010${[...e.slice(7)].map((d) => eanDigit(d, "R")).join("")}101`, label: s };
}

const ITF = ["nnwwn", "wnnnw", "nwnnw", "wwnnn", "nnwnw", "wnwnn", "nwwnn", "nnnww", "wnnwn", "nwnwn"];
export function itf14(input) {
  const s = gs1(input, 14);
  const k = (c) => (c === "w" ? 3 : 1);
  let bits = "1010";
  for (let i = 0; i < 14; i += 2) for (let j = 0; j < 5; j++) bits += "1".repeat(k(ITF[s[i]][j])) + "0".repeat(k(ITF[s[i + 1]][j]));
  return { bits: `${bits}11101`, label: `${s[0]} ${s.slice(1, 3)} ${s.slice(3, 8)} ${s.slice(8, 13)} ${s[13]}` };
}

// ------------------------------------------------------------------ drawing and checks

/** Smallest and best size of one bar or square in mm for print. */
const LIMITS = { qr: [0.35, 0.5], ean: [0.264, 0.33], code128: [0.19, 0.25], itf: [0.495, 1.016] };

function checks(v, module, limits, { quiet }) {
  const notes = [];
  const [min, good] = limits;
  const mm = Math.round(module * 100) / 100;
  if (module < min) notes.push({ kind: "warning", text: tr("Too small to print and scan safely: one bar or square is {mm} mm wide, at least {min} mm is better. Make it larger or the content shorter.", { mm, min }) });
  else notes.push({ kind: "ok", text: module < good ? tr("Large enough for a good printer: one bar or square is {mm} mm wide.", { mm }) : tr("Large enough to print: one bar or square is {mm} mm wide.", { mm }) });
  const c = contrast(v.color, v.background);
  if (!c.darker) notes.push({ kind: "error", text: tr("The code must be darker than its background; many scanners cannot read light codes on dark.") });
  else if (c.ratio < 4.5) notes.push({ kind: "warning", text: tr("The colors are too similar for some scanners. Use a darker code or a lighter background.") });
  else notes.push({ kind: "ok", text: tr("The colors differ enough.") });
  if (!quiet) notes.push({ kind: "warning", text: tr("There is no free edge around the code. Leave it empty in your design, or scanners will not find the code.") });
  return notes;
}

export function make(v) {
  const isQr = !["ean13", "upca", "ean8", "code128", "itf14"].includes(v.kind);
  const name = isQr ? "QR Code" : "Barcode";
  if (isQr) {
    const data = payload(v);
    let code;
    try {
      code = qr(data, v.kind === "payment" ? "M" : v.correction);
    } catch {
      throw new Error(tr("That is too much text for a QR code people can scan. Shorten it or link to a page."));
    }
    const q = v.quiet ? 4 : 0;
    const n = code.size + q * 2;
    const m = v.size / n;
    const eye = (x, y) => (x < 7 && y < 7) || (x >= code.size - 7 && y < 7) || (x < 7 && y >= code.size - 7);
    let d = "";
    for (let y = 0; y < code.size; y++) {
      for (let x = 0; x < code.size; x++) {
        if (!code.modules[y][x]) continue;
        if (v.style === "dots" && !eye(x, y)) d += circle((x + q + 0.5) * m, (y + q + 0.5) * m, m * 0.46);
        else {
          let w = 1;
          while (x + w < code.size && code.modules[y][x + w] && !(v.style === "dots" && !eye(x + w, y))) w++;
          d += rect((x + q) * m, (y + q) * m, w * m, m);
          x += w - 1;
        }
      }
    }
    const notes = checks(v, m, LIMITS.qr, { quiet: v.quiet });
    if (code.version > 10) notes.push({ kind: "warning", text: tr("A lot of content makes a dense code. A short link scans faster.") });
    return { svg: svg(v.size, v.size, (v.transparent ? "" : path(rect(0, 0, v.size, v.size), { fill: v.background, id: "Background" })) + path(d, { fill: v.color, id: "Code" })), name, width: v.size, height: v.size, unit: "mm", notes, data: { content: data, version: code.version } };
  }
  const code = v.kind === "ean13" ? ean(v.number, 13) : v.kind === "upca" ? ean(v.number, 12) : v.kind === "ean8" ? ean(v.number, 8) : v.kind === "itf14" ? itf14(v.number) : code128(v.content);
  const q = v.quiet ? (v.kind === "ean8" ? 7 : v.kind === "code128" || v.kind === "itf14" ? 10 : 11) : 0;
  const m = v.size / (code.bits.length + q * 2);
  const guards = v.kind === "ean13" || v.kind === "upca" || v.kind === "ean8";
  const fs = Math.min(v.size * 0.085, 4.2);
  const bar = v.height;
  const total = bar + (v.label ? fs * 1.15 : 0);
  let d = "";
  for (let i = 0; i < code.bits.length; i++) {
    if (code.bits[i] === "0") continue;
    let w = 1;
    while (code.bits[i + w] === "1") w++;
    const mid = code.bits.length / 2;
    const guard = guards && v.label && (i < 3 || i >= code.bits.length - 3 || Math.abs(i + w / 2 - mid) < 3);
    d += rect((i + q) * m, 0, w * m, bar + (guard ? fs * 0.5 : 0));
    i += w - 1;
  }
  const label = !v.label ? "" : text(v.size / 2, bar + fs * 0.95, code.label, { "font-size": fs, "text-anchor": "middle", fill: v.color, "font-family": "monospace" });
  const limits = v.kind === "code128" ? LIMITS.code128 : v.kind === "itf14" ? LIMITS.itf : LIMITS.ean;
  const notes = checks(v, m, limits, { quiet: v.quiet });
  if (guards && m > 0.66) notes.push({ kind: "warning", text: tr("Larger than shops allow: at most {mm} mm wide.", { mm: f(Math.floor(0.66 * (code.bits.length + q * 2))) }) });
  return { svg: svg(v.size, total, (v.transparent ? "" : path(rect(0, 0, v.size, total), { fill: v.background, id: "Background" })) + path(d, { fill: v.color, id: "Bars" }) + (label && group("Number", label))), name, width: v.size, height: total, unit: "mm", notes, data: { content: code.label.replace(/ /g, v.kind === "itf14" ? "" : " ") } };
}

const usualSize = ({ kind }) => ({ itf14: 143, code128: 60, ean8: 27, ean13: 38, upca: 38 })[kind] || 30;
const is = (...k) => (v) => k.includes(v.kind);
const QR = ["link", "wifi", "contact", "payment"];
const BAR = ["ean13", "upca", "ean8", "itf14", "code128"];
export const CONTROLS = [
  { name: "kind", label: "What should it do?", type: "select", default: "link", about: "What the code contains", options: [
    { value: "link", label: "Open a link or show text", group: "QR code" },
    { value: "wifi", label: "Join a Wi-Fi network", group: "QR code" },
    { value: "contact", label: "Save a contact", group: "QR code" },
    { value: "payment", label: "Pay an invoice (SEPA, euros)", group: "QR code" },
    { value: "ean13", label: "Product, 13 digits (EAN-13)", group: "Barcode" },
    { value: "upca", label: "Product, 12 digits (UPC-A)", group: "Barcode" },
    { value: "ean8", label: "Small product, 8 digits (EAN-8)", group: "Barcode" },
    { value: "itf14", label: "Shipping box, 14 digits (ITF-14)", group: "Barcode" },
    { value: "code128", label: "Letters and digits (Code 128)", group: "Barcode" },
  ], change: (kind, ui) => ui.set({ size: usualSize({ kind }) }) },
  { name: "content", label: "Text or address", type: "text", default: "https://example.com", when: is("link", "code128"), about: "Text or address, for link and code128" },
  { name: "number", label: "Number", type: "text", default: "", placeholder: "Digits only", when: is("ean13", "upca", "ean8", "itf14"), about: "Digits for ean13, upca, ean8 and itf14; the check digit may be missing" },
  { name: "network", label: "Network name", type: "text", default: "", when: is("wifi") },
  { name: "password", label: "Wi-Fi password", type: "text", default: "", when: is("wifi"), hint: "Everybody who scans the code can read it.", about: "Wi-Fi password; empty for an open network" },
  { name: "name", label: "Name", type: "text", default: "", when: is("contact", "payment"), about: "Person or company, for contact and payment" },
  { name: "company", label: "Company", type: "text", default: "", when: is("contact") },
  { name: "phone", label: "Phone", type: "text", default: "", when: is("contact") },
  { name: "email", label: "Email", type: "text", default: "", when: is("contact") },
  { name: "web", label: "Website", type: "text", default: "", when: is("contact") },
  { name: "iban", label: "IBAN", type: "text", default: "", when: is("payment") },
  { name: "amount", label: "Amount in euros", type: "text", default: "", when: is("payment") },
  { name: "reference", label: "Reference", type: "text", default: "", when: is("payment") },
  { name: "size", label: "Width", type: "range", min: 8, max: 200, default: 30, auto: usualSize, unit: "mm" },
  { name: "height", label: "Height of the bars", type: "range", min: 5, max: 60, default: 20, unit: "mm", when: is(...BAR), more: true },
  { name: "color", label: "Color", type: "color", default: "#000000", more: true },
  { name: "background", label: "Background", type: "color", default: "#ffffff", more: true },
  { name: "style", label: "Look", type: "segmented", options: [{ value: "squares", label: "Squares" }, { value: "dots", label: "Dots" }], when: is(...QR), more: true },
  { name: "correction", label: "Still readable when damaged", type: "select", default: "M", when: is("link", "wifi", "contact"), more: true, options: [
    { value: "L", label: "A little (7 %)" }, { value: "M", label: "Normal (15 %)" }, { value: "Q", label: "Much (25 %)" }, { value: "H", label: "Very much (30 %), also with a logo on top" }] },
  { name: "label", label: "Show the number below", type: "switch", default: true, when: is(...BAR), more: true },
  { name: "quiet", label: "Free edge around the code", type: "switch", default: true, more: true, hint: "Scanners need it." },
  { name: "transparent", label: "No background", type: "switch", default: false, more: true },
  { name: "hidden", label: "The network is hidden", type: "switch", default: false, when: is("wifi"), more: true },
];
export const TOOLS = { make: { description: "Makes a QR code (link, Wi-Fi, contact, SEPA payment) or a barcode (EAN-13, UPC-A, EAN-8, ITF-14, Code 128) in millimeters, checks whether it can be printed and scanned, and places it as shapes. Repeat the warnings in `notes` to the person.", controls: CONTROLS, run: make } };

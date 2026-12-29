// Finds the message a finished English text was made from ("3 layers", "Page 3 of 7") and translates it. Used by tm().
import { formatMessage, parseMessage } from "./format.js";

let templates = null; // [pattern, placeholder names, key] of the catalog, the most specific first
let source = null;

/** A catalog key as a pattern for finished messages ("{n, plural, one {# layer} other {# layers}}" finds "3 layers"), or null when it is too general. */
function template(key) {
  const names = [];
  let weight = 0;
  let letters = false;
  const quote = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = (nodes, count) =>
    nodes
      .map((x) => {
        if (typeof x === "string") {
          weight += x.length;
          letters ||= /\p{L}{3}/u.test(x);
          return quote(x);
        }
        names.push(x.hash ? count : x.arg);
        if (x.hash) return "(-?\\d+)";
        if (!x.options) return "([^]*?)";
        names.pop();
        return `(?:${Object.values(x.options).map((o) => pattern(o, x.arg)).join("|")})`;
      })
      .join("");
  try {
    const re = new RegExp(`^${pattern(parseMessage(key))}$`, "d");
    return letters && names.length ? { re, names, key, weight } : null;
  } catch {
    return null;
  }
}

const LONGEST = 2000; // our own messages are short; a pattern with several gaps takes seconds on a long text of a foreign service

/** The translation of a finished message, or null when no message of the catalog fits. `tm` translates the parts. */
export function finished(message, catalog, locale, tm) {
  if (message.length > LONGEST) return null;
  if (source !== catalog) {
    source = catalog;
    templates = Object.keys(catalog).filter((k) => k.includes("{")).map(template).filter(Boolean).sort((a, b) => b.weight - a.weight);
  }
  for (const { re, names, key } of templates) {
    const m = re.exec(message);
    if (!m) continue;
    const params = {};
    names.forEach((name, i) => {
      const v = m[i + 1];
      if (v === undefined || name in params) return;
      params[name] = /[“"'‘]/.test(message[m.indices[i + 1][0] - 1] || "") ? v : tm(v); // a quoted name stays as it is
    });
    return formatMessage(catalog[key], params, locale);
  }
  return null;
}

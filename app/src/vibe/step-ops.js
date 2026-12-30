// Undoing one step of a design document out of order: what every history op touched, whether a later op builds on it, and
// its inverse as a new, recorded edit. Pure (no DOM); used by checkpoints.js. Ops name themselves with `op.what` (core/doc.js).
//
//   footprint(ops) → Mark[]              what ops touched
//   builds(earlier, later) → boolean     the later ops (as footprint) use or replace what the earlier ones did
//   invert(doc, op)                      takes the op back; call it inside doc.tx
//   touchedNodes(ops) → Node[]           layers the ops added or changed (the canvas marks)
//
// Rule: an op without `what` counts as touching everything it could have touched, so an undo is refused rather than guessed.

const ANY = Symbol("any");

/** `node` is `root` or inside it. A removed layer keeps its parents, so this also holds for deleted trees. */
const under = (node, root) => {
  for (let n = node; n; n = n._parent) if (n === root) return true;
  return false;
};

/**
 * [target, key, rect or former parent] entries. Keys: a property name, "new", "gone", "in" (used as a container), "place", "px".
 * Shared things without an object of their own have a string as target.
 */
function marks(op) {
  const [kind, a, b, c] = op.what || [];
  switch (kind) {
    case "set":
      return Object.keys(b).map((k) => [a, k]);
    case "insert":
      return [[a, "new"], [b, "in"]];
    case "remove":
      return [[a, "gone"], [b, "in"]];
    case "move":
      return [[a, "place", c], [b, "in"], [c, "in"]];
    case "mask":
      return [[a, "mask"], ...(b ? [[b, "new"]] : []), ...(c ? [[c, "gone"]] : [])];
    case "list":
      return [[a, b ? "new" : "gone"]];
    case "page":
      return [[a, b ? "new" : "gone"], [a.root, b ? "new" : "gone"]];
    case "pixels":
      return [[a, "px", b], ...Object.keys(c || {}).map((k) => [a, k])];
    case "story":
      return [[`story:${a}`], ...(b ? [[`story:${a}:defaults`]] : [])];
    case "asset":
    case "styles":
    case "pages":
      return [[`${kind}:${a || ""}`]];
    default:
      if (op.touched?.length) return op.touched.map((n) => [n, "new"]);
      return op.structure || op.meta ? [[ANY]] : []; // neither: a pixel selection
  }
}

const apart = (r, s) => r && s && (r[0] + r[2] <= s[0] || s[0] + s[2] <= r[0] || r[1] + r[3] <= s[1] || s[1] + s[3] <= r[1]);

function hits([was, key, rect], [now, change, area]) {
  if (key === "place" && under(rect, was)) return true; // moving back would put the layer inside itself
  if (was === ANY || now === ANY) return true;
  if (typeof was === "string" || typeof now === "string") return was === now;
  if (change === "gone") return under(was, now);
  if (key === "new") return under(now, was);
  if (key === "in" || key === "gone") return false;
  return was === now && (change === "new" || key === change) && !(key === "px" && apart(rect, area));
}

export const footprint = (ops) => ops.flatMap(marks);
export const builds = (earlier, later) => earlier.some((x) => later.some((y) => hits(x, y)));

/** Position after the layer that was below, wherever that is now; on top when it is gone. */
const after = (parent, prev) => (!prev ? 0 : parent.children.includes(prev) ? parent.children.indexOf(prev) + 1 : parent.children.length);

function mentions(v, id) {
  if (typeof v === "string") return v === id;
  if (!v || typeof v !== "object" || ArrayBuffer.isView(v)) return false;
  return Object.entries(v).some(([k, x]) => !k.startsWith("_") && k !== "children" && k !== "mask" && mentions(x, id));
}
function inUse(doc, id) {
  let used = false;
  // braces: a callback that returns false keeps the walk out of the children (core/nodes.js)
  doc.walkAll((n) => {
    used ||= mentions(n, id);
  }, { masters: true });
  return used;
}

export function invert(doc, op) {
  const [kind, a, b, c, d] = op.what || [];
  if (kind === "set") return void doc.set(a, Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === "symbol" ? undefined : v])));
  if (kind === "insert") return void doc.remove(a);
  if (kind === "remove") return void doc.insert(a, b, after(b, c));
  if (kind === "move") return void doc.move(a, c, after(c, d));
  if (kind === "mask") return void doc.setMask(a, c);
  // text and pictures a later copy still shows stay
  if ((kind === "asset" || (kind === "story" && b)) && inUse(doc, a)) return;
  if (kind === "page" && b && doc.pages.length === 1 && doc.pages[0] === a) throw new Error("last-page");
  const what = kind === "page" || kind === "list" ? [kind, a, b ? 0 : 1] : op.what;
  doc._do({ redo: () => op.undo(), undo: () => op.redo(), what, touched: op.touched, structure: op.structure, meta: op.meta, bytes: op.bytes });
}

export function touchedNodes(ops) {
  const out = new Set();
  for (const [n, key] of footprint(ops)) {
    if (!n || typeof n !== "object" || key === "in") continue;
    const node = n.root || n;
    if (key === "gone") out.delete(node);
    else if (node.type && node.id) out.add(node);
  }
  return [...out];
}

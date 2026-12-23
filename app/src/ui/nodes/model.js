// The editing model of a node graph, for any kind of graph (docs/concepts/world-studio.md §7.6). Pure: no DOM, no
// language, nothing about materials. A graph is `{ nodes: { [id]: { id, type, at: [x, y], min?, off?, … } }, links:
// [[from, output, to, input]] }`; every function returns a new graph and leaves the old one alone, or `null` when
// there is nothing to do. What the node types are comes from a schema:
//
//   schema = {
//     inputs(node) → [{ id, type, linkable }]      outputs(node) → [{ id, type }]
//     convertible(fromType, toType) → boolean      typeOf(graph, id, output) → type (reroutes take the type they carry)
//     fixed(node) → boolean                        cannot be deleted or copied (the output of a material)
//     nextId(graph, taken) → id                    frame, reroute: type names
//   }
//
// Public API
//   cycle(graph, from, to) → would a link make a loop?
//   fits(graph, schema, link) → "" | "type" | "cycle" | "socket"
//   connect(graph, schema, link) / disconnect(graph, links)
//   insertOn(graph, schema, id, link) → the node between the two ends of a link
//   socketFor(graph, schema, node, end) → the first socket of a node that fits the other end of a dragged link
//   remove(graph, schema, ids)           links go through where the types allow it
//   move(graph, ids, dx, dy) / arrange(graph, schema, sizes) → positions by depth, inputs left of what they feed
//   copy(graph, schema, ids) → text / paste(graph, schema, text, at) → { graph, ids } | null
//   duplicate(graph, schema, ids) → { graph, ids }
//   frame(graph, schema, ids, rects) → { graph, id } / inFrame(node, rect, rects) → ids inside
//   rectOf(rects) / inRect(rects, rect) → ids / nearest(rects, id, dir) → the neighbor for an arrow key
//   curve(a, b) → bezier points / hitLink(ends, p, r) → index / crossed(ends, a, b) → indices of links a cut meets
export const FORMAT = "ofini-nodes";
const KEEP = 40;

const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
const at = (n) => (Array.isArray(n.at) ? n.at : [0, 0]);

export function cycle(graph, from, to) {
  const queue = [from];
  const seen = new Set();
  while (queue.length) {
    const id = queue.pop();
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const l of graph.links) if (l[2] === id) queue.push(l[0]);
  }
  return false;
}

export function fits(graph, schema, [from, output, to, input]) {
  const [a, b] = [graph.nodes[from], graph.nodes[to]];
  const type = a && schema.typeOf(graph, from, output);
  const socket = b && schema.inputs(b).find((x) => x.id === input);
  if (!type || !socket?.linkable) return "socket";
  if (cycle(graph, from, to)) return "cycle";
  return schema.convertible(type, socket.type) ? "" : "type";
}

/** An input holds one link: a new one takes its place. */
export function connect(graph, schema, link) {
  if (fits(graph, schema, link) || graph.links.some((l) => same(l, link))) return null;
  return { nodes: graph.nodes, links: [...graph.links.filter((l) => !(l[2] === link[2] && l[3] === link[3])), link] };
}

export function disconnect(graph, links) {
  const left = graph.links.filter((l) => !links.some((x) => same(x, l)));
  return left.length === graph.links.length ? null : { nodes: graph.nodes, links: left };
}

export function socketFor(graph, schema, node, end) {
  const g = { nodes: { ...graph.nodes, [node.id]: node }, links: graph.links };
  if (end.output) return schema.inputs(node).find((s) => !fits(g, schema, [end.id, end.output, node.id, s.id]))?.id ?? null;
  return schema.outputs(node).find((s) => !fits(g, schema, [node.id, s.id, end.id, end.input]))?.id ?? null;
}

export function insertOn(graph, schema, id, link) {
  if (link[0] === id || link[2] === id || graph.links.some((l) => l[0] === id || l[2] === id)) return null;
  const node = graph.nodes[id];
  const input = socketFor(graph, schema, node, { id: link[0], output: link[1] });
  const output = socketFor(graph, schema, node, { id: link[2], input: link[3] });
  if (!input || !output) return null;
  return connect(connect(graph, schema, [link[0], link[1], id, input]), schema, [id, output, link[2], link[3]]);
}

export function remove(graph, schema, ids) {
  const gone = new Set([...ids].filter((id) => graph.nodes[id] && !schema.fixed(graph.nodes[id])));
  if (!gone.size) return null;
  const nodes = Object.fromEntries(Object.entries(graph.nodes).filter(([id]) => !gone.has(id)));
  let links = graph.links.filter((l) => !gone.has(l[0]) && !gone.has(l[2]));
  // what fed a removed node goes on to what the node fed
  const source = (id, seen = new Set()) => {
    if (seen.has(id)) return null;
    seen.add(id);
    const first = schema.inputs(graph.nodes[id]).map((s) => graph.links.find((l) => l[2] === id && l[3] === s.id)).find(Boolean);
    return !first ? null : gone.has(first[0]) ? source(first[0], seen) : first;
  };
  for (const l of graph.links) {
    if (!gone.has(l[0]) || gone.has(l[2])) continue;
    const from = source(l[0]);
    if (from) links = connect({ nodes, links }, schema, [from[0], from[1], l[2], l[3]])?.links || links;
  }
  return { nodes, links };
}

export function move(graph, ids, dx, dy) {
  if (!dx && !dy) return null;
  const nodes = { ...graph.nodes };
  for (const id of ids) if (nodes[id]) nodes[id] = { ...nodes[id], at: [Math.round(at(nodes[id])[0] + dx), Math.round(at(nodes[id])[1] + dy)] };
  return { nodes, links: graph.links };
}

/** Columns by the longest way to the end of the graph, rows in the order of the sockets they feed. */
export function arrange(graph, schema, sizes = {}, gap = [70, 30]) {
  const isFrame = (n) => n.type === schema.frame;
  const ids = Object.keys(graph.nodes).filter((id) => !isFrame(graph.nodes[id]));
  const depth = {};
  const depthOf = (id, seen) => {
    if (depth[id] !== undefined) return depth[id];
    if (seen.has(id)) return 0;
    seen.add(id);
    const next = graph.links.filter((l) => l[0] === id && graph.nodes[l[2]]);
    const d = next.length ? Math.max(...next.map((l) => depthOf(l[2], seen))) + 1 : 0;
    seen.delete(id);
    return (depth[id] = d);
  };
  ids.forEach((id) => depthOf(id, new Set()));
  const size = (id) => sizes[id] || [180, 160];
  const columns = [];
  for (const id of ids) (columns[depth[id]] ||= []).push(id);
  const y = {};
  let right = 0;
  const pos = {};
  columns.forEach((col, d) => {
    if (d) {
      // the middle of the sockets a node feeds decides its place in the column
      const key = (id) => {
        const v = graph.links.filter((l) => l[0] === id && y[l[2]] !== undefined).map((l) => y[l[2]] + Math.max(0, schema.inputs(graph.nodes[l[2]]).findIndex((s) => s.id === l[3])) * 22);
        return v.length ? v.reduce((a, b) => a + b, 0) / v.length : Infinity;
      };
      const k = Object.fromEntries(col.map((id) => [id, key(id)]));
      col.sort((a, b) => k[a] - k[b] || (a < b ? -1 : 1));
    }
    const width = Math.max(...col.map((id) => size(id)[0]));
    const height = col.reduce((a, id) => a + size(id)[1] + gap[1], -gap[1]);
    let top = -height / 2;
    right -= width;
    for (const id of col) {
      pos[id] = [right + width - size(id)[0], top];
      y[id] = top;
      top += size(id)[1] + gap[1];
    }
    right -= gap[0];
  });
  const [x0, y0] = [Math.min(...ids.map((id) => pos[id][0])), Math.min(...ids.map((id) => pos[id][1]))];
  const nodes = { ...graph.nodes };
  for (const id of ids) nodes[id] = { ...nodes[id], at: [Math.round(pos[id][0] - x0), Math.round(pos[id][1] - y0)] };
  return { nodes, links: graph.links };
}

export function copy(graph, schema, ids) {
  const set = new Set([...ids].filter((id) => graph.nodes[id] && !schema.fixed(graph.nodes[id])));
  if (!set.size) return null;
  return JSON.stringify({ format: FORMAT, nodes: [...set].map((id) => graph.nodes[id]), links: graph.links.filter((l) => set.has(l[0]) && set.has(l[2])) });
}

export function paste(graph, schema, text, where = null) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const isNode = (n) => n && typeof n === "object" && typeof n.id === "string" && typeof n.type === "string" && !schema.fixed(n) && (n.in === undefined || (n.in && typeof n.in === "object" && !Array.isArray(n.in)));
  if (data?.format !== FORMAT || !Array.isArray(data.nodes)) return null;
  const list = data.nodes.filter(isNode).slice(0, 500);
  if (!list.length) return null;
  const left = Math.min(...list.map((n) => at(n)[0]));
  const top = Math.min(...list.map((n) => at(n)[1]));
  const by = where ? [where[0] - left, where[1] - top] : [KEEP, KEEP];
  const map = new Map();
  let nodes = { ...graph.nodes };
  for (const n of list) {
    const id = schema.nextId({ nodes, links: [] });
    map.set(n.id, id);
    nodes = { ...nodes, [id]: { ...n, id, at: [Math.round(at(n)[0] + by[0]), Math.round(at(n)[1] + by[1])] } };
  }
  let next = { nodes, links: graph.links };
  for (const l of Array.isArray(data.links) ? data.links : []) if (Array.isArray(l) && map.has(l[0]) && map.has(l[2])) next = connect(next, schema, [map.get(l[0]), l[1], map.get(l[2]), l[3]]) || next;
  return { graph: next, ids: [...map.values()] };
}

export function duplicate(graph, schema, ids) {
  const text = copy(graph, schema, ids);
  const made = text && paste(graph, schema, text);
  if (!made) return null;
  // copies read the same inputs from outside the copied part
  const old = JSON.parse(text).nodes.map((n) => n.id);
  let next = made.graph;
  for (const l of graph.links) if (old.includes(l[2]) && !old.includes(l[0])) next = connect(next, schema, [l[0], l[1], made.ids[old.indexOf(l[2])], l[3]]) || next;
  return { graph: next, ids: made.ids };
}

// ----------------------------------------------------------------------------------------------- places
// a rect is [x, y, w, h]
export function rectOf(rects) {
  const list = Object.values(rects);
  if (!list.length) return null;
  const x = Math.min(...list.map((r) => r[0]));
  const y = Math.min(...list.map((r) => r[1]));
  return [x, y, Math.max(...list.map((r) => r[0] + r[2])) - x, Math.max(...list.map((r) => r[1] + r[3])) - y];
}
export const inRect = (rects, [x, y, w, h]) => Object.keys(rects).filter((id) => rects[id][0] < x + w && rects[id][0] + rects[id][2] > x && rects[id][1] < y + h && rects[id][1] + rects[id][3] > y);
export const inFrame = (id, rects) => Object.keys(rects).filter((k) => k !== id && rects[k][0] >= rects[id][0] && rects[k][1] >= rects[id][1] && rects[k][0] + rects[k][2] <= rects[id][0] + rects[id][2] && rects[k][1] + rects[k][3] <= rects[id][1] + rects[id][3]);

export function frame(graph, schema, ids, rects) {
  const list = [...ids].filter((id) => rects[id]);
  if (!list.length) return null;
  const r = rectOf(Object.fromEntries(list.map((id) => [id, rects[id]])));
  const id = schema.nextId(graph);
  return { graph: { nodes: { ...graph.nodes, [id]: { id, type: schema.frame, at: [Math.round(r[0] - 20), Math.round(r[1] - 44)], in: { size: [Math.round(r[2] + 40), Math.round(r[3] + 64)] } } }, links: graph.links }, id };
}

export function nearest(rects, id, dir) {
  const mid = (r) => [r[0] + r[2] / 2, r[1] + r[3] / 2];
  const [x, y] = mid(rects[id]);
  const [dx, dy] = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] }[dir];
  let best = null;
  let cost = Infinity;
  for (const k of Object.keys(rects)) {
    if (k === id) continue;
    const [a, b] = mid(rects[k]);
    const along = (a - x) * dx + (b - y) * dy;
    const side = Math.abs((a - x) * dy + (b - y) * dx);
    const c = along + side * 2;
    if (along > 1 && c < cost) (cost = c), (best = k);
  }
  return best;
}

export function curve(a, b) {
  const d = Math.max(30, Math.min(160, Math.abs(b[0] - a[0]) / 2 + Math.abs(b[1] - a[1]) / 8));
  return [a, [a[0] + d, a[1]], [b[0] - d, b[1]], b];
}
const point = ([a, b, c, d], t) => [0, 1].map((k) => (1 - t) ** 3 * a[k] + 3 * (1 - t) ** 2 * t * b[k] + 3 * (1 - t) * t * t * c[k] + t ** 3 * d[k]);
const STEPS = 24;
const line = (e) => {
  const c = curve(e[0], e[1]);
  return Array.from({ length: STEPS + 1 }, (_, i) => point(c, i / STEPS));
};
const toSegment = (p, a, b) => {
  const [vx, vy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
};
/** `ends`: [[from point, to point] | null] per link. */
export function hitLink(ends, p, r = 6) {
  let best = -1;
  let min = r;
  ends.forEach((e, i) => {
    if (!e) return;
    const l = line(e);
    for (let k = 0; k < STEPS; k++) {
      const d = toSegment(p, l[k], l[k + 1]);
      if (d < min) (min = d), (best = i);
    }
  });
  return best;
}
const turn = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
export const crossed = (ends, a, b) =>
  ends.flatMap((e, i) => {
    if (!e) return [];
    const l = line(e);
    for (let k = 0; k < STEPS; k++) if (turn(a, b, l[k]) !== turn(a, b, l[k + 1]) && turn(l[k], l[k + 1], a) !== turn(l[k], l[k + 1], b)) return [i];
    return [];
  });

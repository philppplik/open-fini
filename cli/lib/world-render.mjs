// `ofini world render`: the software preview (engine/world/raster.js, approximate) written as PNG with Node's zlib,
// turntable frames, and the relay of a GPU render to a running desktop app over its MCP endpoint.
import { deflateSync } from "node:zlib";
import { rasterize } from "../../app/src/engine/world/raster.js";
import { toMeshData } from "../../app/src/engine/world/mesh/ofwm.js";
import { crc32 } from "../../app/src/core/doctor/zip.js";
import { baseMesh, bakeModifiers, sceneBounds } from "./world-model.mjs";

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return out;
}

/** An 8-bit RGBA PNG. */
export function encodePng(width, height, data) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

/** The scene with its subjects turned by `angle` degrees about the vertical axis through `center`; lights and cameras stay. */
function turned(model, sceneId, center, angle) {
  const nodes = { ...model.nodes };
  const base = { type: "group", scene: sceneId, visible: true };
  const [x, , z] = center;
  nodes.ofiniTurn = { ...base, id: "ofiniTurn", parent: null, ord: "a0", xf: { p: [x, 0, z], r: [0, angle, 0], s: [1, 1, 1], ro: "XYZ" } };
  nodes.ofiniPivot = { ...base, id: "ofiniPivot", parent: "ofiniTurn", ord: "a0", xf: { p: [-x, 0, -z], r: [0, 0, 0], s: [1, 1, 1], ro: "XYZ" } };
  for (const n of Object.values(model.nodes)) if (n.scene === sceneId && n.parent == null && n.type !== "camera" && n.type !== "light") nodes[n.id] = { ...n, parent: "ofiniPivot" };
  return { ...model, nodes };
}

/**
 * Renders the preview frames of a scene.
 * @param {object} model
 * @param {{ width, height, scene: string, camera?: string, frames?: number, background?: string|null, edges?: boolean }} o
 * @returns {Promise<{ images: Uint8Array[], triangles: number, meshes: number, warnings: string[] }>}
 */
export async function renderPreview(model, o) {
  const b = await bakeModifiers(model);
  const geometry = (node) => {
    const m = baseMesh(b.model, node);
    return m ? toMeshData(m) : null;
  };
  const bounds = sceneBounds(b.model, o.scene);
  const center = bounds ? bounds.min.map((v, i) => (v + bounds.max[i]) / 2) : [0, 0, 0];
  const frames = o.frames || 1;
  const images = [];
  let stats = { triangles: 0, meshes: 0 };
  for (let i = 0; i < frames; i++) {
    const scene = frames > 1 ? turned(b.model, o.scene, center, (360 * i) / frames) : b.model;
    const r = rasterize(scene, { width: o.width, height: o.height, scene: o.scene, camera: o.camera, geometry, edges: o.edges, ...(o.background !== undefined ? { background: o.background } : {}) });
    stats = { triangles: r.triangles, meshes: r.meshes };
    images.push(encodePng(r.width, r.height, r.data));
  }
  return { images, ...stats, warnings: b.warnings.map((w) => `${w.node}: ${w.message}`) };
}

/** Asks the running app for a GPU screenshot through its MCP endpoint ({ url, token }) → PNG bytes. */
export async function appRender(endpoint, args, fetchImpl = globalThis.fetch) {
  let sessionId = null;
  let nextId = 1;
  const post = async (message) => {
    const r = await fetchImpl(endpoint.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${endpoint.token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}) },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(`the app answered ${r.status}`);
    sessionId = r.headers.get("mcp-session-id") || sessionId;
    if (message.id === undefined) return null;
    const text = await r.text();
    const json = /event-stream/.test(r.headers.get("content-type") || "")
      ? text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5))).find((m) => m.id === message.id)
      : JSON.parse(text);
    if (!json || json.error) throw new Error(json?.error?.message || "no answer from the app");
    return json.result;
  };
  await post({ jsonrpc: "2.0", id: nextId++, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "ofini", version: "1" } } });
  await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  const result = await post({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name: "world_screenshot", arguments: args } });
  const image = result?.content?.find((c) => c.type === "image" && c.data);
  if (result?.isError || !image) throw new Error(result?.content?.find((c) => c.type === "text")?.text || "the app returned no image");
  return new Uint8Array(Buffer.from(image.data, "base64"));
}

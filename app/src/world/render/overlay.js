// The overlay pass: grid, axes, light and camera glyphs and the drawing primitives of transform gizmos
// (docs/concepts/world-studio.md §4.8). Drawn by the GPU in the same frame as the scene, after it, so overlays never lag
// the camera (no DOM). Overlay objects carry `userData.overlay = true`, so picking and captures skip them; the tools
// of T5 build their gizmos from these primitives and pick them with the same id buffer.
//
// The geometry builders are pure (no three.js; tested in Node).
//
// Public API
//   gridLines(size = 10, step = 1) → Float32Array (line segment pairs on the XZ plane, without the two axes)
//   circlePoints(radius, segments, axis = "y") → Float32Array (closed loop as segments)
//   arrowLines(length, head) → Float32Array (a shaft and a four-line head along +Y)
//   frustumLines(fov, aspect, depth) → Float32Array (a camera glyph looking down −Z)
//   createOverlay(THREE) → { scene, grid, setGrid(size, step), addGizmo(kind, color) → object,
//     glyphFor(node) → object | null, render(renderer, camera), dispose() }
export function gridLines(size = 10, step = 1) {
  const n = Math.max(1, Math.floor(size / step));
  const half = n * step;
  const out = [];
  for (let i = -n; i <= n; i++) {
    if (i === 0) continue;
    const v = i * step;
    out.push(v, 0, -half, v, 0, half, -half, 0, v, half, 0, v);
  }
  return Float32Array.from(out);
}

export function circlePoints(radius = 1, segments = 64, axis = "y") {
  const out = [];
  const pt = (a) => {
    const c = Math.cos(a) * radius;
    const s = Math.sin(a) * radius;
    return axis === "x" ? [0, c, s] : axis === "z" ? [c, s, 0] : [c, 0, s];
  };
  for (let i = 0; i < segments; i++) out.push(...pt((i / segments) * 2 * Math.PI), ...pt(((i + 1) / segments) * 2 * Math.PI));
  return Float32Array.from(out);
}

export function arrowLines(length = 1, head = 0.15) {
  const h = length - head;
  const r = head * 0.4;
  return Float32Array.from([0, 0, 0, 0, length, 0, 0, length, 0, r, h, 0, 0, length, 0, -r, h, 0, 0, length, 0, 0, h, r, 0, length, 0, 0, h, -r]);
}

export function frustumLines(fov = 40, aspect = 1.5, depth = 0.5) {
  const y = Math.tan((fov * Math.PI) / 360) * depth;
  const x = y * aspect;
  const c = [[-x, -y, -depth], [x, -y, -depth], [x, y, -depth], [-x, y, -depth]];
  const out = [];
  for (let i = 0; i < 4; i++) out.push(0, 0, 0, ...c[i], ...c[i], ...c[(i + 1) % 4]);
  out.push(-x * 0.5, y * 1.15, -depth, 0, y * 1.6, -depth, 0, y * 1.6, -depth, x * 0.5, y * 1.15, -depth); // "up" marker
  return Float32Array.from(out);
}

export function createOverlay(THREE) {
  const scene = new THREE.Scene();
  const owned = new Set();
  const lines = (data, color, opacity = 1) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(data, 3));
    const m = new THREE.LineBasicNodeMaterial({ color, transparent: opacity < 1, opacity, depthTest: false, depthWrite: false });
    m.toneMapped = false;
    const obj = new THREE.LineSegments(g, m);
    obj.userData.overlay = true;
    obj.renderOrder = 1000;
    owned.add(obj);
    return obj;
  };
  let grid = null;
  const axes = new THREE.Group();
  axes.add(lines(Float32Array.from([-1000, 0, 0, 1000, 0, 0]), 0xd04a4a, 0.8), lines(Float32Array.from([0, 0, -1000, 0, 0, 1000]), 0x4a7ad0, 0.8));
  scene.add(axes);

  const api = {
    scene,
    get grid() {
      return grid;
    },
    setGrid(size = 10, step = 1) {
      if (grid) {
        scene.remove(grid);
        grid.geometry.dispose();
        grid.material.dispose();
        owned.delete(grid);
      }
      grid = lines(gridLines(size, step), 0x808080, 0.35);
      scene.add(grid);
      return grid;
    },
    addGizmo(kind, color = 0xffffff) {
      const data = kind === "ring" ? circlePoints(1, 64, "y") : kind === "box" ? boxLines(0.1) : arrowLines(1, 0.15);
      const obj = lines(data, color);
      scene.add(obj);
      return obj;
    },
    glyphFor(node) {
      if (node?.type === "camera") return lines(frustumLines(node.cam?.fov ?? 40, 1.5, 0.4), 0x9aa0aa);
      if (node?.type === "light") return lines(node.light?.kind === "dir" || node.light?.kind === "spot" ? arrowLines(0.6, 0.12).map((v, i) => (i % 3 === 1 ? -v : v)) : circlePoints(0.12, 24, "z"), 0xffd27a);
      return null;
    },
    render(renderer, camera) {
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      try {
        renderer.render(scene, camera);
      } finally {
        renderer.autoClear = auto;
      }
    },
    dispose() {
      for (const o of owned) {
        o.geometry.dispose();
        o.material.dispose();
        o.removeFromParent();
      }
      owned.clear();
    },
  };
  api.setGrid();
  return api;
}

function boxLines(s) {
  const p = [-s, s];
  const out = [];
  for (const a of p) for (const b of p) out.push(-s, a, b, s, a, b, a, -s, b, a, s, b, a, b, -s, a, b, s);
  return Float32Array.from(out);
}

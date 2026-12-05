// GPU picking through an id buffer (docs/concepts/world-studio.md §4.8).
//
// Each visible mesh draws a flat color that encodes its index (24 bits, 0 = nothing) into a 1 × 1 render target, with
// the camera's view offset narrowed to the pixel under the pointer; the pixel is read back asynchronously (WebGPU maps
// buffers asynchronously anyway). Requests made during a frame are queued and answered together by `flush()` after
// the frame, so picking never stalls rendering. `raycast()` is the CPU fallback that also gives the hit point and
// distance (the "depth readback" of the spec), used for drops and the 3D cursor.
//
// Public API
//   encodeId(n) → [r, g, b] (bytes)      decodeId(r, g, b) → n (0 = nothing)
//   createPicker(THREE, getRenderer) → { request(x, y) → Promise<object|null>, flush(scene, camera, width, height),
//     pick(scene, camera, x, y, width, height) → Promise<object|null>, raycast(scene, camera, ndcX, ndcY), dispose() }
//   Results are three.js objects; sync.idOf(object) maps them to node ids.
export function encodeId(n) {
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function decodeId(r, g, b) {
  return (r << 16) | (g << 8) | b;
}

export function createPicker(THREE, getRenderer) {
  const target = new THREE.RenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: true });
  const materials = [];
  const queue = [];
  const materialFor = (i) => {
    if (!materials[i]) {
      const [r, g, b] = encodeId(i);
      const m = new THREE.MeshBasicNodeMaterial();
      m.color = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.LinearSRGBColorSpace);
      m.side = THREE.DoubleSide;
      m.toneMapped = false;
      materials[i] = m;
    }
    return materials[i];
  };

  async function pick(scene, camera, x, y, width, height) {
    const renderer = getRenderer();
    if (!renderer || x < 0 || y < 0 || x >= width || y >= height) return null;
    const meshes = [];
    scene.traverseVisible((o) => {
      if (o.isMesh && !o.userData.overlay) meshes.push(o);
    });
    const saved = meshes.map((m) => m.material);
    meshes.forEach((m, i) => (m.material = materialFor(i + 1)));
    const bg = scene.background;
    const env = scene.environment;
    scene.background = null;
    scene.environment = null;
    const prevTarget = renderer.getRenderTarget();
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    const view = camera.view ? { ...camera.view } : null;
    try {
      camera.setViewOffset(width, height, Math.floor(x), Math.floor(y), 1, 1);
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, camera);
    } finally {
      if (view && view.enabled) camera.setViewOffset(view.fullWidth, view.fullHeight, view.offsetX, view.offsetY, view.width, view.height);
      else camera.clearViewOffset();
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(clear, alpha);
      scene.background = bg;
      scene.environment = env;
      meshes.forEach((m, i) => (m.material = saved[i]));
    }
    const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1);
    const id = decodeId(px[0], px[1], px[2]);
    return id > 0 ? meshes[id - 1] || null : null;
  }

  return {
    request(x, y) {
      return new Promise((resolve, reject) => queue.push({ x, y, resolve, reject }));
    },
    async flush(scene, camera, width, height) {
      const batch = queue.splice(0);
      for (const r of batch) {
        try {
          r.resolve(await pick(scene, camera, r.x, r.y, width, height));
        } catch (err) {
          r.reject(err);
        }
      }
    },
    pick,
    raycast(scene, camera, ndcX, ndcY) {
      const rc = new THREE.Raycaster();
      rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      const hit = rc.intersectObject(scene, true).find((h) => h.object.isMesh && h.object.visible && !h.object.userData.overlay);
      return hit ? { object: hit.object, point: hit.point.toArray(), distance: hit.distance, face: hit.faceIndex } : null;
    },
    dispose() {
      target.dispose();
      for (const m of materials) m?.dispose();
      materials.length = 0;
    },
  };
}

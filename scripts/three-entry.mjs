// Entry of the vendored three.js bundle (app/vendor/three/three.webgpu.js, built by scripts/vendor-three.mjs).
//
// The World Studio renders through three.js's WebGPURenderer, which falls back to its WebGL 2 backend, with TSL for
// node materials (ADR 0035). One self-contained ESM file: the WebGPU build with the core classes, TSL as a namespace,
// and the few addons the render adapter (app/src/world/render/) uses. Only world/render/three.js imports it.
export * from "three/webgpu";
export * as TSL from "three/tsl";
export { default as TRAANode, traa } from "three/examples/jsm/tsl/display/TRAANode.js";
export { default as FXAANode, fxaa } from "three/examples/jsm/tsl/display/FXAANode.js";
export { CSMShadowNode } from "three/examples/jsm/csm/CSMShadowNode.js";
export { RectAreaLightTexturesLib } from "three/examples/jsm/lights/RectAreaLightTexturesLib.js";

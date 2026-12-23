// The manifold library with its WebAssembly file taken from the program instead of the disk.
import { N } from "./native.mjs";
import Module from "../../../app/vendor/manifold/manifold.js";
export default (o = {}) => Module({ wasmBinary: N.asset("manifold.wasm"), ...o });

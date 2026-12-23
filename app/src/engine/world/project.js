// The World model inside a document (doc.office, core/office.js): read once, saved in its canonical form.
import { OfficeProject } from "../../core/office.js";
import { loadModel, storeModel } from "./format.js";

/**
 * Reads the World model of a document once (older schemas migrate; a newer or invalid model opens read-only) and makes
 * saving canonical. Returns the load result ({ readOnly, newer, errors, notes }).
 */
export function ensureWorld(prj) {
  if (prj.worldInfo && !prj.model?._raw) return prj.worldInfo;
  const res = loadModel(prj.model);
  prj.model = res.model;
  prj.worldInfo = { readOnly: res.readOnly, newer: res.newer, errors: res.errors, notes: res.notes };
  prj.manifest = function manifest() {
    const live = this.model;
    this.model = storeModel(live);
    try {
      return OfficeProject.prototype.manifest.call(this);
    } finally {
      this.model = live;
    }
  };
  return prj.worldInfo;
}

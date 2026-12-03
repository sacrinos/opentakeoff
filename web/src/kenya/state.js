// What Kenya mode keeps beside the canvas's own document: which Ujenzibora
// project and take-off this is, each layer's metric parameters, the reference
// length each calibrated sheet was set against, and the image size of every
// sheet seen. The canvas never reads or writes any of it. It rides inside the
// saved version as `x_ujenzibora` and is split off again on load.
import { SIDECAR_SCHEMA } from "./documentGuard.ts";

const listeners = new Set();
const state = {
  projectId: "", setId: "", setTitle: "", projectName: "", status: "draft",
  currentVersion: null,      // { id, version_no, sha256 } of the last saved version
  baseVersionId: null,       // the version this browser's draft started from
  reviewedBy: null, reviewedAt: null,
  params: {},                // condition id → LayerParams
  calibration: {},           // sheet key → reference length in metres
  sheetDims: {},             // sheet key → { w, h }
  planFiles: {},             // file name → { id, revision_no, storage_path, sha256 }
  payload: null,             // the canvas's latest document
  api: null, store: null,    // set once the take-off is open
  dirty: false,
};

export const kenyaState = state;
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function update(patch) {
  Object.assign(state, typeof patch === "function" ? patch(state) : patch);
  for (const fn of [...listeners]) { try { fn(state); } catch { /* a listener must not break a save */ } }
}
export function setLayerParams(conditionId, patch) {
  update((s) => ({ params: { ...s.params, [conditionId]: { ...(s.params[conditionId] || {}), ...patch } }, dirty: true }));
}
export function sidecar() {
  return { schema: SIDECAR_SCHEMA, params: state.params, calibration: state.calibration, sheet_dims: state.sheetDims };
}
export function adoptSidecar(side) {
  update({
    params: side?.params && typeof side.params === "object" ? side.params : {},
    calibration: side?.calibration && typeof side.calibration === "object" ? side.calibration : {},
    sheetDims: side?.sheet_dims && typeof side.sheet_dims === "object" ? side.sheet_dims : {},
  });
}

// The few things Kenya mode needs from inside the canvas. A leaf module: it
// imports nothing and does nothing on its own. In the default build nobody
// sets these, every call site is optional-chained, and the canvas behaves as
// it always has.
export const kenyaBridge = {
  /** (sheetKey, feet) — a sheet was calibrated against this reference length. */
  onCalibrated: null,
  /** () => string[] — extra lines for the marked set's cover (version, reviewer, scales). */
  markedSetNotes: null,
  /** (tag) => condition — set by the canvas; adds a layer the way the + button does. */
  mintCondition: null,
};

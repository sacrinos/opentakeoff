// True only in the Kenya build (`vite build --mode kenya`). In every other
// build, and under the test runner, it is false and nothing it guards changes.
export const KENYA = (() => {
  try { return import.meta.env?.MODE === "kenya"; } catch { return false; }
})();

// Menu entries the Kenya build does not offer: pricing and the bid proposal
// (prices stay in Ujenzibora's BoQ), the AI surfaces, the switch back to feet,
// and the sample-plan tour and guide written for US flooring.
const HIDDEN = new Set(["estimate", "company-setup", "assistant", "connect-ai", "units", "tour", "guide"]);

/** A menu's items, less the ones this build does not offer. Other builds get the list back untouched. */
export function kenyaItems(items, kenya = KENYA) {
  return kenya ? items.filter((i) => !(i && typeof i === "object" && HIDDEN.has(i.id))) : items;
}

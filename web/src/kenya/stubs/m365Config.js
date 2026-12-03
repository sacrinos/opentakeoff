// Kenya build stand-in for lib/msgraph/config.js (PRD S4). No Microsoft 365.
export function m365Config() { return null; }
export const m365SyncConfigured = () => false;
export const m365Scope = () => "";
export const M365_ENABLED_KEY = "m365:enabled";

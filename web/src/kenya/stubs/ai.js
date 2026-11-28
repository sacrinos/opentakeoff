// Kenya build stand-in for lib/ai.js (PRD S2). There is no AI in this build:
// no settings screen, no key in browser storage, and no request. The canvas
// asks two questions of this module and gets "not configured" to both.
const off = () => null;
export function aiConfig() { return { endpoint: "", apiKey: "", model: "", provider: "", historyTurns: 0 }; }
export function isAiConfigured() { return false; }
export const saveAiConfig = off;
export const aiRequestUrl = off;
export const buildVisionRequest = off;
export const parseVisionResponse = off;
export const scaleReadPrompt = off;
export const buildChatRequest = off;
export async function visionQuery() { throw new Error("This build has no AI."); }
export const forgetStreamSupport = off;
export async function chatWithTools() { throw new Error("This build has no AI."); }

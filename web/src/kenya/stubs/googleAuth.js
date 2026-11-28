// Kenya build stand-in for lib/google/auth.js (PRD S4). No Google sign-in.
export function isGoogleConfigured() { return false; }
export function onAuthChange() { return () => {}; }
export function getUser() { return null; }
export function preloadGoogle() {}
export async function signIn() { throw new Error("This build has no Google sign-in."); }
export async function getAccessToken() { throw new Error("This build has no Google sign-in."); }
export function signOut() {}

// Kenya build stand-in for lib/google/AuthContext.jsx (PRD S4). Nobody is ever
// signed in to Google here; the canvas reads that and shows no Google surface.
const SIGNED_OUT = Object.freeze({ user: null, ready: false, signIn: async () => {}, signOut: () => {} });
export function GoogleAuthProvider({ children }) { return children; }
export function useGoogleAuth() { return SIGNED_OUT; }

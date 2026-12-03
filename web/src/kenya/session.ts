// The signed-in Ujenzibora session, read and never written.
//
// The canvas is served from the same origin as the Ujenzibora app, so the
// session that app keeps in localStorage is readable here. Nothing is passed in
// a URL or a message. This module only reads: it does not refresh the token,
// sign anyone in or out, or store anything, so it cannot disturb the app's own
// session. While the Ujenzibora tab is open it keeps the token fresh and this
// reads the new one on every request; if it has expired, saving says so.

export interface Session { accessToken: string; userId: string; email: string | null; expiresAt: number }

export class SessionExpired extends Error {
  constructor() {
    super("Your Ujenzibora sign-in has expired. Open Ujenzibora in another tab, sign in, then try again. Your work on this take-off is kept in this browser.");
    this.name = "SessionExpired";
  }
}

/** `sb-<project ref>-auth-token`: the key supabase-js keeps its session under. */
export function sessionStorageKey(supabaseUrl: string): string | null {
  try {
    const host = new URL(supabaseUrl).hostname;
    const ref = host.split(".")[0];
    return ref ? `sb-${ref}-auth-token` : null;
  } catch { return null; }
}

/** Parses what supabase-js stored. Null for anything missing, malformed or expired. */
export function parseSession(raw: string | null | undefined, nowMs: number): Session | null {
  if (!raw) return null;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return null; }
  // older supabase-js wrapped the session: { currentSession: {...} }
  const s = (v && typeof v === "object" && "currentSession" in v ? (v as { currentSession: unknown }).currentSession : v) as Record<string, unknown> | null;
  if (!s || typeof s !== "object") return null;
  const token = s.access_token;
  const user = s.user as { id?: unknown; email?: unknown } | undefined;
  const expiresAt = Number(s.expires_at) * 1000;
  if (typeof token !== "string" || token.split(".").length !== 3) return null;
  if (!user || typeof user.id !== "string") return null;
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs + 10_000) return null;
  return { accessToken: token, userId: user.id, email: typeof user.email === "string" ? user.email : null, expiresAt };
}

export function readSession(supabaseUrl: string, storage: Pick<Storage, "getItem"> | null = safeStorage()): Session | null {
  const key = sessionStorageKey(supabaseUrl);
  if (!key || !storage) return null;
  try { return parseSession(storage.getItem(key), Date.now()); } catch { return null; }
}

function safeStorage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

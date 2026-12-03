// A small client for Ujenzibora's Supabase project: PostgREST reads, the qto_*
// functions, and the two private buckets. It talks to one host, the one named
// in VITE_SUPABASE_URL, which is also the only host the deploy's CSP allows.
// The URL and the anon key are public values and come from the build
// environment; neither is in this repository.
import { readSession, SessionExpired, type Session } from "./session.ts";

export interface ApiConfig { url: string; anonKey: string }

export function apiConfig(env: Record<string, string | undefined> = (import.meta as { env?: Record<string, string | undefined> }).env ?? {}): ApiConfig | null {
  const url = String(env?.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
  const anonKey = String(env?.VITE_SUPABASE_ANON_KEY || "");
  return /^https:\/\/[a-z0-9.-]+$/i.test(url) && anonKey ? { url, anonKey } : null;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.name = "ApiError"; this.status = status; }
}

const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export function createApi(config: ApiConfig, deps: { fetch?: typeof fetch; session?: () => Session | null } = {}) {
  const doFetch = deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const session = deps.session ?? (() => readSession(config.url));

  async function call(path: string, init: RequestInit & { raw?: boolean } = {}): Promise<unknown> {
    const s = session();
    if (!s) throw new SessionExpired();
    const res = await doFetch(config.url + path, {
      ...init,
      headers: { apikey: config.anonKey, Authorization: `Bearer ${s.accessToken}`, ...(init.headers || {}) },
    });
    if (res.status === 401) throw new SessionExpired();
    if (!res.ok) {
      let message = `Request failed (${res.status})`;
      try { const body = await res.json(); message = body?.message || body?.error || message; } catch { /* no body */ }
      throw new ApiError(String(message), res.status);
    }
    if (init.raw) return res;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  return {
    session,
    /** Calls a database function. Every write in Kenya mode goes through one. */
    rpc: <T = unknown>(fn: string, args: Record<string, unknown>) =>
      call(`/rest/v1/rpc/${fn}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(args) }) as Promise<T>,
    /** Reads rows. `query` is a PostgREST query string without the leading "?". */
    select: <T = unknown>(table: string, query: string) => call(`/rest/v1/${table}?${query}`) as Promise<T[]>,
    /** Adds a file. A file already at that path is left as it is (no overwrite exists). */
    async upload(bucket: string, path: string, body: Blob, contentType: string): Promise<{ existed: boolean }> {
      try {
        await call(`/storage/v1/object/${bucket}/${encodePath(path)}`, { method: "POST", headers: { "Content-Type": contentType, "x-upsert": "false" }, body });
        return { existed: false };
      } catch (e) {
        if (e instanceof ApiError && (e.status === 409 || /exists|duplicate/i.test(e.message))) return { existed: true };
        throw e;
      }
    },
    /** Downloads through a signed URL that lasts one minute. There is no public URL. */
    async download(bucket: string, path: string): Promise<Uint8Array> {
      const signed = await call(`/storage/v1/object/sign/${bucket}/${encodePath(path)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 60 }),
      }) as { signedURL?: string; signedUrl?: string };
      const rel = signed?.signedURL || signed?.signedUrl;
      if (!rel) throw new ApiError("The file could not be opened.", 500);
      const res = await doFetch(`${config.url}/storage/v1${rel}`);
      if (!res.ok) throw new ApiError(`The file could not be downloaded (${res.status}).`, res.status);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
export type Api = ReturnType<typeof createApi>;

// Kenya mode's trust boundaries: the document guard (PRD S8, AC-19), the
// read-only session, the Supabase client and the build plugin (S1 to S4, AC-18).
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DocumentRefused, guardTakeoffDocument, schemaVersion, SIDECAR_KEY, SIDECAR_SCHEMA, splitSidecar } from "../src/kenya/documentGuard.ts";
import { parseSession, readSession, sessionStorageKey, SessionExpired } from "../src/kenya/session.ts";
import { apiConfig, createApi } from "../src/kenya/api.ts";
import { KENYA, kenyaItems } from "../src/kenya/flag.js";
import { kenyaBridge } from "../src/kenya/bridge.js";
import { parseTakeoffImport } from "../src/lib/importTakeoff.js";
import { TAKEOFF_SCHEMA } from "../src/lib/takeoffConstants.ts";
import { exportNames, kenyaHeaders, REMOVED, removedModuleSource, REPLACED, supabaseOrigin } from "../kenya/vitePlugin.mjs";
import { connectSources, FORBIDDEN } from "../kenya/checkBuild.mjs";

const doc = (over: Record<string, unknown> = {}) => ({
  schema: TAKEOFF_SCHEMA,
  conditions: [{ id: "c1", finish_tag: "Slab" }],
  shapes: [{ id: "s1", sheet_id: "A.pdf#1", condition_id: "c1", measure_role: "floor_area", verts_norm: [[0.1, 0.1], [0.4, 0.1], [0.4, 0.3], [0.1, 0.3]] }],
  sheets: [{ sheet_id: "A.pdf#1", units_per_px: 0.02 }],
  ...over,
});
const refused = (input: unknown, like: RegExp) => assert.throws(() => guardTakeoffDocument(input), (e: unknown) => e instanceof DocumentRefused && like.test((e as Error).message));

test("AC-19: a take-off of an unknown schema major version is refused, by the guard and by file import", () => {
  refused(doc({ schema: "opentakeoff.takeoff_canvas.v2" }), /version 2 of the format and this build reads version 1/);
  refused(doc({ schema: "opentakeoff.takeoff_canvas.v10" }), /version 10/);
  refused(doc({ schema: "somebody.else.v1" }), /not a take-off document/);
  refused(doc({ schema: undefined }), /not a take-off document/);
  refused([], /not a take-off document/);
  refused(null, /not a take-off document/);
  assert.deepEqual(schemaVersion(TAKEOFF_SCHEMA), { family: "opentakeoff.takeoff_canvas", major: 1 });
  // the canvas's own file import already refuses anything but the exact v1 schema
  assert.throws(() => parseTakeoffImport(JSON.stringify(doc({ schema: "opentakeoff.takeoff_canvas.v2" }))), /not a takeoff export/);
});

test("S8: a malformed take-off is refused with the reason", () => {
  refused(doc({ shapes: "many" }), /"shapes" is not a list/);
  refused(doc({ shapes: [{ id: "s1", sheet_id: "A.pdf#1", condition_id: "ghost", verts_norm: [] }] }), /layer that is not in the file/);
  refused(doc({ shapes: [{ id: "s1", sheet_id: "A.pdf#1", condition_id: "c1", verts_norm: [[0.1, Number.NaN]] }] }), /coordinates that are not on a sheet/);
  refused(doc({ shapes: [{ id: "s1", sheet_id: "A.pdf#1", condition_id: "c1", verts_norm: [[1e9, 0]] }] }), /coordinates that are not on a sheet/);
  refused(doc({ shapes: [{ id: "s1", sheet_id: "A.pdf#1", condition_id: "c1", verts_norm: "<script>" }] }), /coordinates/);
  refused(doc({ shapes: [{ sheet_id: "A.pdf#1", condition_id: "c1" }] }), /no id or no sheet/);
  refused(doc({ sheets: [{ sheet_id: "A.pdf#1", units_per_px: -1 }] }), /scale that is not a positive number/);
  refused(doc({ sheets: [{ sheet_id: "A.pdf#1", units_per_px: "Infinity" }] }), /scale/);
});

test("S8: a good take-off passes, missing lists are filled, and prototype keys are dropped", () => {
  const hostile = JSON.parse(JSON.stringify(doc()).replace('"finish_tag":"Slab"', '"finish_tag":"Slab","__proto__":{"polluted":true},"constructor":{"x":1}'));
  const out = guardTakeoffDocument(hostile);
  assert.deepEqual(out.markups, []);
  assert.deepEqual(out.stitches, []);
  const cond = (out.conditions as Record<string, unknown>[])[0];
  assert.equal(Object.prototype.hasOwnProperty.call(cond, "__proto__"), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cond, "constructor"), false);
  assert.equal(({} as { polluted?: boolean }).polluted, undefined);
});

test("the Kenya sidecar rides beside the document and is split off before the canvas sees it", () => {
  const stored = guardTakeoffDocument(doc({ [SIDECAR_KEY]: { schema: SIDECAR_SCHEMA, params: { c1: { measure: "volume", depth_m: 0.15 } } } }));
  const { canvas, sidecar } = splitSidecar(stored);
  assert.equal(SIDECAR_KEY in canvas, false);
  assert.deepEqual(sidecar.params, { c1: { measure: "volume", depth_m: 0.15 } });
  assert.deepEqual(splitSidecar(guardTakeoffDocument(doc({ [SIDECAR_KEY]: { schema: "other.v9", params: {} } }))).sidecar, {});
});

test("S8: the SVG importer refuses scripts, links, images and entities", () => {
  const src = readFileSync(new URL("../src/lib/svgImport.js", import.meta.url), "utf8");
  // The guard needs a DOMParser, which the test runner has not got. Hold its
  // rules in place by their text, so removing one fails here.
  assert.match(src, /new Set\(\["script", "image", "foreignobject", "use"\]\)/);
  assert.match(src, /toLowerCase\(\) === "href"\) return null/);
  assert.match(src, /<!ENTITY/);
  assert.match(src, /512 \* 1024/);
});

// --- session ----------------------------------------------------------------

const NOW = 1_800_000_000_000;
const session = (over: Record<string, unknown> = {}) => JSON.stringify({ access_token: "a.b.c", refresh_token: "r", expires_at: NOW / 1000 + 3600, user: { id: "u1", email: "qs@example.test" }, ...over });

test("the session is read from the key supabase-js uses, and only read", () => {
  assert.equal(sessionStorageKey("https://abcdefgh.supabase.co"), "sb-abcdefgh-auth-token");
  assert.equal(sessionStorageKey("not a url"), null);
  assert.deepEqual(parseSession(session(), NOW), { accessToken: "a.b.c", userId: "u1", email: "qs@example.test", expiresAt: NOW + 3_600_000 });
  assert.equal(parseSession(JSON.stringify({ currentSession: JSON.parse(session()) }), NOW)?.userId, "u1");
  assert.equal(parseSession(session({ expires_at: NOW / 1000 - 1 }), NOW), null, "expired");
  assert.equal(parseSession(session({ access_token: "not-a-jwt" }), NOW), null);
  assert.equal(parseSession(session({ user: null }), NOW), null);
  assert.equal(parseSession("{", NOW), null);
  assert.equal(parseSession(null, NOW), null);
  const calls: string[] = [];
  const storage = new Proxy({ getItem: (k: string) => { calls.push(`getItem:${k}`); return null; } }, {
    get(target, prop) { if (prop !== "getItem") throw new Error(`storage.${String(prop)} was used`); return target.getItem; },
  });
  assert.equal(readSession("https://abcdefgh.supabase.co", storage as never), null);
  assert.deepEqual(calls, ["getItem:sb-abcdefgh-auth-token"]);
  const src = readFileSync(new URL("../src/kenya/session.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /setItem|removeItem|refresh_token|grant_type/, "the module never writes or refreshes");
});

// --- api --------------------------------------------------------------------

test("the client needs an https address and a key, and takes both from the build environment", () => {
  assert.equal(apiConfig({}), null);
  assert.equal(apiConfig({ VITE_SUPABASE_URL: "http://plain.example", VITE_SUPABASE_ANON_KEY: "k" }), null);
  assert.equal(apiConfig({ VITE_SUPABASE_URL: "https://x.supabase.co" }), null);
  assert.deepEqual(apiConfig({ VITE_SUPABASE_URL: "https://x.supabase.co/", VITE_SUPABASE_ANON_KEY: "k" }), { url: "https://x.supabase.co", anonKey: "k" });
});

test("every request goes to the one Supabase host with the user's token, and never without one", async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  let current: ReturnType<typeof parseSession> = parseSession(session(), NOW);
  const api = createApi({ url: "https://x.supabase.co", anonKey: "anon" }, {
    session: () => current,
    fetch: (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      if (url.includes("/object/sign/") && init?.method === "POST") return reply({ signedURL: "/object/sign/qto-plans/p/plans/a.pdf?token=t" });
      if (url.includes("token=t")) return new Response(new Uint8Array([1, 2, 3]));
      if (url.endsWith("/object/qto-plans/p/plans/dup.pdf")) return reply({ message: "The resource already exists" }, 409);
      if (url.includes("denied")) return reply({ message: "You cannot measure on this project" }, 403);
      return reply({ ok: true });
    }) as never,
  });
  await api.rpc("qto_create_set", { p_project_id: "p", p_title: "Main house" });
  await api.select("qto_sets", "project_id=eq.p");
  assert.deepEqual(await api.upload("qto-plans", "p/plans/a b.pdf", new Blob(["x"]), "application/pdf"), { existed: false });
  assert.deepEqual(await api.upload("qto-plans", "p/plans/dup.pdf", new Blob(["x"]), "application/pdf"), { existed: true }, "a file already stored is left as it is");
  assert.deepEqual([...await api.download("qto-plans", "p/plans/a.pdf")], [1, 2, 3]);
  await assert.rejects(api.rpc("denied", {}), /You cannot measure on this project/);

  assert.ok(seen.every((r) => r.url.startsWith("https://x.supabase.co/")));
  const authed = seen.filter((r) => !r.url.includes("token=t"));
  assert.ok(authed.every((r) => (r.init.headers as Record<string, string>).Authorization === "Bearer a.b.c" && (r.init.headers as Record<string, string>).apikey === "anon"));
  assert.equal(seen[0].url, "https://x.supabase.co/rest/v1/rpc/qto_create_set");
  assert.equal(seen[2].url, "https://x.supabase.co/storage/v1/object/qto-plans/p/plans/a%20b.pdf");
  assert.equal((seen[2].init.headers as Record<string, string>)["x-upsert"], "false", "an upload never overwrites");
  assert.match(JSON.parse(String(seen.find((r) => r.url.includes("/object/sign/"))!.init.body)).expiresIn.toString(), /^60$/, "signed URLs last one minute");
  assert.ok(seen.every((r) => !/access_token|a\.b\.c/.test(r.url)), "the token is never in a URL");

  current = null;
  const before = seen.length;
  await assert.rejects(api.rpc("qto_create_set", {}), (e: unknown) => e instanceof SessionExpired);
  assert.equal(seen.length, before, "with no session nothing is sent");
});

// --- the build --------------------------------------------------------------

test("S1: the Kenya headers allow this origin and the one Supabase host, and nothing else", () => {
  const headers = kenyaHeaders("/takeoff/", "https://abcdefgh.supabase.co");
  assert.deepEqual(connectSources(headers), ["'self'", "https://abcdefgh.supabase.co", "data:", "blob:"]);
  assert.match(headers, /^\/takeoff\/\*$/m);
  assert.match(headers, /frame-ancestors 'none'/);
  assert.match(headers, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.doesNotMatch(headers, /google|cloudflare|gstatic|\*;| \* /);
  assert.deepEqual(connectSources(kenyaHeaders("/takeoff/", "")), ["'self'", "data:", "blob:"], "no address, no host");
  assert.equal(supabaseOrigin("https://abcdefgh.supabase.co/rest/v1"), "https://abcdefgh.supabase.co");
  assert.equal(supabaseOrigin("http://abcdefgh.supabase.co"), null, "plain http is not allowed");
  assert.equal(supabaseOrigin("javascript:alert(1)"), null);
  // upstream's own headers are untouched, and are what S1 was about
  const upstream = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  assert.ok(connectSources(upstream).includes("*"));
});

test("S2, S3, S4, S11: the modules the Kenya build swaps out all exist, and a swapped-out module keeps its exports", () => {
  for (const rel of [...REMOVED, ...Object.keys(REPLACED), ...Object.values(REPLACED) as string[]]) {
    assert.doesNotThrow(() => readFileSync(new URL(`../src/${rel}`, import.meta.url)), `src/${rel}`);
  }
  for (const must of ["components/AiSettings.jsx", "components/AgentChat.jsx", "components/AssistantWindow.jsx", "lib/contribute.js", "lib/google/drive.js", "lib/msgraph/auth.js", "lib/cloudStore.js", "components/EstimatePanel.jsx", "components/BidProposalDialog.jsx"]) {
    assert.ok(REMOVED.includes(must), must);
  }
  assert.equal(REPLACED["lib/ai.js"], "kenya/stubs/ai.js");
  assert.deepEqual(exportNames("export function a() {}\nexport const b = 1;\nexport async function c() {}\nexport { d, e as f };\nexport default function G() {}"), { names: ["a", "b", "c", "d", "f"], hasDefault: true });
  const contribute = removedModuleSource(readFileSync(new URL("../src/lib/contribute.js", import.meta.url), "utf8"), "lib/contribute.js");
  assert.match(contribute, /export const sendContribution = nothing;/);
  assert.doesNotMatch(contribute, /fetch\(|localStorage|http/i);
  // each stand-in exports every name of the module it stands in for
  for (const [from, to] of Object.entries(REPLACED) as [string, string][]) {
    if (to.endsWith("KenyaReportPanel.jsx")) continue;
    const real = exportNames(readFileSync(new URL(`../src/${from}`, import.meta.url), "utf8"));
    const stand = exportNames(readFileSync(new URL(`../src/${to}`, import.meta.url), "utf8"));
    for (const name of real.names) assert.ok(stand.names.includes(name), `${to} lacks ${name}`);
  }
  const ai = readFileSync(new URL("../src/kenya/stubs/ai.js", import.meta.url), "utf8");
  assert.doesNotMatch(ai, /localStorage|fetch\(|opentakeoff_ai/);
});

test("the build checker names the storage keys and hosts that must not ship", () => {
  const needles = (FORBIDDEN as [string, string][]).map(([n]) => n);
  for (const n of ["opentakeoff_ai_key", "opentakeoff_contribute_endpoint", "accounts.google.com", "login.microsoftonline.com", "cloudflareinsights"]) assert.ok(needles.includes(n), n);
});

test("outside the Kenya build the flag is off, menus are untouched and the bridge is empty", () => {
  assert.equal(KENYA, false);
  const items = [{ id: "estimate" }, { id: "report" }, "divider", { id: "connect-ai" }];
  assert.equal(kenyaItems(items), items, "the same list, not a copy");
  assert.deepEqual(kenyaItems(items, true), [{ id: "report" }, "divider"]);
  assert.deepEqual([kenyaBridge.onCalibrated, kenyaBridge.markedSetNotes], [null, null]);
});

test("AC-17: the Kenya screens say neither 'free' nor 'real-time'", () => {
  for (const file of ["KenyaReportPanel.jsx", "main.jsx", "legal.jsx", "metric.ts", "session.ts", "documentGuard.ts", "supabaseStore.js", "api.ts"]) {
    const text = readFileSync(new URL(`../src/kenya/${file}`, import.meta.url), "utf8").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(text, /\bfree\b/i, file);
    assert.doesNotMatch(text, /real-?time/i, file);
    assert.doesNotMatch(text, /["'`][^"'`\n]*\b(SF|LF|SY)\b[^"'`\n]*["'`]/, `${file} shows an imperial unit`);
  }
});

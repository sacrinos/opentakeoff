// The Kenya build (`npm run build:kenya`): the same canvas, hosted beside the
// Ujenzibora app at /takeoff/, with its data in Ujenzibora's Supabase project.
//
// What this plugin does, and only when the build mode is "kenya":
//   1. Swaps modules. The AI settings and agent chat, the Contribute upload,
//      Google and Microsoft sign-in and sync, on-device OCR and voice, and the
//      pricing and bid-proposal panels are replaced by inert stand-ins, so
//      their code, their storage keys and their network calls are not in the
//      bundle at all. The report panel becomes the Kenya panel.
//   2. Writes its own index.html (no analytics beacon, no marketing copy).
//   3. Writes the deploy headers, with connect-src held to this origin and the
//      one Supabase host named in VITE_SUPABASE_URL.
//
// The default build does not load this file's behaviour: every hook returns
// early unless `enabled` is true.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = resolve(WEB, "src");
const at = (p) => resolve(SRC, p);

/** Modules replaced by a hand-written stand-in that keeps the canvas working. */
export const REPLACED = {
  "lib/ai.js": "kenya/stubs/ai.js",
  "lib/google/auth.js": "kenya/stubs/googleAuth.js",
  "lib/google/AuthContext.jsx": "kenya/stubs/googleAuthContext.jsx",
  "lib/msgraph/config.js": "kenya/stubs/m365Config.js",
  "components/ReportPanel.jsx": "kenya/KenyaReportPanel.jsx",
};

/** Modules replaced by an empty stand-in: every export is there and does nothing. */
export const REMOVED = [
  // S2 — AI settings, agent chat, assistant
  "components/AiSettings.jsx", "components/AgentChat.jsx", "components/AssistantWindow.jsx", "components/ConnectAI.jsx",
  // S3 — Contribute upload
  "lib/contribute.js",
  // S4 — Google Drive and Microsoft 365 sign-in and sync
  "components/AccountChip.jsx", "components/AuthChip.jsx", "components/PresenceChip.jsx", "components/ProjectHome.jsx",
  "lib/google/drive.js", "lib/google/snapshotSync.js", "lib/google/snapshotSyncAdapter.js",
  "lib/msgraph/auth.js", "lib/msgraph/composite.js", "lib/msgraph/errors.js", "lib/msgraph/graphDrive.js",
  "lib/cloudStore.js", "lib/sync/composite.js", "lib/sync/merge.js", "lib/sync/presence.js", "lib/sync/provider.js",
  "lib/sync/syncStore.js", "lib/sync/workspaceComposite.js",
  // S11 — on-device OCR, voice and the door detector (onnxruntime, transformers, paddle)
  "lib/stt/transformersJs.ts",
  // PRD 3.7 — pricing stays in Ujenzibora's BoQ; no third pricing engine
  "components/EstimatePanel.jsx", "components/BidProposalDialog.jsx",
  // English only
  "lib/i18n/ru.js",
];

const AUTO = "\0kenya-removed:";

/** The modules that start the OCR, voice and door-detector workers (S11). */
const WORKER_CLIENTS = new Set(["lib/ocr/client.ts", "lib/voiceRecognizerClient.ts", "lib/doorDetect/client.ts"].map(at));

/** The names a module exports, read from its source. */
export function exportNames(code) {
  const names = new Set();
  let hasDefault = false;
  for (const m of code.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of code.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name === "default") hasDefault = true;
      else if (name) names.add(name);
    }
  }
  if (/^export\s+default\b/m.test(code)) hasDefault = true;
  return { names: [...names], hasDefault };
}

export function removedModuleSource(code, label) {
  const { names, hasDefault } = exportNames(code);
  return [
    `// Kenya build: ${label} is not part of this build.`,
    "const nothing = () => null;",
    ...names.map((n) => `export const ${n} = nothing;`),
    hasDefault ? "export default nothing;" : "",
  ].join("\n");
}

/** The origin of the Supabase project, or null when the value is not an https URL. */
export function supabaseOrigin(url) {
  try {
    const u = new URL(String(url || ""));
    return u.protocol === "https:" && u.hostname ? u.origin : null;
  } catch { return null; }
}

/**
 * The deploy headers for the Kenya build (PRD S1). connect-src is this origin
 * and the one Supabase host, nothing else. No analytics or sign-in origin is in
 * script-src. frame-ancestors stays 'none': the canvas opens in its own tab.
 */
export function kenyaHeaders(base, supabaseUrl) {
  const origin = supabaseOrigin(supabaseUrl);
  const connect = ["'self'", origin, "data:", "blob:"].filter(Boolean).join(" ");
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    `connect-src ${connect}`,
    "worker-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
  return [
    "# Written by web/kenya/vitePlugin.mjs. Do not edit by hand.",
    `${base}*`,
    `  Content-Security-Policy: ${csp}`,
    "  X-Frame-Options: DENY",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: strict-origin-when-cross-origin",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()",
    "  Strict-Transport-Security: max-age=31536000",
    "",
  ].join("\n");
}

const INDEX_HTML = (base) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="robots" content="noindex, nofollow" />
    <link rel="icon" type="image/svg+xml" href="${base}favicon.svg" />
    <title>Take-off — Ujenzibora</title>
    <meta name="theme-color" content="#f4efe3" />
    <script src="${base}theme-init.js"></script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/kenya/main.jsx"></script>
  </body>
</html>
`;

/** Files of the public folder that belong to upstream's own site, not to ours. */
const NOT_OURS = ["llms.txt", "og-card.png", "robots.txt", "sitemap.xml", "googlec4381fb3b0fbe628.html", "legal.css", "privacy", "terms", "demo", "models"];

export function kenyaBuild({ enabled, base, supabaseUrl, outDir }) {
  const replaced = new Map(Object.entries(REPLACED).map(([from, to]) => [at(from), at(to)]));
  const removed = new Set(REMOVED.map(at));
  return {
    name: "kenya-build",
    enforce: "pre",
    resolveId(source, importer) {
      if (!enabled || !importer || !source.startsWith(".")) return null;
      const clean = source.split("?")[0];
      const query = source.slice(clean.length);
      const target = resolve(dirname(importer.split("?")[0]), clean);
      if (importer.startsWith(AUTO)) return null;
      if (replaced.has(target)) {
        const to = replaced.get(target);
        // the stand-in may import the module it stands in for
        return importer.split("?")[0] === to ? null : to;
      }
      if (removed.has(target)) return AUTO + target + query;
      return null;
    },
    load(id) {
      if (!enabled || !id.startsWith(AUTO)) return null;
      const file = id.slice(AUTO.length).split("?")[0];
      return removedModuleSource(readFileSync(file, "utf8"), file.slice(SRC.length + 1));
    },
    // A worker named by `new URL("…worker.ts", import.meta.url)` is not an
    // import, so it is re-pointed in the three clients that start one.
    transform(code, id) {
      if (!enabled) return null;
      const file = id.split("?")[0];
      // No request leaves for a font host: the build falls back to the fonts
      // tokens.css already names after the web ones.
      if (file === at("styles/tokens.css")) {
        const out = code.replace(/@import url\(['"]https:\/\/fonts\.googleapis\.com[^)]*\);?\s*/g, "");
        if (out === code) this.error("kenya build: the web font import was not found in tokens.css");
        return { code: out, map: null };
      }
      if (!WORKER_CLIENTS.has(file)) return null;
      const off = relative(dirname(file), at("kenya/stubs/offWorker.js")).split("\\").join("/");
      const out = code.replace(/new URL\("(?:\.\.\/)+(?:ocr|stt|doorDetect)\.worker\.ts"/g, `new URL("${off}"`);
      if (out === code) this.error(`kenya build: no worker found to switch off in ${file}`);
      return { code: out, map: null };
    },
    transformIndexHtml: {
      order: "pre",
      handler(html) { return enabled ? INDEX_HTML(base) : html; },
    },
    closeBundle() {
      if (!enabled) return;
      const out = resolve(WEB, outDir);
      if (!existsSync(out)) return;
      for (const name of NOT_OURS) rmSync(resolve(out, name), { recursive: true, force: true });
      writeFileSync(resolve(out, "_headers"), kenyaHeaders(base, supabaseUrl));
    },
  };
}

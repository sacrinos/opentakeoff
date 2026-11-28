// Checks the Kenya build's output (PRD S1 to S4, S11, AC-17, AC-18). Run by
// `npm run build:kenya` after the build, and by test/kenyaBuild.test.ts when a
// build is present. Exits 1 and names each finding.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Text that must not be anywhere in the shipped files, and what it would mean. */
export const FORBIDDEN = [
  ["opentakeoff_ai_key", "S2: the AI key's storage name"],
  ["opentakeoff_ai_endpoint", "S2: the AI endpoint's storage name"],
  ["opentakeoff_contribute_endpoint", "S3: the Contribute endpoint's storage name"],
  ["VITE_CONTRIBUTE_ENDPOINT", "S3: the Contribute build setting"],
  ["opentakeoff.contribution", "S3: the Contribute payload"],
  ["accounts.google.com", "S4: Google sign-in"],
  ["googleapis.com", "S4: Google Drive"],
  ["login.microsoftonline.com", "S4: Microsoft sign-in"],
  ["graph.microsoft.com", "S4: Microsoft Graph"],
  ["@azure/msal", "S4/S11: the Microsoft sign-in library"],
  ["PublicClientApplication", "S4/S11: the Microsoft sign-in library"],
  ["gstatic.com", "S1: a font host"],
  ["cloudflareinsights", "S1: the analytics beacon"],
  ["huggingface", "S11: model downloads"],
  ["onnxruntime", "S11: the on-device model runtime"],
];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** The connect-src sources in a _headers file's CSP. */
export function connectSources(headers) {
  const policy = /^\s*Content-Security-Policy:(.*)$/m.exec(headers);
  const m = /connect-src ([^;\n]+)/.exec(policy ? policy[1] : "");
  return m ? m[1].trim().split(/\s+/) : [];
}

export function checkBuild(dist = resolve(WEB, "dist-kenya")) {
  const findings = [];
  if (!existsSync(dist)) return { findings: [`no build at ${dist}`], files: 0 };
  const files = walk(dist);
  for (const file of files) {
    const rel = file.slice(dist.length + 1);
    if (/\.wasm$/.test(rel) && statSync(file).size > 8 * 1024 * 1024) findings.push(`${rel}: a model runtime is in the build (S11)`);
    if (/^(models|demo|privacy|terms)\//.test(rel)) findings.push(`${rel}: an upstream site file is in the build`);
    if (!/\.(js|mjs|css|html|json|txt|svg)$/.test(rel) && rel !== "_headers") continue;
    const text = readFileSync(file, "utf8");
    for (const [needle, why] of FORBIDDEN) {
      if (text.toLowerCase().includes(needle.toLowerCase())) findings.push(`${rel}: contains "${needle}" (${why})`);
    }
  }
  const headersPath = join(dist, "_headers");
  if (!existsSync(headersPath)) findings.push("_headers is missing (S1)");
  else {
    const headers = readFileSync(headersPath, "utf8");
    const sources = connectSources(headers);
    const hosts = sources.filter((s) => /^https?:/.test(s));
    if (sources.includes("*")) findings.push("_headers: connect-src is open (S1)");
    if (!sources.includes("'self'")) findings.push("_headers: connect-src lacks 'self' (S1)");
    if (hosts.length !== 1) findings.push(`_headers: connect-src must name exactly one host, the Supabase project; it names ${hosts.length} (S1)`);
    if (!/frame-ancestors 'none'/.test(headers)) findings.push("_headers: frame-ancestors is not 'none' (S1)");
    if (/script-src[^;]*https?:/.test(headers)) findings.push("_headers: script-src allows a remote origin (S1)");
    if (/unsafe-eval'/.test(headers.replace(/'wasm-unsafe-eval'/g, ""))) findings.push("_headers: script-src allows eval (S1)");
  }
  const index = existsSync(join(dist, "index.html")) ? readFileSync(join(dist, "index.html"), "utf8") : "";
  if (!index) findings.push("index.html is missing");
  if (/<script[^>]+src="https?:/.test(index)) findings.push("index.html loads a remote script (S1)");
  // AC-17: the page a person lands on says neither word.
  if (/\bfree\b/i.test(index) || /real-?time/i.test(index)) findings.push('index.html says "free" or "real-time" (AC-17)');
  return { findings, files: files.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { findings, files } = checkBuild(process.argv[2] ? resolve(process.argv[2]) : undefined);
  if (findings.length) {
    console.error(`Kenya build check failed (${findings.length}):`);
    for (const f of findings) console.error(`- ${f}`);
    process.exit(1);
  }
  console.log(`Kenya build check passed (${files} files).`);
}

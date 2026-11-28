// Browser smoke test of the Kenya build. Serves dist-kenya at /takeoff/ with
// the build's own _headers (so its CSP is enforced), answers the Supabase host
// from an in-memory mock, and walks: start a take-off, add a plan, open the
// Kenya panel. It needs a Chromium that Playwright can launch; it is not part
// of `npm test`.
//
//   VITE_SUPABASE_URL=https://mock-project.supabase.co VITE_SUPABASE_ANON_KEY=anon npm run build:kenya
//   node kenya/smoke/run.mjs [screenshot-dir]
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const DIST = join(WEB, "dist-kenya");
const SHOTS = resolve(process.argv[2] || join(WEB, "kenya/smoke/out"));
const SUPABASE = "https://mock-project.supabase.co";
const PROJECT = "10000000-0000-4000-8000-000000000001";
const SET = "20000000-0000-4000-8000-000000000001";
const USER = "30000000-0000-4000-8000-000000000001";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".ttf": "font/ttf", ".json": "application/json" };

// The build's own header block, applied to every /takeoff/ response.
const headerLines = readFileSync(join(DIST, "_headers"), "utf8").split("\n").filter((l) => /^\s+\S+:/.test(l))
  .map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })
  .filter(([k]) => k !== "Strict-Transport-Security")
  .map(([k, v]) => [k, v.replace("; upgrade-insecure-requests", "")]);

const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (!path.startsWith("/takeoff/")) { res.writeHead(200, { "Content-Type": "text/html" }); return res.end("<h1>Ujenzibora (stand-in)</h1>"); }
  let file = join(DIST, path.slice("/takeoff/".length));
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html");
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", ...Object.fromEntries(headerLines) });
  res.end(readFileSync(file));
});

/** A one-page A3 plan at 1:100: a 5 m x 4 m room, a 10 m reference line, and the scale note. */
async function planPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([1190.55, 841.89]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const mm = 72 / 25.4;
  page.drawRectangle({ x: 200, y: 400, width: 50 * mm, height: 40 * mm, borderColor: rgb(0, 0, 0), borderWidth: 1.2 });
  page.drawLine({ start: { x: 200, y: 300 }, end: { x: 200 + 100 * mm, y: 300 }, thickness: 1, color: rgb(0, 0, 0) });
  page.drawText("10 000", { x: 320, y: 306, size: 9, font });
  page.drawText("GROUND FLOOR PLAN", { x: 200, y: 560, size: 14, font });
  page.drawText("SCALE 1:100", { x: 900, y: 80, size: 11, font });
  page.drawText("A-101", { x: 1080, y: 60, size: 16, font });
  return Buffer.from(await doc.save());
}

const db = { sets: [], versions: [], planFiles: [], objects: new Map(), rpc: [], sheets: [] };
const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });

async function mock(route) {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
  if (!/^Bearer a\.b\.c$/.test(req.headers().authorization || "") && !url.pathname.includes("/object/sign/")) {
    if (!url.searchParams.has("token")) return json(route, { message: "no session" }, 401);
  }
  const p = url.pathname;
  if (p === "/rest/v1/projects") return json(route, [{ id: PROJECT, name: "UJ-KIMUKA" }]);
  if (p === "/rest/v1/qto_sets") return json(route, db.sets);
  if (p === "/rest/v1/qto_versions") return json(route, db.versions);
  if (p === "/rest/v1/qto_plan_files") return json(route, db.planFiles);
  if (p === "/rest/v1/qto_presets") return json(route, [{ id: "p1", name: "Ground floor slab", boq_section_id: 3, measure: "volume", unit: "m3", default_depth_m: 0.15, aaqs_ref: "In-situ Concrete Clause 8", aaqs_ref_confirmed: false }]);
  if (p === "/rest/v1/boq_items") return json(route, [{ id: "b1", section: 3, item_no: "A", description: "Site clearance", unit: "Sm", quantity: 195, is_invoiced: false }]);
  if (/^\/rest\/v1\/qto_(conditions|boq_links|apply_log)$/.test(p)) return json(route, []);
  if (p.startsWith("/rest/v1/rpc/")) {
    const fn = p.split("/").pop();
    const args = req.postDataJSON();
    db.rpc.push({ fn, args });
    if (fn === "qto_create_set") { db.sets.push({ id: SET, title: args.p_title, status: "draft", current_version_id: null, reviewed_by: null, reviewed_at: null, updated_at: new Date().toISOString() }); return json(route, SET); }
    if (fn === "qto_register_plan_file") {
      const row = { id: "f1", file_name: args.p_file_name, storage_path: args.p_storage_path, sha256: args.p_sha256, revision_no: 1, created_at: new Date().toISOString() };
      db.planFiles = [row];
      return json(route, { id: "f1", revision_no: 1, storage_path: args.p_storage_path, repeat: false });
    }
    if (fn === "qto_set_sheet_scale") { db.sheets.push(args); return json(route, "s1"); }
    if (fn === "qto_save_version") { db.versions = [{ id: "v1", version_no: 1, sha256: args.p_sha256, storage_path: args.p_storage_path }]; db.sets[0].status = "measured"; db.sets[0].current_version_id = "v1"; return json(route, { id: "v1", version_no: 1, lines: args.p_measurements.length, repeat: false }); }
    return json(route, null);
  }
  const up = /^\/storage\/v1\/object\/(qto-plans|qto-versions)\/(.+)$/.exec(p);
  if (up && req.method() === "POST") { db.objects.set(`${up[1]}/${decodeURIComponent(up[2])}`, req.postDataBuffer()); return json(route, { Key: up[2] }); }
  const sign = /^\/storage\/v1\/object\/sign\/(qto-plans|qto-versions)\/(.+)$/.exec(p);
  if (sign && req.method() === "POST") return json(route, { signedURL: `/object/sign/${sign[1]}/${sign[2]}?token=t` });
  if (sign && req.method() === "GET") {
    const body = db.objects.get(`${sign[1]}/${decodeURIComponent(sign[2])}`);
    return body ? route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "access-control-allow-origin": "*" }, body }) : json(route, { message: "not found" }, 404);
  }
  return json(route, { message: `unmocked ${req.method()} ${p}` }, 500);
}

const findings = [];
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) findings.push(what); };

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;
mkdirSync(SHOTS, { recursive: true });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route(`${SUPABASE}/**`, mock);
  const page = await context.newPage();
  const errors = [];
  const offOrigin = new Set();
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => { const o = new URL(r.url()).origin; if (o !== origin && o !== SUPABASE && !r.url().startsWith("data:") && !r.url().startsWith("blob:")) offOrigin.add(o); });

  // 1. No session: the page asks for a sign-in and calls nothing.
  await page.goto(`${origin}/takeoff/?project=${PROJECT}`);
  await page.getByText("Sign in to Ujenzibora first").waitFor({ timeout: 15000 });
  check(true, "with no session the page asks for a sign-in");
  check(db.rpc.length === 0, "with no session no database function is called");

  // 2. A session the Ujenzibora app left in localStorage.
  await page.evaluate(({ user }) => localStorage.setItem("sb-mock-project-auth-token", JSON.stringify({
    access_token: "a.b.c", refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user, email: "qs@example.test" },
  })), { user: USER });
  await page.reload();
  await page.getByText("No take-off on this project yet").waitFor({ timeout: 15000 });
  await page.getByLabel("Title of the new take-off").fill("Main house");
  await page.getByRole("button", { name: "Start take-off" }).click();
  await page.waitForURL(/set=/, { timeout: 15000 });
  check(!/token|access/.test(page.url()), "no token is in the URL");
  check(db.rpc.some((c) => c.fn === "qto_create_set" && c.args.p_title === "Main house"), "the take-off is started through qto_create_set");

  // 3. The canvas mounts on an empty plan set.
  await page.locator('input[type="file"]').first().waitFor({ state: "attached", timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(SHOTS, "1-empty.png") });
  const home = await page.locator("body").innerText();
  check(/Kentucky/.test(home), "the OpenTakeoff attribution is on the opening screen");
  check(!/Connect your AI|Sign in with Google|Estimate/i.test(home), "no AI, Google or pricing entry on the opening screen");

  // 4. Add a plan. It goes to the private bucket and is registered.
  await page.locator('input[type="file"]').first().setInputFiles({ name: "A-101.pdf", mimeType: "application/pdf", buffer: await planPdf() });
  await page.waitForFunction(() => true, null, { timeout: 1000 });
  for (let i = 0; i < 60 && !db.rpc.some((c) => c.fn === "qto_register_plan_file"); i++) await page.waitForTimeout(250);
  const reg = db.rpc.find((c) => c.fn === "qto_register_plan_file");
  check(!!reg, "the plan is registered through qto_register_plan_file");
  check(!!reg && reg.args.p_storage_path === `${PROJECT}/plans/${reg.args.p_sha256}.pdf`, "the plan is stored under its project, at its own hash");
  check([...db.objects.keys()].some((k) => k.startsWith(`qto-plans/${PROJECT}/plans/`)), "the plan bytes went to the qto-plans bucket");
  await page.waitForTimeout(4000);
  await page.screenshot({ path: join(SHOTS, "2-plan-added.png") });

  // 5. Accept the drawn 1:100 note, trace the 5 m x 4 m room, and read it in the Kenya panel.
  await page.getByText("Set scale").first().click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SHOTS, "3-scale-menu.png") });
  const note = page.getByText(/1:100/).first();
  check(await note.count() > 0, "the scale menu offers the 1:100 note drawn on the sheet");
  await note.click();
  await page.waitForTimeout(800);
  await page.keyboard.press("Escape");
  await page.keyboard.press("r");
  // The sheet is fitted into the stage. Its corners on screen come from the two
  // points of the drawn room, found by where the page image sits.
  const box = await page.evaluate(() => {
    const c = [...document.querySelectorAll("canvas")].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 600).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return c ? { x: c.x, y: c.y, w: c.width, h: c.height } : null;
  });
  const PAGE = { w: 1190.55, h: 841.89 }, MM = 72 / 25.4;
  const at = (xPt, yPtFromBottom) => [box.x + (xPt / PAGE.w) * box.w, box.y + ((PAGE.h - yPtFromBottom) / PAGE.h) * box.h];
  const [x1, y1] = at(200, 400 + 40 * MM), [x2, y2] = at(200 + 50 * MM, 400);
  await page.mouse.move(x1, y1); await page.mouse.down(); await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 6 }); await page.mouse.move(x2, y2, { steps: 6 }); await page.mouse.up();
  await page.waitForTimeout(700);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  await page.screenshot({ path: join(SHOTS, "4-traced.png") });
  await page.locator('[data-tour="report"]').first().click();
  await page.getByRole("dialog", { name: "Take-off quantities" }).waitFor({ timeout: 10000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, "5-kenya-panel.png"), fullPage: true });
  const panel = await page.getByRole("dialog", { name: "Take-off quantities" }).innerText();
  const m2 = /([\d.,]+) m²/.exec(panel);
  const area = m2 ? Number(m2[1].replace(/,/g, "")) : NaN;
  check(Math.abs(area - 20) / 20 < 0.02, `the traced 5 m x 4 m room reads ${m2 ? m2[0] : "nothing"} (within 2% of 20.00 m²)`);
  check(/Built on OpenTakeoff, an open project by Kentucky AI/.test(panel), "the Kenya panel carries the attribution and the source link");
  if (!(await page.getByRole("button", { name: "Save version" }).isDisabled())) {
    await page.getByRole("button", { name: "Save version" }).click();
    for (let i = 0; i < 40 && !db.rpc.some((c) => c.fn === "qto_save_version"); i++) await page.waitForTimeout(250);
  }
  const saved = db.rpc.find((c) => c.fn === "qto_save_version");
  check(!!saved, "Save version calls qto_save_version");
  if (saved) {
    const l = saved.args.p_measurements[0];
    check(saved.args.p_measurements.length === 1 && l.kind === "area" && Math.abs(l.qty - 20) < 0.4, `one area line was sent: ${l?.working_text} = ${l?.qty}`);
    check(saved.args.p_storage_path === `${PROJECT}/versions/${SET}/${saved.args.p_sha256}.json`, "the version is stored under its project and take-off, at its own hash");
    const sc = db.sheets[0];
    check(!!sc && sc.p_scale_source === "note" && sc.p_scale_ratio === 100, `the sheet scale was recorded as the 1:100 note (${sc?.p_scale_source} ${sc?.p_scale_ratio})`);
    const doc = JSON.parse(Buffer.from(db.objects.get(`qto-versions/${saved.args.p_storage_path}`)).toString("utf8"));
    check(doc.schema === "opentakeoff.takeoff_canvas.v1" && doc.units === "metric" && !!doc.x_ujenzibora, "the stored version is a v1 take-off in metric with the Kenya sidecar");
  }
  await page.screenshot({ path: join(SHOTS, "6-saved.png"), fullPage: true });

  const text = await page.locator("body").innerText();
  check(!/\b(SF|LF|SY)\b/.test(text), "no SF, LF or SY on screen");
  check(!/\bfree\b|real-?time/i.test(text), 'the screen says neither "free" nor "real-time"');
  check(offOrigin.size === 0, `no request left for another origin${offOrigin.size ? ` (${[...offOrigin].join(", ")})` : ""}`);
  const csp = errors.filter((e) => /Content Security Policy/i.test(e));
  check(csp.length === 0, `nothing was blocked by the Content-Security-Policy${csp.length ? `: ${csp[0]}` : ""}`);
  const other = errors.filter((e) => !/Content Security Policy/i.test(e));
  check(other.length === 0, `no console error${other.length ? `: ${other.slice(0, 3).join(" | ")}` : ""}`);
} finally {
  await browser.close();
  server.close();
}
console.log(findings.length ? `\nSmoke test failed: ${findings.length}` : "\nSmoke test passed.");
process.exit(findings.length ? 1 : 0);

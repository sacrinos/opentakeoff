// Every take-off document is checked here before the canvas sees it (PRD S8),
// whether it came from storage or from a file. A document that is not a v1
// take-off is refused. One that is, is checked for shape: lists are lists,
// coordinates are finite numbers near the sheet, and nothing is absurdly large.
// Pure, and tested in test/kenyaGuard.test.ts.
import { TAKEOFF_SCHEMA } from "../lib/takeoffConstants.ts";

export const SIDECAR_KEY = "x_ujenzibora";
export const SIDECAR_SCHEMA = "ujenzibora.takeoff_sidecar.v1";

const LISTS = ["conditions", "shapes", "markups", "sheets", "sheet_group", "last_group", "sheet_tabs", "rules", "approvals", "stitches"] as const;
const MAX_SHAPES = 50_000;
const MAX_VERTS = 20_000;
const BANNED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export class DocumentRefused extends Error {
  constructor(reason: string) { super(`This take-off file was refused: ${reason}`); this.name = "DocumentRefused"; }
}

/** `opentakeoff.takeoff_canvas.v1` → { family, major: 1 }; null when it is not that shape. */
export function schemaVersion(schema: unknown): { family: string; major: number } | null {
  const m = typeof schema === "string" ? /^([a-z0-9_.-]+)\.v(\d+)$/i.exec(schema) : null;
  return m ? { family: m[1], major: Number(m[2]) } : null;
}

function scrub(value: unknown, depth: number): unknown {
  if (depth > 40) throw new DocumentRefused("it is nested too deeply.");
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (BANNED_KEYS.has(k)) continue;
      out[k] = scrub(v, depth + 1);
    }
    return out;
  }
  return value;
}

const isPoint = (p: unknown): boolean =>
  Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 8 && Math.abs(p[1]) <= 8;

/** Returns a clean copy, or throws DocumentRefused with the reason. */
export function guardTakeoffDocument(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new DocumentRefused("it is not a take-off document.");
  const want = schemaVersion(TAKEOFF_SCHEMA)!;
  const got = schemaVersion((input as { schema?: unknown }).schema);
  if (!got || got.family !== want.family) throw new DocumentRefused("it is not a take-off document.");
  if (got.major !== want.major) throw new DocumentRefused(`it is version ${got.major} of the format and this build reads version ${want.major}.`);

  const doc = scrub(input, 0) as Record<string, unknown>;
  for (const key of LISTS) {
    if (doc[key] === undefined) doc[key] = [];
    if (!Array.isArray(doc[key])) throw new DocumentRefused(`"${key}" is not a list.`);
  }
  const shapes = doc.shapes as Record<string, unknown>[];
  if (shapes.length > MAX_SHAPES) throw new DocumentRefused("it holds more shapes than a plan set can.");
  const ids = new Set((doc.conditions as { id?: unknown }[]).map((c) => c?.id));
  for (const s of shapes) {
    if (!s || typeof s !== "object" || typeof s.id !== "string" || typeof s.sheet_id !== "string") throw new DocumentRefused("a shape has no id or no sheet.");
    if (typeof s.condition_id !== "string" || !ids.has(s.condition_id)) throw new DocumentRefused(`shape ${s.id} belongs to a layer that is not in the file.`);
    const rings = [s.verts_norm, ...(Array.isArray(s.verts_norm_holes) ? s.verts_norm_holes : [])];
    for (const ring of rings) {
      if (ring === undefined) continue;
      if (!Array.isArray(ring) || ring.length > MAX_VERTS || !ring.every(isPoint)) throw new DocumentRefused(`shape ${s.id} has coordinates that are not on a sheet.`);
    }
  }
  for (const sh of doc.sheets as Record<string, unknown>[]) {
    if (!sh || typeof sh.sheet_id !== "string" || !(Number(sh.units_per_px) > 0) || !Number.isFinite(Number(sh.units_per_px))) {
      throw new DocumentRefused("a sheet has a scale that is not a positive number.");
    }
  }
  return doc;
}

/** Splits a stored version into what the canvas reads and what Kenya mode keeps beside it. */
export function splitSidecar(doc: Record<string, unknown>): { canvas: Record<string, unknown>; sidecar: Record<string, unknown> } {
  const { [SIDECAR_KEY]: raw, ...canvas } = doc;
  const side = raw && typeof raw === "object" && !Array.isArray(raw) && (raw as { schema?: unknown }).schema === SIDECAR_SCHEMA ? (raw as Record<string, unknown>) : {};
  return { canvas, sidecar: side };
}

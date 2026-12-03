// Kenya mode: measured quantities in metres, at full precision.
//
// The canvas works in feet and stores each shape's quantity rounded to 0.01 SF
// or 0.01 LF. That is right for US flooring and wrong for a metric bill: a
// 50 mm blinding loses its third decimal before it is ever converted. This
// module does not read those stored figures. It goes back to each shape's
// geometry and the sheet's scale, works in metres, and rounds once, to four
// places, when the line is written. The imperial path is not touched.
//
// Pure: no DOM, no storage, no network. Everything here is tested in
// test/kenyaMetric.test.ts.

export const M_PER_FT = 0.3048;

export type Measure = "linear" | "area" | "volume" | "surface" | "count";
export type MeasuredUnit = "m" | "m2" | "m3" | "no";

export const UNIT_FOR: Readonly<Record<Measure, MeasuredUnit>> = {
  linear: "m", area: "m2", surface: "m2", volume: "m3", count: "no",
};
export const UNIT_LABEL: Readonly<Record<MeasuredUnit, string>> = { m: "m", m2: "m²", m3: "m³", no: "No." };

/** An opening in a wall layer, entered by the QS: so many, so wide, so high. */
export interface Opening { label: string; nr: number; width_m: number; height_m: number }

/** What Kenya mode keeps for a layer, beside the canvas's own condition record. */
export interface LayerParams {
  measure?: Measure;
  boq_section_id?: number | null;
  preset_id?: string | null;
  height_m?: number | null;
  depth_m?: number | null;
  width_m?: number | null;
  slope_factor?: number | null;
  openings?: Opening[];
}

export interface CanvasShape {
  id: string;
  sheet_id: string;
  condition_id: string;
  measure_role: "floor_area" | "deduct" | "linear" | "surface_area" | "count" | string;
  verts_norm?: number[][];
  verts_norm_holes?: number[][][];
  height_ft?: number | string | null;
  height_override?: boolean;
  curved?: boolean;
  author?: string;
  origin?: { actor?: string; reviewed?: boolean; method?: string } | null;
}
export interface CanvasCondition { id: string; finish_tag?: string; name?: string; height_ft?: number | string | null; multiplier?: number | string | null }

export interface MeasuredLine {
  shape_key: string;
  line_no: number;
  condition_key: string;
  sheet_key: string | null;
  kind: Measure;
  sign: -1 | 0 | 1;
  nr: number;
  factor: number;
  length_m: number | null;
  breadth_m: number | null;
  depth_m: number | null;
  area_m2: number | null;
  qty: number;
  working_text: string;
  origin: "human" | "proposal";
  drawn_by: string | null;
}
export interface MeasuredLayer {
  condition_key: string;
  name: string;
  boq_section_id: number | null;
  measure: Measure;
  unit: MeasuredUnit;
  preset_id: string | null;
  height_m: number | null;
  depth_m: number | null;
  width_m: number | null;
  slope_factor: number | null;
  total: number;
}
export interface Derived { lines: MeasuredLine[]; layers: MeasuredLayer[]; problems: string[] }

/**
 * The opening rule, as it stands in PoDCity's grokVisionService.ts: an opening
 * over 0.5 m² is deducted, one of 0.5 m² or less is not. It has not been
 * checked against the published AAQS SMM text (PRD open question 5), and every
 * line it touches says so.
 */
export const OPENING_DEDUCT_ABOVE_M2 = 0.5;
export const OPENING_RULE_NOTE = "rule not yet confirmed against the SMM";

export const r4 = (n: number): number => Math.round((n + Number.EPSILON) * 1e4) / 1e4;
const f3 = (n: number): string => n.toFixed(3);
const f4 = (n: number): string => n.toFixed(4);

type Pt = [number, number];

function ringArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}
function pathLength(pts: Pt[]): number {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l;
}
/** The two sides of a four-cornered ring whose corners are square, else null. */
function rectangleSides(pts: Pt[]): [number, number] | null {
  if (pts.length !== 4) return null;
  const side = (i: number): Pt => [pts[(i + 1) % 4][0] - pts[i][0], pts[(i + 1) % 4][1] - pts[i][1]];
  for (let i = 0; i < 4; i++) {
    const a = side(i), b = side((i + 1) % 4);
    const la = Math.hypot(a[0], a[1]), lb = Math.hypot(b[0], b[1]);
    if (la === 0 || lb === 0) return null;
    if (Math.abs(a[0] * b[0] + a[1] * b[1]) / (la * lb) > 1e-3) return null;
  }
  const s0 = side(0), s1 = side(1);
  const x = Math.hypot(s0[0], s0[1]), y = Math.hypot(s1[0], s1[1]);
  return x >= y ? [x, y] : [y, x];
}

const pos = (v: unknown): number | null => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/** The measure a layer has when the QS has not chosen one: what its shapes are. */
export function inferMeasure(shapes: readonly CanvasShape[]): Measure | null {
  const roles = new Set(shapes.filter((s) => s.measure_role !== "deduct").map((s) => s.measure_role));
  if (roles.size !== 1) return null;
  const role = [...roles][0];
  return role === "floor_area" ? "area" : role === "linear" ? "linear" : role === "surface_area" ? "surface" : role === "count" ? "count" : null;
}

export interface DeriveInput {
  conditions: readonly CanvasCondition[];
  shapes: readonly CanvasShape[];
  /** Feet per image pixel, per sheet, as the canvas stores it. */
  scales: Readonly<Record<string, number>>;
  /** The sheet's image size in the pixels the shapes are normalised against. */
  dims: (sheetKey: string) => { w: number; h: number } | null | undefined;
  params: Readonly<Record<string, LayerParams>>;
}

/**
 * Every measured line of a take-off, in metres. A shape that cannot be
 * measured honestly (no scale, unknown sheet size, a layer with no depth) is
 * named in `problems` and left out. Nothing is guessed.
 */
export function deriveMeasurements(input: DeriveInput): Derived {
  const lines: MeasuredLine[] = [];
  const layers: MeasuredLayer[] = [];
  const problems: string[] = [];

  for (const cond of input.conditions) {
    const shapes = input.shapes.filter((s) => s.condition_id === cond.id);
    const p = input.params[cond.id] ?? {};
    const name = String(cond.finish_tag || cond.name || cond.id).trim();
    // The layer's own "times": measure one of several identical units, multiply.
    const times = pos(cond.multiplier) ?? 1;
    if (!shapes.length && !p.openings?.length) continue;

    const measure = p.measure ?? inferMeasure(shapes);
    if (!measure) {
      problems.push(`Layer "${name}" mixes kinds of shape. Choose what it measures.`);
      continue;
    }
    const before = lines.length;
    const slope = pos(p.slope_factor) ?? 1;
    const depth = pos(p.depth_m);
    const width = pos(p.width_m);
    const layerHeight = pos(p.height_m) ?? (pos(cond.height_ft) != null ? r4(Number(cond.height_ft) * M_PER_FT) : null);

    for (const s of shapes) {
      const who = s.author || null;
      const origin: "human" | "proposal" = s.origin?.actor === "agent" && s.origin?.reviewed !== true ? "proposal" : "human";
      const base = { shape_key: s.id, line_no: 0, condition_key: cond.id, kind: measure, origin, drawn_by: who };
      const add = (l: Omit<MeasuredLine, "shape_key" | "line_no" | "condition_key" | "kind" | "origin" | "drawn_by" | "qty" | "sheet_key"> & { sheet_key?: string | null; kind_text?: boolean }) => {
        const product = [l.length_m, l.breadth_m, l.depth_m, l.area_m2].reduce<number>((a, d) => (d == null ? a : a * d), 1);
        const text = l.nr !== 1 && l.kind_text !== false && !/No\.$/.test(l.working_text) ? `${l.nr} x ${l.working_text}` : l.working_text;
        const { kind_text: _k, ...rest } = l;
        lines.push({ ...base, sheet_key: s.sheet_id, ...rest, working_text: text, qty: r4(l.sign * l.nr * l.factor * product) });
      };

      if (measure === "count") {
        if (s.measure_role !== "count") { problems.push(`"${name}" counts, and shape ${s.id} is not a count mark.`); continue; }
        add({ sign: 1, nr: times, factor: 1, length_m: null, breadth_m: null, depth_m: null, area_m2: null, working_text: times === 1 ? "1 No." : `${times} No.` });
        continue;
      }

      const upp = Number(input.scales[s.sheet_id]);
      if (!(upp > 0)) { problems.push(`"${name}": sheet ${s.sheet_id} has no scale.`); continue; }
      const d = input.dims(s.sheet_id);
      if (!d || !(d.w > 0) || !(d.h > 0)) { problems.push(`"${name}": open sheet ${s.sheet_id} once so its size is known.`); continue; }
      const mpp = upp * M_PER_FT;
      const px = (ring: number[][] | undefined): Pt[] => (ring || []).map(([nx, ny]) => [nx * d.w * mpp, ny * d.h * mpp]);
      const pts = px(s.verts_norm);
      const closed = s.measure_role === "floor_area" || s.measure_role === "deduct";
      const sign = s.measure_role === "deduct" ? -1 : 1;
      const ddt = sign < 0 ? "Ddt " : "";

      if (closed) {
        if (measure !== "area" && measure !== "volume") { problems.push(`"${name}" measures ${measure}, and shape ${s.id} is a traced area.`); continue; }
        const holes = (s.verts_norm_holes || []).map(px);
        const rect = holes.length ? null : rectangleSides(pts);
        const area = Math.max(0, ringArea(pts) - holes.reduce((a, h) => a + ringArea(h), 0));
        const dims = rect
          ? { length_m: r4(rect[0]), breadth_m: r4(rect[1]), area_m2: null, text: `${f3(rect[0])} x ${f3(rect[1])}` }
          : { length_m: null, breadth_m: null, area_m2: r4(area), text: `traced area ${f4(area)} m²${holes.length ? ` (net of ${holes.length} cut-out${holes.length > 1 ? "s" : ""})` : ""}` };
        if (measure === "area") {
          add({ sign, nr: times, factor: slope, length_m: dims.length_m, breadth_m: dims.breadth_m, depth_m: null, area_m2: dims.area_m2,
            working_text: `${ddt}${dims.text}${slope !== 1 ? ` x slope ${slope}` : ""}` });
        } else {
          if (depth == null) { problems.push(`"${name}" is a volume and has no depth.`); continue; }
          add({ sign, nr: times, factor: 1, length_m: dims.length_m, breadth_m: dims.breadth_m, depth_m: depth, area_m2: dims.area_m2,
            working_text: `${ddt}${dims.text} x ${f3(depth)} deep` });
        }
        continue;
      }

      if (s.measure_role !== "linear" && s.measure_role !== "surface_area") {
        problems.push(`"${name}": shape ${s.id} has a role this build does not measure (${s.measure_role}).`);
        continue;
      }
      const run = r4(pathLength(pts));
      if (measure === "linear") {
        add({ sign: 1, nr: times, factor: 1, length_m: run, breadth_m: null, depth_m: null, area_m2: null, working_text: f3(run) });
      } else if (measure === "surface") {
        const own = pos(s.height_ft) != null ? r4(Number(s.height_ft) * M_PER_FT) : null;
        const h = s.measure_role === "surface_area" ? (own ?? layerHeight) : layerHeight;
        if (h == null) { problems.push(`"${name}" is a wall surface and has no height.`); continue; }
        add({ sign: 1, nr: times, factor: 1, length_m: run, breadth_m: null, depth_m: h, area_m2: null, working_text: `${f3(run)} x ${f3(h)} high` });
      } else if (measure === "volume") {
        if (width == null || depth == null) { problems.push(`"${name}" is a strip volume and needs a width and a depth.`); continue; }
        add({ sign: 1, nr: times, factor: 1, length_m: run, breadth_m: width, depth_m: depth, area_m2: null, working_text: `${f3(run)} x ${f3(width)} x ${f3(depth)}` });
      } else {
        problems.push(`"${name}" measures area, and shape ${s.id} is a line.`);
      }
    }

    // Openings in a wall: over 0.5 m² each is deducted, the rest are shown and not counted.
    if (measure === "surface") {
      (p.openings || []).forEach((o, i) => {
        const w = pos(o.width_m), h = pos(o.height_m), nr = pos(o.nr);
        if (w == null || h == null || nr == null) { problems.push(`"${name}": opening ${o.label || i + 1} needs a number, a width and a height.`); return; }
        const each = w * h;
        const deduct = each > OPENING_DEDUCT_ABOVE_M2 + 1e-9;
        const label = (o.label || "opening").trim();
        lines.push({
          shape_key: `opening:${cond.id}`, line_no: i + 1, condition_key: cond.id, sheet_key: null, kind: "surface",
          sign: deduct ? -1 : 0, nr, factor: 1, length_m: r4(w), breadth_m: null, depth_m: r4(h), area_m2: null,
          qty: deduct ? r4(-nr * r4(w) * r4(h)) : 0,
          working_text: deduct
            ? `Ddt ${label} ${nr} x ${f3(w)} x ${f3(h)} (${each.toFixed(2)} m² each, over 0.50 m²; ${OPENING_RULE_NOTE})`
            : `${label} ${nr} x ${f3(w)} x ${f3(h)} (${each.toFixed(2)} m² each) not deducted: 0.50 m² or less (${OPENING_RULE_NOTE})`,
          origin: "human", drawn_by: null,
        });
      });
    }

    const mine = lines.slice(before);
    if (!mine.length) continue;
    layers.push({
      condition_key: cond.id, name, boq_section_id: p.boq_section_id ?? null, measure, unit: UNIT_FOR[measure],
      preset_id: p.preset_id ?? null, height_m: layerHeight, depth_m: depth, width_m: width,
      slope_factor: pos(p.slope_factor), total: r4(mine.reduce((a, l) => a + l.qty, 0)),
    });
  }

  // An opening line has no sheet of its own. The server wants one for anything
  // that is not a count, so it rides on the sheet of the layer's first wall.
  for (const l of lines) {
    if (l.sheet_key == null && l.kind !== "count") {
      l.sheet_key = lines.find((x) => x.condition_key === l.condition_key && x.sheet_key)?.sheet_key ?? null;
      if (l.sheet_key == null) problems.push(`An opening on layer ${l.condition_key} has no wall to be deducted from.`);
    }
  }
  return { lines, layers, problems: [...new Set(problems)] };
}

/** Totals for the screen, in metric units only. No SF, LF or SY exists here. */
export function formatQty(qty: number, unit: MeasuredUnit): string {
  const places = unit === "no" ? 0 : 2;
  return `${qty.toLocaleString("en-KE", { minimumFractionDigits: places, maximumFractionDigits: places })} ${UNIT_LABEL[unit]}`;
}

/** 1:100 from metres per pixel, when the sheet's pixels are PDF points x renderScale. */
export function scaleRatio(mPerPx: number, renderScale: number): number {
  const paperMetresPerPx = 0.0254 / 72 / renderScale;
  return mPerPx / paperMetresPerPx;
}

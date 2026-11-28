// Kenya mode measuring core (src/kenya/metric.ts). PRD acceptance criteria
// AC-2 (calibrate, then measure), AC-3 (exact volumes, no rounding in feet),
// AC-4 (the 0.5 m² opening rule) and AC-5 (metric units only).
import assert from "node:assert/strict";
import test from "node:test";
import { computeShapeMetrics } from "../src/lib/shapeMetrics.js";
import { M2_PER_SF } from "../src/lib/units.ts";
import { RENDER_SCALE } from "../src/lib/takeoffConstants.ts";
import { deriveMeasurements, formatQty, inferMeasure, M_PER_FT, scaleRatio, UNIT_FOR, UNIT_LABEL, type CanvasCondition, type CanvasShape, type LayerParams } from "../src/kenya/metric.ts";

// A synthetic sheet: 2000 x 1400 px. A dimension line of 1000 px is marked 10.000 m.
const DIMS = { w: 2000, h: 1400 };
const REFERENCE_PX = 1000;
const REFERENCE_M = 10;
// What calibrating on that line gives the canvas: feet per pixel.
const UPP = REFERENCE_M / M_PER_FT / REFERENCE_PX;
const SHEET = "plan.pdf#1";
const norm = (pts: number[][]) => pts.map(([x, y]) => [x / DIMS.w, y / DIMS.h]);
const rectPx = (x: number, y: number, w: number, h: number) => norm([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);

const shape = (over: Partial<CanvasShape> & Pick<CanvasShape, "id" | "condition_id" | "measure_role">): CanvasShape => ({ sheet_id: SHEET, ...over });
const derive = (shapes: CanvasShape[], params: Record<string, LayerParams> = {}, conditions: CanvasCondition[] = [...new Set(shapes.map((s) => s.condition_id))].map((id) => ({ id, name: id }))) =>
  deriveMeasurements({ conditions, shapes, scales: { [SHEET]: UPP }, dims: () => DIMS, params });

test("AC-2: calibrated on a 10.000 m reference, a 5.000 x 4.000 m rectangle is 20.00 m² and its side 5.000 m", () => {
  // 1 px = 10 mm at this scale, so 5 m x 4 m is 500 x 400 px.
  const d = derive([
    shape({ id: "room", condition_id: "floor", measure_role: "floor_area", verts_norm: rectPx(200, 200, 500, 400) }),
    shape({ id: "side", condition_id: "skirting", measure_role: "linear", verts_norm: norm([[200, 200], [700, 200]]) }),
  ]);
  assert.deepEqual(d.problems, []);
  const room = d.lines.find((l) => l.shape_key === "room")!;
  assert.ok(Math.abs(room.qty - 20) / 20 < 0.005);
  assert.equal(room.qty, 20);
  assert.deepEqual([room.length_m, room.breadth_m], [5, 4]);
  assert.equal(room.working_text, "5.000 x 4.000");
  const side = d.lines.find((l) => l.shape_key === "side")!;
  assert.ok(Math.abs(side.qty - 5) / 5 < 0.005);
  assert.equal(side.qty, 5);
});

test("AC-2: checking a known 7.500 m dimension on the calibrated sheet is within 1%", () => {
  const d = derive([shape({ id: "k", condition_id: "check", measure_role: "linear", verts_norm: norm([[100, 900], [850, 900]]) })]);
  assert.ok(Math.abs(d.lines[0].qty - 7.5) / 7.5 < 0.01);
});

test("AC-3: a 0.05 m slab of 40.00 m² is exactly 2.0000 m³", () => {
  // 8 m x 5 m = 800 x 500 px.
  const d = derive([shape({ id: "blinding", condition_id: "c", measure_role: "floor_area", verts_norm: rectPx(100, 100, 800, 500) })], { c: { measure: "volume", depth_m: 0.05 } });
  assert.deepEqual(d.problems, []);
  assert.equal(d.lines[0].qty, 2);
  assert.equal(d.lines[0].qty.toFixed(4), "2.0000");
  assert.equal(d.layers[0].unit, "m3");
});

test("AC-3: a 96.000 m strip of 0.600 x 0.800 m is exactly 46.0800 m³", () => {
  // 96 m on this sheet is 9600 px, so the run is drawn as a polyline that turns.
  const run = norm([[100, 100], [1900, 100], [1900, 1300], [100, 1300], [100, 100], [1900, 100], [1900, 1300], [1300, 1300]]);
  const d = derive([shape({ id: "strip", condition_id: "c", measure_role: "linear", verts_norm: run })], { c: { measure: "volume", width_m: 0.6, depth_m: 0.8 } });
  assert.deepEqual(d.problems, []);
  assert.equal(d.lines[0].length_m, 96);
  assert.equal(d.lines[0].qty.toFixed(4), "46.0800");
});

test("AC-3: nothing is rounded to 0.01 SF or 0.01 LF before it is converted", () => {
  // A 1.234 m x 0.567 m pad. The canvas stores it as 7.53 SF, which is 0.6996 m².
  const pad = shape({ id: "pad", condition_id: "c", measure_role: "floor_area", verts_norm: rectPx(300, 300, 123.4, 56.7) });
  const stored = computeShapeMetrics(pad, DIMS, UPP, null).area_sf!;
  const viaFeet = stored * M2_PER_SF;
  const d = derive([pad], { c: { measure: "volume", depth_m: 0.15 } });
  assert.equal(d.lines[0].qty, 0.105); // 1.234 x 0.567 x 0.15 = 0.10495...
  assert.deepEqual([d.lines[0].length_m, d.lines[0].breadth_m], [1.234, 0.567]);
  assert.notEqual(Number((viaFeet).toFixed(4)), Number((1.234 * 0.567).toFixed(4)), "the stored SF figure has already lost precision");
});

test("the imperial figures the canvas stores are not changed by Kenya mode", () => {
  const room = shape({ id: "room", condition_id: "floor", measure_role: "floor_area", verts_norm: rectPx(200, 200, 500, 400) });
  const before = JSON.stringify(computeShapeMetrics(room, DIMS, UPP, null));
  derive([room]);
  assert.equal(JSON.stringify(computeShapeMetrics(room, DIMS, UPP, null)), before);
  assert.equal(before, '{"area_sf":215.28,"perimeter_lf":59.06}');
});

test("AC-4: a 1.2 x 1.2 m opening is deducted and a 0.4 x 0.5 m opening is not, and each line says why", () => {
  const wall = shape({ id: "wall", condition_id: "w", measure_role: "surface_area", height_ft: 3 / M_PER_FT, verts_norm: norm([[100, 100], [1100, 100]]) });
  const d = derive([wall], { w: { measure: "surface", openings: [
    { label: "Window W1", nr: 1, width_m: 1.2, height_m: 1.2 },
    { label: "Vent", nr: 1, width_m: 0.4, height_m: 0.5 },
  ] } });
  assert.deepEqual(d.problems, []);
  const [gross, big, small] = d.lines;
  assert.equal(gross.qty, 30);
  assert.equal(gross.working_text, "10.000 x 3.000 high");
  assert.deepEqual([big.sign, big.qty], [-1, -1.44]);
  assert.match(big.working_text, /^Ddt Window W1 .*over 0\.50 m²/);
  assert.deepEqual([small.sign, small.qty], [0, 0]);
  assert.match(small.working_text, /not deducted: 0\.50 m² or less/);
  assert.match(small.working_text, /not yet confirmed/);
  assert.equal(d.layers[0].total, 28.56);
  assert.equal(big.sheet_key, SHEET, "an opening is filed on its wall's sheet");
});

test("an opening of exactly 0.50 m² is not deducted", () => {
  const wall = shape({ id: "wall", condition_id: "w", measure_role: "surface_area", height_ft: 3 / M_PER_FT, verts_norm: norm([[100, 100], [1100, 100]]) });
  const d = derive([wall], { w: { openings: [{ label: "Hatch", nr: 2, width_m: 1, height_m: 0.5 }] } });
  assert.equal(d.lines[1].sign, 0);
  assert.equal(d.layers[0].total, 30);
});

test("a deduct shape and a cut-out both come off the area", () => {
  const d = derive([
    shape({ id: "slab", condition_id: "c", measure_role: "floor_area", verts_norm: rectPx(100, 100, 1000, 800), verts_norm_holes: [rectPx(300, 300, 200, 100)] }),
    shape({ id: "void", condition_id: "c", measure_role: "deduct", verts_norm: rectPx(700, 500, 100, 100) }),
  ]);
  const [slab, hole] = d.lines;
  assert.equal(slab.area_m2, 78); // 80 less the 2 m² cut-out
  assert.match(slab.working_text, /net of 1 cut-out/);
  assert.deepEqual([hole.sign, hole.qty], [-1, -1]);
  assert.match(hole.working_text, /^Ddt /);
  assert.equal(d.layers[0].total, 77);
});

test("a roof is plan area times the slope factor entered on the layer", () => {
  const d = derive([shape({ id: "roof", condition_id: "r", measure_role: "floor_area", verts_norm: rectPx(100, 100, 1000, 800) })], { r: { slope_factor: 1.15 } });
  assert.equal(d.lines[0].qty, 92);
  assert.equal(d.lines[0].factor, 1.15);
});

test("AC-5: count, linear, area, surface and volume come out in No., m, m², m² and m³ and nothing else", () => {
  const d = derive([
    shape({ id: "d1", condition_id: "doors", measure_role: "count", verts_norm: norm([[10, 10]]) }),
    shape({ id: "d2", condition_id: "doors", measure_role: "count", verts_norm: norm([[20, 20]]) }),
    shape({ id: "l", condition_id: "dpc", measure_role: "linear", verts_norm: norm([[0, 0], [300, 400]]) }),
    shape({ id: "a", condition_id: "screed", measure_role: "floor_area", verts_norm: rectPx(0, 0, 300, 300) }),
    shape({ id: "s", condition_id: "plaster", measure_role: "surface_area", height_ft: 2.7 / M_PER_FT, verts_norm: norm([[0, 0], [400, 0]]) }),
    shape({ id: "v", condition_id: "slab", measure_role: "floor_area", verts_norm: rectPx(0, 0, 300, 300) }),
  ], { slab: { measure: "volume", depth_m: 0.15 } });
  const shown = Object.fromEntries(d.layers.map((l) => [l.condition_key, formatQty(l.total, l.unit)]));
  assert.deepEqual(shown, { doors: "2 No.", dpc: "5.00 m", screed: "9.00 m²", plaster: "10.80 m²", slab: "1.35 m³" });
  assert.deepEqual(Object.values(UNIT_LABEL).sort(), ["No.", "m", "m²", "m³"]);
  assert.doesNotMatch(JSON.stringify([d, UNIT_FOR, UNIT_LABEL]), /\b(SF|LF|SY|CY|sq ?ft)\b/i);
});

test("nothing is guessed: a missing scale, sheet size, depth or height is named and the shape is left out", () => {
  const a = shape({ id: "a", condition_id: "c", measure_role: "floor_area", verts_norm: rectPx(0, 0, 100, 100) });
  const noScale = deriveMeasurements({ conditions: [{ id: "c", name: "Slab" }], shapes: [a], scales: {}, dims: () => DIMS, params: {} });
  assert.deepEqual(noScale.lines, []);
  assert.match(noScale.problems[0], /has no scale/);
  const noDims = deriveMeasurements({ conditions: [{ id: "c", name: "Slab" }], shapes: [a], scales: { [SHEET]: UPP }, dims: () => null, params: {} });
  assert.match(noDims.problems[0], /open sheet .* once/);
  assert.match(derive([a], { c: { measure: "volume" } }).problems[0], /has no depth/);
  const wall = shape({ id: "w", condition_id: "c", measure_role: "surface_area", verts_norm: norm([[0, 0], [100, 0]]) });
  assert.match(derive([wall]).problems[0], /has no height/);
  const mixed = [a, shape({ id: "l", condition_id: "c", measure_role: "linear", verts_norm: norm([[0, 0], [10, 0]]) })];
  assert.equal(inferMeasure(mixed), null);
  assert.match(derive(mixed).problems[0], /mixes kinds of shape/);
});

test("an agent's shape that no person has accepted is a proposal", () => {
  const d = derive([
    shape({ id: "p", condition_id: "c", measure_role: "floor_area", verts_norm: rectPx(0, 0, 100, 100), origin: { actor: "agent" } }),
    shape({ id: "h", condition_id: "c", measure_role: "floor_area", verts_norm: rectPx(200, 0, 100, 100), origin: { actor: "agent", reviewed: true } }),
  ]);
  assert.deepEqual(d.lines.map((l) => l.origin), ["proposal", "human"]);
});

test("a sheet drawn at 1:100 reads back as 100 from its metres per pixel", () => {
  // At the canvas's render scale of 2, one pixel is 1/144 inch of paper.
  const mPerPx = (0.0254 / 72 / RENDER_SCALE) * 100;
  assert.equal(Math.round(scaleRatio(mPerPx, RENDER_SCALE) * 1000) / 1000, 100);
});

test("a layer's times multiplies every line: measure one unit, state how many", () => {
  const d = derive(
    [shape({ id: "room", condition_id: "c", measure_role: "floor_area", verts_norm: rectPx(0, 0, 500, 400) })],
    {}, [{ id: "c", finish_tag: "Bedroom screed", multiplier: 3 }],
  );
  assert.equal(d.lines[0].nr, 3);
  assert.equal(d.lines[0].qty, 60);
  assert.equal(d.lines[0].working_text, "3 x 5.000 x 4.000");
  assert.equal(d.layers[0].name, "Bedroom screed");
});

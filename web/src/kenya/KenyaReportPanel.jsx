// The Kenya panel. In the Kenya build it stands where the flooring report
// stands in the default build (kenya/vitePlugin.mjs swaps it in), so the
// canvas's Report button opens this. It shows the take-off in metric units
// only, maps layers to Ujenzibora BoQ items, and saves, reviews, applies and
// issues through the database functions. It prices nothing.
import { useEffect, useMemo, useState } from "react";
import { parseSheetKey } from "../lib/sheets";
import { RENDER_SCALE } from "../lib/takeoffConstants.ts";
import { LegalLine } from "./legal.jsx";
import { deriveMeasurements, formatQty, inferMeasure, M_PER_FT, scaleRatio, UNIT_FOR, UNIT_LABEL } from "./metric.ts";
import { kenyaBridge } from "./bridge.js";
import { kenyaState, setLayerParams, subscribe, update } from "./state.js";

const MEASURES = [["area", "Area (m²)"], ["volume", "Volume (m³)"], ["linear", "Length (m)"], ["surface", "Wall surface (m²)"], ["count", "Count (No.)"]];
const cell = { padding: "6px 8px", borderBottom: "1px solid var(--line, #d8d2c4)", verticalAlign: "top", textAlign: "left", fontSize: 12.5 };
const input = { width: 70, padding: "3px 5px", border: "1px solid var(--line, #999)", background: "transparent", color: "var(--ink)", fontSize: 12.5 };
const btn = { padding: "6px 12px", border: "1px solid var(--ink)", background: "var(--ink)", color: "var(--paper-bright)", cursor: "pointer", fontWeight: 600, fontSize: 12.5 };
const quiet = { ...btn, background: "transparent", color: "var(--ink)" };

/** The unit a BoQ item is in, as one of ours, or null. Mirrors qto_normalize_unit() in Ujenzibora. */
export function itemUnit(text) {
  const key = String(text || "").trim().toLowerCase().replace(/[\s.]/g, "");
  if (["m", "lm", "rm", "lin", "linm", "metre", "metres", "meter", "meters"].includes(key)) return "m";
  if (["m2", "m²", "sm", "sqm", "sqmetre", "sqmeter"].includes(key)) return "m2";
  if (["m3", "m³", "cm", "cum", "cubm"].includes(key)) return "m3";
  if (["no", "nr", "nos", "number"].includes(key)) return "no";
  return null;
}
/** Why an item cannot be mapped to a layer of this unit, or "" when it can. The database decides again. */
export function mapBlock(item, unit) {
  if (item.section === 14 || item.section === 17) return `Section ${item.section} is a summary`;
  if ((item.item_type || "construction") !== "construction") return "A consultancy fee line";
  const u = itemUnit(item.unit);
  if (!u) return `Unit "${item.unit || "blank"}" cannot be measured from a plan`;
  if (u !== unit) return `Item is in ${item.unit}, layer measures ${UNIT_LABEL[unit]}`;
  return "";
}
const billed = (i) => i.is_invoiced === true || !!String(i.invoice_number || "").trim() || Number(i.amount_paid || 0) !== 0 || ["partial", "paid"].includes(i.payment_status);

function useKenyaState() {
  const [, tick] = useState(0);
  useEffect(() => subscribe(() => tick((n) => n + 1)), []);
  return kenyaState;
}

export default function KenyaReportPanel({ conditions = [], shapes = [], scaleInfo = [], sheetLabel, sheetDims, onMarkedSet, onClose }) {
  const st = useKenyaState();
  const { api, store, setId, projectId } = st;
  const [server, setServer] = useState({ presets: [], items: [], conds: [], links: [], log: [] });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [search, setSearch] = useState({});
  const [factor, setFactor] = useState({});

  // Remember every sheet size the canvas shows us, so a shape on a sheet that
  // is not open later can still be measured from its own geometry.
  useEffect(() => {
    const seen = {};
    for (const k of new Set(shapes.map((s) => s.sheet_id))) {
      const d = sheetDims?.(k);
      if (d?.w > 0 && d?.h > 0 && (st.sheetDims[k]?.w !== d.w || st.sheetDims[k]?.h !== d.h)) seen[k] = { w: d.w, h: d.h };
    }
    if (Object.keys(seen).length) update((s) => ({ sheetDims: { ...s.sheetDims, ...seen } }));
  });

  const scales = useMemo(() => Object.fromEntries(scaleInfo.map((s) => [s.sheet_id, s.units_per_px])), [scaleInfo]);
  const derived = useMemo(() => deriveMeasurements({
    conditions, shapes, scales, params: st.params,
    dims: (k) => { const d = sheetDims?.(k); return d?.w > 0 ? d : st.sheetDims[k]; },
  }), [conditions, shapes, scales, st.params, st.sheetDims, sheetDims]);

  async function refresh() {
    if (!api) return;
    const [presets, items, conds, links, log, sets] = await Promise.all([
      api.select("qto_presets", "is_active=eq.true&select=id,name,boq_section_id,measure,unit,default_height_m,default_depth_m,default_width_m,aaqs_ref,aaqs_ref_confirmed&order=sort_order"),
      api.select("boq_items", `project_id=eq.${projectId}&select=id,section,item_no,description,unit,quantity,item_type,is_invoiced,invoice_number,amount_paid,payment_status&order=section,sort_order&limit=5000`),
      api.select("qto_conditions", `set_id=eq.${setId}&select=id,condition_key`),
      api.select("qto_boq_links", `set_id=eq.${setId}&select=id,condition_id,boq_item_id,factor,status`),
      api.select("qto_apply_log", `set_id=eq.${setId}&select=boq_item_id,version_id,outcome,old_qty,new_qty,applied_at&order=applied_at.desc`),
      api.select("qto_sets", `id=eq.${setId}&select=status,reviewed_by,reviewed_at`),
    ]);
    setServer({ presets, items, conds, links, log });
    if (sets[0]) update({ status: sets[0].status, reviewedAt: sets[0].reviewed_at });
  }
  // refresh reads live state each call; re-running it on every render would loop
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { refresh().catch((e) => setMsg(String(e?.message || e))); }, [api, setId]);

  const run = async (label, fn) => {
    if (busy) return;
    setBusy(true); setMsg(`${label}…`);
    try { const done = await fn(); await refresh(); setMsg(done || `${label}: done.`); }
    catch (e) { setMsg(String(e?.message || e)); }
    finally { setBusy(false); }
  };

  const condIdByKey = useMemo(() => new Map(server.conds.map((c) => [c.condition_key, c.id])), [server.conds]);
  const itemById = useMemo(() => new Map(server.items.map((i) => [i.id, i])), [server.items]);
  const linksOf = (key) => server.links.filter((l) => l.condition_id === condIdByKey.get(key));

  // The scale each used sheet has, in the form the database takes. A scale whose
  // source is not known is a problem, not a guess.
  const sheetScales = useMemo(() => {
    const out = []; const problems = [];
    for (const key of new Set(derived.lines.filter((l) => l.kind !== "count" && l.sheet_key).map((l) => l.sheet_key))) {
      const info = scaleInfo.find((s) => s.sheet_id === key);
      const label = sheetLabel?.(key) || key;
      if (!info) { problems.push(`Sheet ${label} has no scale.`); continue; }
      const mpp = info.units_per_px * M_PER_FT;
      const { file, page } = parseSheetKey(key);
      const base = { p_sheet_key: key, p_m_per_px: mpp, p_plan_file_id: st.planFiles[file]?.id ?? null, p_page_no: page ?? null, p_sheet_label: label };
      if (info.scale_source === "calibrated") {
        const ref = st.calibration[key];
        if (!(ref > 0)) { problems.push(`Sheet ${label} was calibrated before this take-off kept the reference length. Calibrate it once more.`); continue; }
        out.push({ ...base, p_scale_ratio: null, p_scale_source: "calibrated", p_reference_length_m: ref });
      } else if (info.scale_source === "standard" || info.scale_source === "detected") {
        out.push({ ...base, p_scale_ratio: Math.round(scaleRatio(mpp, RENDER_SCALE) * 100) / 100, p_scale_source: "note", p_reference_length_m: null });
      } else {
        problems.push(`Sheet ${label}: set the scale from the drawn note or calibrate it. Its present scale has no recorded source.`);
      }
    }
    return { out, problems };
  }, [derived.lines, scaleInfo, sheetLabel, st.planFiles, st.calibration]);

  const problems = [...derived.problems, ...sheetScales.problems];
  const proposals = derived.lines.filter((l) => l.origin === "proposal").length;
  const savedClean = !!st.currentVersion && !st.dirty;

  async function saveVersion() {
    for (const sc of sheetScales.out) {
      const args = { p_set_id: setId, ...sc, p_confirm_recompute: false };
      try { await api.rpc("qto_set_sheet_scale", args); }
      catch (e) {
        if (!/Confirm that every shape/.test(String(e?.message))) throw e;
        if (!window.confirm(`The scale of ${sc.p_sheet_label} changed after measurements were saved against it.\n\nEvery shape on that sheet has been re-computed at the new scale. Save it at the new scale?`)) {
          throw new Error("Not saved. The sheet keeps the scale it was saved with.");
        }
        await api.rpc("qto_set_sheet_scale", { ...args, p_confirm_recompute: true });
      }
    }
    const out = await store.saveVersion({
      note,
      layers: derived.layers.map(({ total: _t, unit: _u, ...l }) => l),
      lines: derived.lines,
    });
    setNote("");
    return out.repeat ? `Nothing changed since version ${out.version_no}.` : `Saved version ${out.version_no} (${out.lines} lines).`;
  }

  // What apply would write, from the lines on this screen. The database
  // recomputes it from the stored lines and refuses if the two differ.
  const itemQty = useMemo(() => {
    const total = new Map(derived.layers.map((l) => [condIdByKey.get(l.condition_key), l.total]));
    const out = new Map();
    for (const l of server.links) if (l.status === "approved") out.set(l.boq_item_id, (out.get(l.boq_item_id) || 0) + (total.get(l.condition_id) || 0) * Number(l.factor));
    return out;
  }, [derived.layers, server.links, condIdByKey]);

  const addFromPreset = (p) => {
    const c = kenyaBridge.mintCondition?.(p.name);
    if (!c?.id) { setMsg("The layer could not be added."); return; }
    setLayerParams(c.id, { measure: p.measure, boq_section_id: p.boq_section_id, preset_id: p.id, height_m: p.default_height_m, depth_m: p.default_depth_m, width_m: p.default_width_m });
    setMsg(`Added layer "${p.name}". Close this panel and measure on it.`);
  };

  const num = (v) => (v === "" || v == null ? null : Number(v));
  const dimInput = (id, key, label, value) => (
    <label style={{ display: "inline-flex", gap: 4, alignItems: "center", marginRight: 8, fontSize: 11.5 }}>
      {label}
      <input type="number" min="0" step="0.001" style={input} value={value ?? ""} aria-label={label}
        onChange={(e) => setLayerParams(id, { [key]: num(e.target.value) })} />
    </label>
  );

  const layerRows = conditions.filter((c) => shapes.some((s) => s.condition_id === c.id) || st.params[c.id]).map((c) => {
    const p = st.params[c.id] || {};
    const own = shapes.filter((s) => s.condition_id === c.id);
    const measure = p.measure ?? inferMeasure(own);
    const layer = derived.layers.find((l) => l.condition_key === c.id);
    const unit = measure ? UNIT_FOR[measure] : null;
    const q = (search[c.id] || "").trim().toLowerCase();
    const candidates = unit && q.length >= 2
      ? server.items.filter((i) => `${i.section} ${i.item_no} ${i.description}`.toLowerCase().includes(q)).slice(0, 8)
      : [];
    return (
      <tr key={c.id}>
        <td style={cell}>
          <strong>{c.finish_tag || c.name || c.id}</strong>
          {p.preset_id ? (() => { const pr = server.presets.find((x) => x.id === p.preset_id); return pr?.aaqs_ref ? <div style={{ fontSize: 11, color: "var(--ink-muted)" }}>{pr.aaqs_ref}{pr.aaqs_ref_confirmed ? "" : " (reference not yet confirmed)"}</div> : null; })() : null}
        </td>
        <td style={cell}>
          <select value={measure || ""} aria-label="What this layer measures" style={{ ...input, width: 150 }}
            onChange={(e) => setLayerParams(c.id, { measure: e.target.value || undefined })}>
            <option value="">Choose…</option>
            {MEASURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <div style={{ marginTop: 5 }}>
            <label style={{ fontSize: 11.5 }}>BoQ section{" "}
              <input type="number" min="1" max="99" style={{ ...input, width: 50 }} value={p.boq_section_id ?? ""} aria-label="BoQ section number"
                onChange={(e) => setLayerParams(c.id, { boq_section_id: num(e.target.value) })} />
            </label>
          </div>
        </td>
        <td style={cell}>
          {measure === "volume" && dimInput(c.id, "depth_m", "Depth m", p.depth_m)}
          {measure === "volume" && dimInput(c.id, "width_m", "Width m (strips)", p.width_m)}
          {measure === "surface" && dimInput(c.id, "height_m", "Height m", p.height_m)}
          {measure === "area" && dimInput(c.id, "slope_factor", "Slope factor", p.slope_factor)}
          {measure === "surface" && (
            <div style={{ marginTop: 4 }}>
              {(p.openings || []).map((o, i) => (
                <div key={i} style={{ marginBottom: 3 }}>
                  <input style={{ ...input, width: 90 }} value={o.label} aria-label="Opening name" placeholder="Window W1"
                    onChange={(e) => setLayerParams(c.id, { openings: p.openings.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  {["nr", "width_m", "height_m"].map((k) => (
                    <input key={k} type="number" min="0" step="0.001" style={{ ...input, width: 56, marginLeft: 3 }} value={o[k] ?? ""}
                      aria-label={k === "nr" ? "Number of openings" : k === "width_m" ? "Opening width in metres" : "Opening height in metres"}
                      placeholder={k === "nr" ? "Nr" : k === "width_m" ? "W m" : "H m"}
                      onChange={(e) => setLayerParams(c.id, { openings: p.openings.map((x, j) => (j === i ? { ...x, [k]: num(e.target.value) } : x)) })} />
                  ))}
                  <button type="button" style={{ ...quiet, padding: "2px 6px", marginLeft: 3 }} aria-label="Remove opening"
                    onClick={() => setLayerParams(c.id, { openings: p.openings.filter((_x, j) => j !== i) })}>×</button>
                </div>
              ))}
              <button type="button" style={{ ...quiet, padding: "2px 8px" }}
                onClick={() => setLayerParams(c.id, { openings: [...(p.openings || []), { label: "", nr: 1, width_m: null, height_m: null }] })}>Add opening</button>
            </div>
          )}
        </td>
        <td style={{ ...cell, textAlign: "right", whiteSpace: "nowrap" }}>{layer ? <strong>{formatQty(layer.total, layer.unit)}</strong> : "—"}</td>
        <td style={cell}>
          {linksOf(c.id).map((l) => {
            const it = itemById.get(l.boq_item_id);
            return (
              <div key={l.id} style={{ marginBottom: 4 }}>
                §{it?.section} {it?.item_no} — {String(it?.description || "").slice(0, 60)} × {Number(l.factor)} <em>({l.status})</em>
                {l.status === "proposed" && <>
                  {" "}<button type="button" style={{ ...quiet, padding: "1px 6px" }} disabled={busy} onClick={() => run("Approving", () => api.rpc("qto_decide_link", { p_link_id: l.id, p_decision: "approve" }).then(() => ""))}>Approve</button>
                  {" "}<button type="button" style={{ ...quiet, padding: "1px 6px" }} disabled={busy} onClick={() => run("Rejecting", () => api.rpc("qto_decide_link", { p_link_id: l.id, p_decision: "reject" }).then(() => ""))}>Reject</button>
                </>}
              </div>
            );
          })}
          {layer && !condIdByKey.has(c.id) && <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>Save a version, then map this layer.</div>}
          {layer && condIdByKey.has(c.id) && st.status !== "issued" && (
            <div>
              <input style={{ ...input, width: 170 }} placeholder="Find a BoQ item" aria-label="Find a BoQ item" value={search[c.id] || ""}
                onChange={(e) => setSearch((s) => ({ ...s, [c.id]: e.target.value }))} />
              <input type="number" step="0.01" style={{ ...input, width: 56, marginLeft: 4 }} aria-label="Factor" title="Factor: 1 for the whole layer, 0.5 for half, -1 to subtract"
                value={factor[c.id] ?? 1} onChange={(e) => setFactor((f) => ({ ...f, [c.id]: e.target.value }))} />
              {candidates.map((i) => {
                const why = mapBlock(i, unit);
                return (
                  <div key={i.id} style={{ fontSize: 11.5, marginTop: 3, color: why ? "var(--ink-muted)" : "var(--ink)" }}>
                    §{i.section} {i.item_no} — {String(i.description).slice(0, 70)} ({i.unit || "no unit"})
                    {why ? <em> — {why}</em> : (
                      <button type="button" style={{ ...quiet, padding: "1px 6px", marginLeft: 4 }} disabled={busy}
                        onClick={() => run("Proposing", () => api.rpc("qto_propose_link", { p_set_id: setId, p_condition_key: c.id, p_boq_item_id: i.id, p_factor: Number(factor[c.id] ?? 1) }).then(() => ""))}>Map</button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </td>
      </tr>
    );
  });

  const unallocated = derived.layers.filter((l) => !linksOf(l.condition_key).some((x) => x.status === "approved"));
  const applyRows = [...itemQty].map(([id, qty]) => ({ item: itemById.get(id), qty })).filter((r) => r.item);
  const applied = new Set(server.log.filter((r) => r.version_id === st.currentVersion?.id).map((r) => r.boq_item_id));

  return (
    <div role="dialog" aria-label="Take-off quantities" style={{ position: "fixed", inset: 0, zIndex: 60, overflow: "auto", background: "var(--paper-bright)", color: "var(--ink)", padding: "18px 22px" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
        <strong style={{ fontFamily: "var(--f-display)", fontSize: 19 }}>{st.projectName} — {st.setTitle}</strong>
        <span style={{ fontSize: 12.5, color: "var(--ink-muted)" }}>
          {st.currentVersion ? `version ${st.currentVersion.version_no}` : "not saved yet"} · {st.status}{st.dirty ? " · unsaved changes" : ""}
        </span>
        <span style={{ flex: 1 }} />
        <button type="button" style={quiet} onClick={onClose}>Back to the plans</button>
      </div>
      {msg && <div role="status" style={{ margin: "10px 0", padding: "8px 10px", border: "1px solid var(--line, #999)", fontSize: 12.5 }}>{msg}</div>}

      {problems.length > 0 && (
        <div style={{ margin: "10px 0", padding: "8px 10px", border: "1px solid var(--c-danger, #b00)", fontSize: 12.5 }}>
          <strong>Fix these before saving. Nothing is assumed for you.</strong>
          <ul style={{ margin: "6px 0 0 18px" }}>{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      )}

      <h3 style={{ fontSize: 14, margin: "16px 0 6px" }}>Layers</h3>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>{["Layer", "Measures", "Dimensions", "Total", "BoQ item"].map((h) => <th key={h} style={{ ...cell, fontSize: 11.5, color: "var(--ink-muted)" }}>{h}</th>)}</tr></thead>
        <tbody>{layerRows.length ? layerRows : <tr><td style={cell} colSpan={5}>Nothing measured yet. Add a layer below, close this panel and trace on the plan.</td></tr>}</tbody>
      </table>

      {unallocated.length > 0 && (
        <div style={{ marginTop: 10, fontSize: 12.5 }}>
          <strong>Unallocated</strong> — measured, and not mapped to an approved BoQ item:{" "}
          {unallocated.map((l) => `${l.name} (${formatQty(l.total, l.unit)})`).join("; ")}
        </div>
      )}

      {st.status !== "issued" && (
        <details style={{ marginTop: 14 }}>
          <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600 }}>Add a layer from the preset list</summary>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
            {server.presets.map((p) => (
              <button key={p.id} type="button" style={{ ...quiet, fontWeight: 400 }} title={p.aaqs_ref ? `${p.aaqs_ref}${p.aaqs_ref_confirmed ? "" : " (reference not yet confirmed)"}` : ""} onClick={() => addFromPreset(p)}>
                §{p.boq_section_id} {p.name} · {UNIT_LABEL[p.unit]}
              </button>
            ))}
          </div>
        </details>
      )}

      <h3 style={{ fontSize: 14, margin: "18px 0 6px" }}>Save, review and apply</h3>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <input style={{ ...input, width: 240 }} placeholder="Note for this version" aria-label="Note for this version" value={note} onChange={(e) => setNote(e.target.value)} />
        <button type="button" style={btn} disabled={busy || problems.length > 0 || !derived.lines.length || st.status === "issued"} onClick={() => run("Saving", saveVersion)}>Save version</button>
        <button type="button" style={quiet} disabled={busy || !savedClean || proposals > 0 || st.status !== "measured"}
          title={proposals ? "A proposed measurement is still waiting to be accepted" : ""}
          onClick={() => run("Reviewing", async () => { await api.rpc("qto_review_version", { p_version_id: st.currentVersion.id }); update({ reviewedBy: api.session()?.email || "you" }); return "Reviewed."; })}>Mark reviewed</button>
        <button type="button" style={quiet} disabled={busy || !savedClean || st.status !== "reviewed"}
          onClick={() => run("Issuing", () => api.rpc("qto_issue_set", { p_set_id: setId }).then(() => "Issued. This take-off is now fixed."))}>Issue</button>
        <button type="button" style={quiet} disabled={busy} onClick={() => onMarkedSet?.(true)}>Marked-up plan PDF</button>
      </div>
      <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 6 }}>
        A save is a new version; earlier versions are kept. Review and apply need the QS or the founder. The blank BoQ and the workings workbook are downloaded from the BoQ page in Ujenzibora.
      </div>

      {applyRows.length > 0 && (
        <>
          <h3 style={{ fontSize: 14, margin: "18px 0 6px" }}>Apply quantities to the BoQ</h3>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr>{["Item", "In the BoQ now", "Measured", "What apply does"].map((h) => <th key={h} style={{ ...cell, fontSize: 11.5, color: "var(--ink-muted)" }}>{h}</th>)}</tr></thead>
            <tbody>
              {applyRows.map(({ item, qty }) => {
                const next = Math.round((qty + Number.EPSILON) * 100) / 100;
                const same = item.quantity != null && Math.abs(Number(item.quantity) - next) < 0.005;
                return (
                  <tr key={item.id}>
                    <td style={cell}>§{item.section} {item.item_no} — {String(item.description).slice(0, 80)}</td>
                    <td style={cell}>{item.quantity ?? "—"} {item.unit}</td>
                    <td style={cell}>{next.toFixed(2)} {item.unit}</td>
                    <td style={cell}>{applied.has(item.id) ? "Already applied for this version" : same ? "No change" : billed(item) ? "Invoiced or paid: quantity is left as it is, and a draft variation is raised" : "Quantity is updated"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <button type="button" style={{ ...btn, marginTop: 8 }} disabled={busy || !savedClean || !["reviewed", "issued"].includes(st.status)}
            onClick={() => run("Applying", async () => {
              const out = await api.rpc("qto_apply_to_boq", { p_version_id: st.currentVersion.id, p_client_quantities: Object.fromEntries(itemQty) });
              return `Applied: ${out.applied} updated, ${out.unchanged} unchanged, ${out.variations_proposed} raised as draft variations${out.already_done ? `, ${out.already_done} already done` : ""}. Rates and amounts were not changed.`;
            })}>Apply to the BoQ</button>
          <div style={{ fontSize: 11.5, color: "var(--ink-muted)", marginTop: 6 }}>
            Only the quantity is written. Rates, amounts, invoices and payments are never changed here.
          </div>
        </>
      )}

      <LegalLine style={{ marginTop: 26 }} />
    </div>
  );
}

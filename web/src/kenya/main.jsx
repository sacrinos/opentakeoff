// Entry point of the Kenya build. It replaces src/main.jsx in that build only.
//
//   /takeoff/?project=<Ujenzibora project id>[&set=<take-off id>]
//
// It reads the Ujenzibora session this origin already holds, lets the QS pick
// or start a take-off, installs the Supabase storage adapter, then mounts the
// same canvas. No token is ever in the URL.
import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router";
import "../styles/tokens.css";
import "../styles/app.css";
import "../styles/brand.css";
import "../styles/print.css";
import "../components/workspaceChrome.css";
import TakeoffCanvas from "../pages/TakeoffCanvas.jsx";
import { setActiveStore } from "../lib/store.js";
import { initTheme } from "../lib/theme.js";
import { initDrawStyle } from "../lib/drawStyles.js";
import { initDraftOutline } from "../lib/draftOutline.js";
import { RENDER_SCALE } from "../lib/takeoffConstants.ts";
import { apiConfig, createApi } from "./api.ts";
import { kenyaBridge } from "./bridge.js";
import { LegalLine } from "./legal.jsx";
import { M_PER_FT, scaleRatio } from "./metric.ts";
import { kenyaState, update } from "./state.js";
import { createSupabaseStore } from "./supabaseStore.js";

initTheme();
initDrawStyle();
initDraftOutline();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const param = (name) => {
  const v = new URLSearchParams(window.location.search).get(name) || "";
  return UUID.test(v) ? v.toLowerCase() : "";
};

const page = {
  minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
  gap: 14, padding: 24, textAlign: "center", background: "var(--paper-bright)", color: "var(--ink)",
};
const button = {
  padding: "9px 16px", border: "1px solid var(--ink)", background: "var(--ink)", color: "var(--paper-bright)",
  cursor: "pointer", fontWeight: 600, fontSize: 13.5,
};

function Screen({ title, children }) {
  return (
    <div style={page}>
      <strong style={{ fontFamily: "var(--f-display)", fontSize: 20 }}>Take-off</strong>
      <div style={{ fontSize: 15, fontWeight: 600 }}>{title}</div>
      <div style={{ fontSize: 13, color: "var(--ink-muted)", maxWidth: 520 }}>{children}</div>
      <LegalLine style={{ marginTop: 18, maxWidth: 520 }} />
    </div>
  );
}

/** The lines Kenya mode adds to the marked set's cover: take-off, version, reviewer, scales. */
function markedSetNotes() {
  const s = kenyaState;
  const lines = [
    `Take-off: ${s.setTitle} · ${s.currentVersion ? `version ${s.currentVersion.version_no}${s.dirty ? " with unsaved changes" : ""}` : "not yet saved"} · status ${s.status}`,
    s.reviewedBy ? `Reviewed by ${s.reviewedBy}${s.reviewedAt ? ` on ${new Date(s.reviewedAt).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi" })}` : ""}` : "Not yet reviewed",
  ];
  const scales = (s.payload?.sheets || []).map((sh) => {
    const ref = s.calibration[sh.sheet_id];
    const how = sh.scale_source === "calibrated"
      ? `calibrated${ref ? ` on ${Number(ref).toFixed(3)} m` : ""}`
      : `1:${Math.round(scaleRatio(sh.units_per_px * M_PER_FT, RENDER_SCALE))}`;
    return `${sh.sheet_id} ${how}`;
  });
  for (let i = 0; i < scales.length; i += 2) lines.push(`Scale: ${scales.slice(i, i + 2).join(" · ")}`);
  return lines;
}

/** The reviewer as this browser can honestly name them: by email when it is the person signed in. */
export function reviewerLabel(reviewedBy, session) {
  if (!reviewedBy) return null;
  return session && session.userId === reviewedBy && session.email ? session.email : `user ${String(reviewedBy).slice(0, 8)}`;
}

function App() {
  const projectId = param("project");
  const setId = param("set");
  const [view, setView] = useState({ kind: "loading" });
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const config = apiConfig();
      if (!config) return setView({ kind: "error", title: "This build is not set up", body: "The Supabase address and key are missing from the build environment." });
      if (!projectId) return setView({ kind: "error", title: "Open a take-off from a project", body: "Use the Take off button on the project's BoQ page in Ujenzibora." });
      const api = createApi(config);
      if (!api.session()) return setView({ kind: "signin" });
      try {
        const [project] = await api.select("projects", `id=eq.${projectId}&select=id,name`);
        if (!live) return;
        if (!project) return setView({ kind: "error", title: "Project not found", body: "You may not have a place on this project." });
        if (!setId) {
          const sets = await api.select("qto_sets", `project_id=eq.${projectId}&select=id,title,status,updated_at&order=updated_at.desc`);
          if (live) setView({ kind: "pick", api, project, sets });
          return;
        }
        const [set] = await api.select("qto_sets", `id=eq.${setId}&project_id=eq.${projectId}&select=id,title,status,current_version_id,reviewed_by,reviewed_at`);
        if (!live) return;
        if (!set) return setView({ kind: "error", title: "Take-off not found", body: "It may belong to another project." });
        const [version] = set.current_version_id
          ? await api.select("qto_versions", `id=eq.${set.current_version_id}&select=id,version_no,sha256,storage_path`)
          : [null];
        if (!live) return;
        update({
          projectId, setId, projectName: project.name, setTitle: set.title, status: set.status,
          currentVersion: version || null, reviewedBy: reviewerLabel(set.reviewed_by, api.session()), reviewedAt: set.reviewed_at,
        });
        const store = createSupabaseStore(api, { projectId, setId });
        setActiveStore(store);
        kenyaBridge.onCalibrated = (sheetKey, feet) =>
          update((s) => ({ calibration: { ...s.calibration, [sheetKey]: Math.round(feet * M_PER_FT * 1e4) / 1e4 }, dirty: true }));
        kenyaBridge.markedSetNotes = markedSetNotes;
        update({ api, store });
        setView({ kind: "ready" });
      } catch (e) {
        if (live) setView(e?.name === "SessionExpired" ? { kind: "signin" } : { kind: "error", title: "The take-off could not be opened", body: String(e?.message || e) });
      }
    })();
    return () => { live = false; };
  }, [projectId, setId]);

  if (view.kind === "loading") return <Screen title="Opening…" />;
  if (view.kind === "signin") {
    return (
      <Screen title="Sign in to Ujenzibora first">
        This page uses your Ujenzibora sign-in. Open Ujenzibora, sign in, then come back to this tab.
        <div style={{ marginTop: 14 }}><a href="/" style={{ ...button, textDecoration: "none" }}>Open Ujenzibora</a></div>
      </Screen>
    );
  }
  if (view.kind === "error") return <Screen title={view.title}>{view.body}</Screen>;
  if (view.kind === "pick") {
    const open = (id) => { window.location.search = `?project=${projectId}&set=${id}`; };
    const create = async () => {
      if (!title.trim() || busy) return;
      setBusy(true);
      try { open(await view.api.rpc("qto_create_set", { p_project_id: projectId, p_title: title.trim() })); }
      catch (e) { setView({ kind: "error", title: "The take-off could not be started", body: String(e?.message || e) }); }
    };
    return (
      <Screen title={view.project.name}>
        {view.sets.length ? "Open a take-off, or start a new one." : "No take-off on this project yet. Start one."}
        <div style={{ display: "grid", gap: 8, marginTop: 14 }}>
          {view.sets.map((s) => (
            <button key={s.id} type="button" onClick={() => open(s.id)}
              style={{ ...button, background: "transparent", color: "var(--ink)", textAlign: "left" }}>
              {s.title} <span style={{ fontWeight: 400, color: "var(--ink-muted)" }}>· {s.status}</span>
            </button>
          ))}
          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Main house" aria-label="Title of the new take-off"
              style={{ flex: 1, padding: "8px 10px", border: "1px solid var(--line, #999)", background: "transparent", color: "var(--ink)" }} />
            <button type="button" onClick={create} disabled={!title.trim() || busy} style={{ ...button, opacity: title.trim() && !busy ? 1 : 0.5 }}>
              Start take-off
            </button>
          </div>
        </div>
      </Screen>
    );
  }
  return <TakeoffCanvas key={`${projectId}:${setId}`} />;
}

const base = (import.meta.env.BASE_URL || "/").replace(/\/$/, "");
ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter basename={base}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);

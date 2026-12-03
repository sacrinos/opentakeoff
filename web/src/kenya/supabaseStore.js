// The Kenya storage adapter: the same shape the canvas already talks to
// (lib/store.js), with plans and saved versions in Ujenzibora's Supabase.
//
//   plans     private bucket qto-plans, one object per file content. A new
//             file under an old name is a new revision; nothing is overwritten
//             and nothing is removed.
//   versions  a version is saved when the QS presses Save version, not on
//             every edit. Between saves the work is a draft in this browser.
//
// Everything that is not a plan or the document (templates, snapshots, the
// stamp library) stays where the local store keeps it.
import { emptyAnnotations, localStore, metaGet, metaPut, sha256Hex } from "../lib/store.js";
import { TAKEOFF_SCHEMA } from "../lib/takeoffConstants.ts";
import { guardTakeoffDocument, splitSidecar, SIDECAR_KEY } from "./documentGuard.ts";
import { adoptSidecar, kenyaState, sidecar, update } from "./state.js";

const PLANS = "qto-plans";
const VERSIONS = "qto-versions";
const draftKey = (setId) => `qto:draft:${setId}`;

export function createSupabaseStore(api, { projectId, setId }) {
  const bytesByName = new Map();   // file name → Promise<Uint8Array>
  let files = null;                // file name → newest qto_plan_files row
  let revisions = new Map();       // file name → rows, newest first

  async function loadFiles() {
    if (files) return files;
    const rows = await api.select("qto_plan_files",
      `project_id=eq.${projectId}&select=id,file_name,storage_path,sha256,revision_no,created_at&order=revision_no.desc`);
    files = new Map(); revisions = new Map();
    for (const r of rows) {
      if (!files.has(r.file_name)) files.set(r.file_name, r);
      revisions.set(r.file_name, [...(revisions.get(r.file_name) || []), r]);
    }
    update({ planFiles: Object.fromEntries(files) });
    return files;
  }
  const forget = () => { files = null; };
  const row = async (name) => {
    const r = (await loadFiles()).get(name);
    if (!r) throw new Error(`Plan not found on this project: ${name}`);
    return r;
  };
  const bytesOf = (r) => {
    const key = `${r.file_name}\u0000${r.revision_no}`;
    if (!bytesByName.has(key)) {
      const p = api.download(PLANS, r.storage_path);
      p.catch(() => bytesByName.delete(key));
      bytesByName.set(key, p);
    }
    return bytesByName.get(key);
  };

  return {
    ...localStore,

    async listSheets() { return [...(await loadFiles()).keys()].sort().map((name) => ({ name })); },
    // a fresh copy each call: pdf.js may detach the buffer it is handed
    async loadPdfData(name) { return new Uint8Array(await bytesOf(await row(name))); },
    async loadPdfSource(name) {
      const r = await row(name);
      const blob = new Blob([await bytesOf(r)], { type: "application/pdf" });
      return { blob, key: `${name}\u0000${r.revision_no}\u0000${r.sha256}\u0000${blob.size}` };
    },

    // Content-addressed: the path is the hash, so the same bytes are stored once
    // and a changed file can never land on top of the old one.
    async addPdf(file) {
      const buffer = await file.arrayBuffer();
      const hash = await sha256Hex(buffer);
      const path = `${projectId}/plans/${hash}.pdf`;
      await api.upload(PLANS, path, new Blob([buffer], { type: "application/pdf" }), "application/pdf");
      const out = await api.rpc("qto_register_plan_file", {
        p_project_id: projectId, p_file_name: file.name, p_storage_path: path, p_sha256: hash,
        p_byte_size: buffer.byteLength, p_page_count: null,
      });
      forget();
      if (out.repeat) return { name: file.name, rev: out.revision_no, unchanged: true };
      return out.revision_no > 1
        ? { name: file.name, rev: out.revision_no, prev_rev: out.revision_no - 1, revised: true }
        : { name: file.name, rev: 1 };
    },
    async removePdf() {
      throw new Error("Plans are kept with the project. A plan cannot be removed here; add the new drawing and it becomes the next revision.");
    },

    pdfHash(name) { return row(name).then((r) => r.sha256, () => null); },
    pdfHashIfKnown(name) { return Promise.resolve(files?.get(name)?.sha256 ?? null); },
    async listPdfRevisions(name) {
      await loadFiles();
      return (revisions.get(name) || []).map((r, i) => ({ rev: r.revision_no, hash: r.sha256, ts: Date.parse(r.created_at) || null, current: i === 0 }));
    },
    async loadPdfRevisionData(name, rev) {
      await loadFiles();
      const r = (revisions.get(name) || []).find((x) => x.revision_no === rev);
      if (!r) throw new Error(`Revision ${rev} of ${name} is not on this project`);
      return new Uint8Array(await bytesOf(r));
    },

    // The draft in this browser wins while it was started from the version the
    // server still holds. Otherwise the saved version is read, and checked
    // before the canvas sees it.
    async loadAnnotations() {
      const draft = await metaGet(draftKey(setId)).catch(() => null);
      const current = kenyaState.currentVersion;
      if (draft?.payload && (draft.base_version_id ?? null) === (current?.id ?? null)) {
        const doc = guardTakeoffDocument(draft.payload);
        adoptSidecar(draft.sidecar);
        update({ payload: doc, baseVersionId: draft.base_version_id ?? null, dirty: draft.dirty === true });
        return doc;
      }
      if (!current) {
        const empty = { ...emptyAnnotations(), project_name: `${kenyaState.projectName} — ${kenyaState.setTitle}`, units: "metric" };
        update({ payload: empty, baseVersionId: null, dirty: false });
        return empty;
      }
      const bytes = await api.download(VERSIONS, current.storage_path);
      const { canvas, sidecar: side } = splitSidecar(guardTakeoffDocument(JSON.parse(new TextDecoder().decode(bytes))));
      adoptSidecar(side);
      update({ payload: canvas, baseVersionId: current.id, dirty: false });
      return canvas;
    },

    // Called by the canvas on every edit. It writes the draft here and nothing
    // to the server: a version is a deliberate save.
    async saveAnnotations(payload) {
      const doc = { ...payload, schema: TAKEOFF_SCHEMA, units: "metric" };
      const changed = JSON.stringify(doc) !== JSON.stringify(kenyaState.payload);
      update({ payload: doc, dirty: kenyaState.dirty || changed });
      await metaPut(draftKey(setId), { base_version_id: kenyaState.baseVersionId, payload: doc, sidecar: sidecar(), dirty: kenyaState.dirty, ts: Date.now() });
    },

    /** Uploads the document and records it as the next immutable version. */
    async saveVersion({ note, layers, lines }) {
      const body = JSON.stringify({ ...kenyaState.payload, [SIDECAR_KEY]: sidecar() });
      const bytes = new TextEncoder().encode(body);
      const hash = await sha256Hex(bytes.buffer);
      const path = `${projectId}/versions/${setId}/${hash}.json`;
      await api.upload(VERSIONS, path, new Blob([bytes], { type: "application/json" }), "application/json");
      const out = await api.rpc("qto_save_version", {
        p_set_id: setId, p_storage_path: path, p_sha256: hash, p_byte_size: bytes.byteLength, p_note: note || null,
        p_conditions: layers, p_measurements: lines,
      });
      update({ currentVersion: { id: out.id, version_no: out.version_no, sha256: hash, storage_path: path }, baseVersionId: out.id, dirty: false, status: "measured", reviewedBy: null, reviewedAt: null });
      await metaPut(draftKey(setId), { base_version_id: out.id, payload: kenyaState.payload, sidecar: sidecar(), dirty: false, ts: Date.now() });
      return out;
    },
  };
}

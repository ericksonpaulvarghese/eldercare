"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import {
  LAB_FILES_MAX,
  LAB_FILE_MAX_BYTES,
  LAB_FILE_TYPES,
  LAB_TESTS,
  blankLabValue as blankRow,
  buildLabValues,
  evaluateLabValue,
  findLabTest,
  labFilePath,
  labRangeText,
  type LabValueDraft,
} from "@eldercare/shared";
import { createClient } from "@/lib/supabase/client";

function todayIST(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** Admin and doctor: add a lab result with the report file(s) and its key values. */
export default function LabResultForm({ clientId, visits = [] }: {
  clientId: string; visits?: { id: string; label: string }[];
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("Blood test");
  const [testedOn, setTestedOn] = useState(todayIST());
  const [labName, setLabName] = useState("");
  const [notes, setNotes] = useState("");
  const [visitId, setVisitId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [rows, setRows] = useState<LabValueDraft[]>([blankRow()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const setRow = (i: number, patch: Partial<LabValueDraft>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function pickFiles(list: FileList | null) {
    setError(null);
    const picked = [...files, ...Array.from(list ?? [])];
    const bad = picked.find((f) => !LAB_FILE_TYPES.includes(f.type));
    if (bad) return setError(`${bad.name}: only PDF or photo (JPG, PNG) files.`);
    const big = picked.find((f) => f.size > LAB_FILE_MAX_BYTES);
    if (big) return setError(`${big.name} is larger than 10 MB.`);
    if (picked.length > LAB_FILES_MAX) return setError(`At most ${LAB_FILES_MAX} files per result.`);
    setFiles(picked);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!title.trim()) return setError("Give the result a title, for example Blood test.");
    if (!testedOn) return setError("Enter the date the test was done.");
    const built = buildLabValues(rows);
    if ("error" in built) return setError(built.error);
    if (!files.length && !built.values.length) return setError("Attach the report or enter at least one value.");
    setBusy(true);
    try {
      const supabase = createClient();
      const resultKey = crypto.randomUUID();
      const uploaded: { path: string; name: string; mime: string }[] = [];
      for (const f of files) {
        const path = labFilePath(clientId, resultKey, f.name);
        const { error: upErr } = await supabase.storage.from("lab-reports").upload(path, f, { contentType: f.type, upsert: false });
        if (upErr) throw new Error(`Could not upload ${f.name}: ${upErr.message}`);
        uploaded.push({ path, name: f.name, mime: f.type });
      }
      const { error: rpcErr } = await supabase.rpc("save_lab_result", {
        p: {
          ref: resultKey, client_id: clientId, visit_id: visitId || null, title: title.trim(), lab_name: labName.trim() || null,
          tested_on: testedOn, notes: notes.trim() || null, files: uploaded, values: built.values,
        },
      });
      if (rpcErr) throw new Error(rpcErr.message);
      setDone(built.abnormal ? "Saved. Values outside the normal range raised an alert to the care team and family." : "Saved. The family can see it now.");
      setTitle("Blood test");
      setLabName("");
      setNotes("");
      setVisitId("");
      setFiles([]);
      setRows([blankRow()]);
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn" onClick={() => setOpen(true)}>Add lab result</button>
        {done && <span className="text-sm text-green-700" role="status">{done}</span>}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="card space-y-4" aria-label="Add lab result">
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">Title
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder="e.g. Blood test" />
        </label>
        <label className="block text-sm">Test date
          <input className="input" type="date" value={testedOn} max={todayIST()} onChange={(e) => setTestedOn(e.target.value)} required />
        </label>
        <label className="block text-sm">Lab (optional)
          <input className="input" value={labName} onChange={(e) => setLabName(e.target.value)} placeholder="e.g. DDRC Kadavanthra" />
        </label>
      </div>
      {visits.length > 0 && (
        <label className="block text-sm">Taken at a visit (optional)
          <select className="input" value={visitId} onChange={(e) => setVisitId(e.target.value)}>
            <option value="">Not linked to a visit</option>
            {visits.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </label>
      )}

      <fieldset>
        <legend className="mb-1 text-sm font-medium">Report files</legend>
        <p className="mb-2 text-xs text-slate-500">PDF or photos of the printed report. Up to {LAB_FILES_MAX} files, 10 MB each.</p>
        <input ref={fileInput} type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp,image/heic"
          onChange={(e) => pickFiles(e.target.files)} className="text-sm" aria-label="Report files" />
        {files.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2">
                <span className="truncate">{f.name}</span>
                <span className="text-xs text-slate-500">{Math.ceil(f.size / 1024)} KB</span>
                <button type="button" className="text-xs text-red-700 hover:underline" onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-sm font-medium">Key values</legend>
        <p className="mb-2 text-xs text-slate-500">Copy the important numbers from the report. Leave the range blank to use the usual range; type the lab&apos;s range if it is printed.</p>
        <div className="space-y-2">
          {rows.map((r, i) => {
            const t = findLabTest(r.key);
            const num = Number(r.value.replace(",", "."));
            const ev = r.value.trim() && Number.isFinite(num)
              ? evaluateLabValue({ key: t?.key ?? null, value: num, refMin: r.refMin.trim() ? Number(r.refMin) : null, refMax: r.refMax.trim() ? Number(r.refMax) : null })
              : null;
            return (
              <div key={i} className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-6">
                <label className="col-span-2 block text-xs">Test
                  <select className="input" value={r.key} aria-label={`Test ${i + 1}`}
                    onChange={(e) => setRow(i, { key: e.target.value, name: "", unit: findLabTest(e.target.value)?.unit ?? "" })}>
                    <option value="">Choose a test</option>
                    {LAB_TESTS.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
                    <option value="other">Other test</option>
                  </select>
                </label>
                {r.key === "other" && (
                  <label className="col-span-2 block text-xs sm:col-span-1">Test name
                    <input className="input" value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} placeholder="e.g. ESR" />
                  </label>
                )}
                <label className="block text-xs">Value
                  <input className={`input ${ev && ev.flag !== "normal" ? "border-amber-500 bg-amber-50" : ""}`} inputMode="decimal"
                    value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} aria-label={`Value ${i + 1}`} />
                </label>
                <label className="block text-xs">Unit
                  <input className="input" value={r.unit} onChange={(e) => setRow(i, { unit: e.target.value })} placeholder={t?.unit ?? ""} />
                </label>
                <label className="block text-xs">Range low
                  <input className="input" inputMode="decimal" value={r.refMin} onChange={(e) => setRow(i, { refMin: e.target.value })}
                    placeholder={t?.min !== undefined ? String(t.min) : ""} />
                </label>
                <label className="block text-xs">Range high
                  <input className="input" inputMode="decimal" value={r.refMax} onChange={(e) => setRow(i, { refMax: e.target.value })}
                    placeholder={t?.max !== undefined ? String(t.max) : ""} />
                </label>
                <div className="col-span-2 flex items-center justify-between text-xs sm:col-span-6">
                  <span className={ev && ev.flag !== "normal" ? "font-medium text-amber-900" : "text-slate-500"}>
                    {ev ? (ev.flag === "normal" ? "Normal" : `${ev.severity === "urgent" ? "URGENT: " : ""}${ev.flag === "high" ? "High" : "Low"}`) : ""}
                    {t && !r.refMin && !r.refMax && labRangeText(t.min, t.max) ? ` · usual range ${labRangeText(t.min, t.max)} ${t.unit}` : ""}
                  </span>
                  {rows.length > 1 && (
                    <button type="button" className="text-red-700 hover:underline" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <button type="button" className="btn-secondary mt-2 text-sm" onClick={() => setRows((rs) => [...rs, blankRow()])}>Add another value</button>
      </fieldset>

      <label className="block text-sm">Notes for the family (optional)
        <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>

      {error && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800" role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn" disabled={busy}>{busy ? "Saving..." : "Save lab result"}</button>
        <button type="button" className="btn-secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

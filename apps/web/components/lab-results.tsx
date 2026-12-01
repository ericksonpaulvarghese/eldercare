import Link from "next/link";
import { formatInZone, labRangeText } from "@eldercare/shared";
import { createClient } from "@/lib/supabase/server";

export interface LabValueRow {
  id: string;
  position: number;
  test_name: string;
  value: number;
  unit: string | null;
  ref_min: number | null;
  ref_max: number | null;
  flag: "normal" | "low" | "high";
  severity: "watch" | "urgent" | null;
}
export interface LabFileRow {
  id: string;
  storage_path: string;
  file_name: string | null;
  mime_type: string | null;
}
export interface LabResultRow {
  id: string;
  client_id: string;
  visit_id: string | null;
  title: string;
  lab_name: string | null;
  tested_on: string;
  notes: string | null;
  abnormal_count: number;
  created_at: string;
  uploader: { full_name: string; role: string } | null;
  lab_result_values: LabValueRow[];
  lab_result_files: LabFileRow[];
}

export const LAB_RESULT_COLUMNS =
  "id, client_id, visit_id, title, lab_name, tested_on, notes, abnormal_count, created_at, uploader:profiles!lab_results_uploaded_by_fkey(full_name, role), lab_result_values(id, position, test_name, value, unit, ref_min, ref_max, flag, severity), lab_result_files(id, storage_path, file_name, mime_type)";

/** Short-lived links to the report files: they stay private (same rule as visit photos). */
export async function signLabFiles(results: LabResultRow[]): Promise<Map<string, string>> {
  const paths = results.flatMap((r) => r.lab_result_files.map((f) => f.storage_path));
  const signed = new Map<string, string>();
  if (!paths.length) return signed;
  const supabase = await createClient();
  const { data } = await supabase.storage.from("lab-reports").createSignedUrls(paths, 600);
  for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  return signed;
}

export function testedOnText(d: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
}

const FLAG_STYLE: Record<string, string> = {
  normal: "text-slate-800",
  low: "bg-amber-50 text-amber-900",
  high: "bg-amber-50 text-amber-900",
};

/** One lab result: key values with normal ranges and flags, the report files, and a way to ask about it. */
export function LabResultCard({ r, signed, timeZone, askHref, actions }: {
  r: LabResultRow; signed: Map<string, string>; timeZone: string; askHref?: string; actions?: React.ReactNode;
}) {
  const values = [...r.lab_result_values].sort((a, b) => a.position - b.position);
  return (
    <article id={`lab-${r.id}`} className={`card scroll-mt-4 ${r.abnormal_count ? "border-amber-300" : ""}`}>
      <header className="mb-2 flex flex-wrap items-baseline gap-2">
        <h3 className="font-medium">Lab result: {r.title}</h3>
        <span className="text-sm text-slate-500">
          Tested {testedOnText(r.tested_on)}{r.lab_name ? ` · ${r.lab_name}` : ""}
        </span>
        {r.abnormal_count > 0 ? (
          <span className="badge bg-amber-100 text-amber-900">{r.abnormal_count} outside normal range</span>
        ) : values.length > 0 ? (
          <span className="badge bg-green-100 text-green-800">All values normal</span>
        ) : null}
      </header>
      {values.length > 0 && (
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[22rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="px-1 py-1 font-normal">Test</th>
                <th className="px-1 py-1 font-normal">Result</th>
                <th className="px-1 py-1 font-normal">Normal range</th>
              </tr>
            </thead>
            <tbody>
              {values.map((v) => (
                <tr key={v.id} className={`border-t border-slate-100 ${FLAG_STYLE[v.flag]}`}>
                  <td className="px-1 py-1.5">{v.test_name}</td>
                  <td className="px-1 py-1.5 font-semibold">
                    {Number(v.value)} {v.unit && <span className="font-normal">{v.unit}</span>}
                    {v.flag !== "normal" && (
                      <span className={`ml-2 badge ${v.severity === "urgent" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>
                        {v.severity === "urgent" ? "Urgent" : ""} {v.flag === "high" ? "High" : "Low"}
                      </span>
                    )}
                  </td>
                  <td className="px-1 py-1.5 text-slate-500">{labRangeText(v.ref_min === null ? null : Number(v.ref_min), v.ref_max === null ? null : Number(v.ref_max)) || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{r.notes}</p>}
      {r.lab_result_files.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {r.lab_result_files.map((f, i) => {
            const url = signed.get(f.storage_path);
            if (!url) return null;
            const isImage = (f.mime_type ?? "").startsWith("image/");
            return isImage ? (
              <a key={f.id} href={url} target="_blank" rel="noreferrer" title="Open the report photo">
                <img src={url} alt={`Report page ${i + 1}`} className="h-28 w-28 rounded-lg border border-slate-200 object-cover" />
              </a>
            ) : (
              <a key={f.id} href={url} target="_blank" rel="noreferrer" className="btn-secondary text-sm">
                Open report{r.lab_result_files.length > 1 ? ` ${i + 1}` : ""} (PDF)
              </a>
            );
          })}
        </div>
      )}
      <footer className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500">
        <span>Added {formatInZone(r.created_at, timeZone)}{r.uploader?.full_name ? ` by ${r.uploader.full_name}` : ""}</span>
        {askHref && <Link href={askHref} className="font-medium text-brand-700 hover:underline">Ask a question about this result</Link>}
        {actions}
      </footer>
    </article>
  );
}

/** All lab results for a client, newest test first. */
export default async function LabResults({ clientId, timeZone, askBase, actions, limit = 50 }: {
  clientId: string; timeZone: string; askBase?: string; actions?: (r: LabResultRow) => React.ReactNode; limit?: number;
}) {
  const supabase = await createClient();
  const { data } = await supabase.from("lab_results").select(LAB_RESULT_COLUMNS).eq("client_id", clientId)
    .order("tested_on", { ascending: false }).order("created_at", { ascending: false }).limit(limit);
  const results = (data ?? []) as unknown as LabResultRow[];
  const signed = await signLabFiles(results);
  if (!results.length) return <p className="text-sm text-slate-500">No lab results yet.</p>;
  return (
    <div className="space-y-3">
      {results.map((r) => (
        <LabResultCard key={r.id} r={r} signed={signed} timeZone={timeZone}
          askHref={askBase ? `${askBase}&lab=${r.id}` : undefined} actions={actions?.(r)} />
      ))}
    </div>
  );
}

import { evaluateVitals, formatInZone, type VitalRanges } from "@eldercare/shared";
import Link from "next/link";
import { LAB_RESULT_COLUMNS, LabResultCard, signLabFiles, type LabResultRow } from "@/components/lab-results";
import { createClient } from "@/lib/supabase/server";

const MED_STYLE: Record<string, string> = {
  taken: "bg-green-100 text-green-800",
  missed: "bg-amber-100 text-amber-800",
  refused: "bg-red-100 text-red-700",
};

/**
 * Visit timeline with vitals, medicines, notes, photos, lab results and doctor notes (US-24).
 * askBase (family view) adds "Ask a question" links that open the message thread on that item.
 */
export default async function ClientTimeline({ clientId, timeZone, days = 30, askBase }: {
  clientId: string; timeZone: string; days?: number; askBase?: string;
}) {
  const supabase = await createClient();
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const [{ data: visits }, { data: client }, { data: doctorNotes }, { data: labData }] = await Promise.all([
    supabase
      .from("visits")
      .select("id, scheduled_at, status, check_in_at, check_out_at, notes, nurse_summary, nurse:profiles!visits_nurse_id_fkey(full_name), vitals(*), visit_photos(id, storage_path), medicine_checks(status, remaining_count, medicine:medicines(name))")
      .eq("client_id", clientId)
      .gte("scheduled_at", since)
      // A visit the nurse started early is shown straight away, not only once its booked time has passed.
      .or(`scheduled_at.lte.${new Date().toISOString()},check_in_at.not.is.null`)
      .neq("status", "cancelled")
      .order("scheduled_at", { ascending: false }),
    supabase.from("clients").select("vital_ranges").eq("id", clientId).single(),
    supabase.from("doctor_notes").select("advice, prescription_change, created_at, doctor:profiles(full_name)").eq("client_id", clientId).gte("created_at", since),
    supabase.from("lab_results").select(LAB_RESULT_COLUMNS).eq("client_id", clientId).gte("created_at", since).order("created_at", { ascending: false }),
  ]);
  const labs = (labData ?? []) as unknown as LabResultRow[];
  const labSigned = await signLabFiles(labs);
  const ranges = (client?.vital_ranges ?? null) as VitalRanges | null;

  // Short-lived signed links: photos stay private (US-13).
  const paths = (visits ?? []).flatMap((v) => (v.visit_photos as { storage_path: string }[]).map((p) => p.storage_path));
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from("visit-photos").createSignedUrls(paths, 600);
    for (const s of data ?? []) if (s.path && s.signedUrl) signed.set(s.path, s.signedUrl);
  }

  type Item = { at: string; node: React.ReactNode; key: string };
  const items: Item[] = [];
  for (const v of visits ?? []) {
    const vit = (v.vitals as Record<string, number | string | null>[])[0];
    const flagged = vit ? new Set(evaluateVitals(vit as never, ranges).map((f) => f.key)) : new Set<string>();
    const meds = v.medicine_checks as unknown as { status: string; remaining_count: number | null; medicine: { name: string } }[];
    const nurse = v.nurse as unknown as { full_name: string } | null;
    const mins = v.check_in_at && v.check_out_at ? Math.round((new Date(v.check_out_at).getTime() - new Date(v.check_in_at).getTime()) / 60000) : null;
    const show = (k: string, label: string, val: unknown, unit = "") =>
      val === null || val === undefined ? null : (
        <div key={k} className={`rounded-lg px-3 py-2 ${flagged.has(k) ? "bg-red-50 text-red-800" : "bg-slate-50"}`}>
          <div className="text-xs text-slate-500">{label}</div>
          <div className="text-lg font-semibold">{String(val)}<span className="text-xs font-normal"> {unit}</span></div>
        </div>
      );
    items.push({
      at: v.check_in_at ?? v.scheduled_at,
      key: v.id,
      node: (
        <article className="card">
          <header className="mb-2 flex flex-wrap items-baseline gap-2">
            <h3 className="font-medium">
              {v.status === "completed" ? "Home visit" : v.status === "missed" ? "Missed visit" : v.status === "in_progress" ? "Visit in progress" : "Scheduled visit"}
            </h3>
            <span className="text-sm text-slate-500">
              {formatInZone(v.check_in_at ?? v.scheduled_at, timeZone)}{nurse ? ` · ${nurse.full_name}` : ""}{mins !== null ? ` · ${mins} min` : ""}
            </span>
          </header>
          {v.status === "missed" && <p className="text-sm text-amber-800">This visit did not happen. The care team has been alerted.</p>}
          {v.nurse_summary && <p className="mb-2 font-medium">{v.nurse_summary}</p>}
          {vit && (
            <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
              {vit.bp_systolic !== null && (
                <div className={`col-span-1 rounded-lg px-3 py-2 ${flagged.has("bp_systolic") || flagged.has("bp_diastolic") ? "bg-red-50 text-red-800" : "bg-slate-50"}`}>
                  <div className="text-xs text-slate-500">BP</div>
                  <div className="text-lg font-semibold">{vit.bp_systolic}/{vit.bp_diastolic}</div>
                </div>
              )}
              {show("pulse", "Pulse", vit.pulse, "/min")}
              {show("spo2", "SpO2", vit.spo2, "%")}
              {show("blood_sugar", "Sugar", vit.blood_sugar, "mg/dL")}
              {show("temperature_c", "Temp", vit.temperature_c, "°C")}
              {show("weight_kg", "Weight", vit.weight_kg, "kg")}
            </div>
          )}
          {meds.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5 text-xs">
              {meds.map((m, i) => <span key={i} className={`badge ${MED_STYLE[m.status] ?? ""}`}>{m.medicine?.name}: {m.status}</span>)}
            </div>
          )}
          {v.notes && <p className="whitespace-pre-wrap text-sm text-slate-700">{v.notes}</p>}
          {(v.visit_photos as { id: string; storage_path: string }[]).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {(v.visit_photos as { id: string; storage_path: string }[]).map((p) =>
                signed.get(p.storage_path) ? (
                  <img key={p.id} src={signed.get(p.storage_path)} alt="Visit photo" className="h-28 w-28 rounded-lg object-cover"
                    draggable={false} />
                ) : null,
              )}
            </div>
          )}
          {askBase && v.status === "completed" && (
            <Link href={`${askBase}&visit=${v.id}`} className="mt-3 inline-block text-xs font-medium text-brand-700 hover:underline">
              Ask a question about this visit
            </Link>
          )}
        </article>
      ),
    });
  }
  for (const r of labs) {
    items.push({
      at: r.created_at,
      key: `lab-${r.id}`,
      node: <LabResultCard r={r} signed={labSigned} timeZone={timeZone} askHref={askBase ? `${askBase}&lab=${r.id}` : undefined} />,
    });
  }
  for (const n of doctorNotes ?? []) {
    items.push({
      at: n.created_at,
      key: `dn-${n.created_at}`,
      node: (
        <article className="card border-sky-200 bg-sky-50">
          <h3 className="mb-1 font-medium">Doctor&apos;s advice <span className="text-sm font-normal text-slate-500">· {formatInZone(n.created_at, timeZone)} · {(n.doctor as unknown as { full_name: string })?.full_name}</span></h3>
          <p className="text-sm">{n.advice}</p>
          {n.prescription_change && <p className="mt-1 text-sm"><b>Prescription change:</b> {n.prescription_change}</p>}
        </article>
      ),
    });
  }
  items.sort((a, b) => b.at.localeCompare(a.at));
  return (
    <div className="space-y-3">
      {items.map((i) => <div key={i.key}>{i.node}</div>)}
      {!items.length && <p className="text-sm text-slate-500">No visits in the last {days} days yet.</p>}
    </div>
  );
}

import SubmitButton from "@/components/submit-button";
import Link from "next/link";
import { evaluateVitals, formatInZone, VITAL_LABELS, type VitalRanges } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import { AlertStatus, AlertTimeline, SeverityBadge, type AlertRow } from "@/components/alert-view";
import { acknowledgeAlertAction, handleAlertAction } from "@/app/actions/alerts";
import { createClient } from "@/lib/supabase/server";

/** Alert with recent vitals and medicines, for admin and doctor (US-22, US-28). */
export default async function AlertDetail({ alert: a, back, timeZone, clientHref, sp }: {
  alert: AlertRow; back: string; timeZone: string; clientHref?: string; sp: { ok?: string; error?: string };
}) {
  const supabase = await createClient();
  const [{ data: vitals }, { data: meds }, { data: notes }, { data: client }] = await Promise.all([
    supabase.from("vitals").select("*").eq("client_id", a.client_id).order("recorded_at", { ascending: false }).limit(8),
    supabase.from("medicines").select("name, dose, timing, current_stock").eq("client_id", a.client_id).eq("is_active", true).order("name"),
    supabase.from("doctor_notes").select("advice, prescription_change, created_at, doctor:profiles(full_name)").eq("alert_id", a.id),
    supabase.from("clients").select("full_name, date_of_birth, conditions, allergies, vital_ranges, nearest_hospital, nearest_hospital_phone, ambulance_phone").eq("id", a.client_id).single(),
  ]);
  await supabase.rpc("log_client_view", { p_client: a.client_id, p_what: "alert" });
  const ranges = (client?.vital_ranges ?? null) as VitalRanges | null;

  return (
    <>
      <PageHeader title={a.title} subtitle={client?.full_name}
        actions={<div className="flex items-center gap-2"><SeverityBadge severity={a.severity} /><AlertStatus a={a} /></div>} />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section className="card">
            {a.details && <p className="mb-3 whitespace-pre-wrap">{a.details}</p>}
            {a.latitude !== null && a.longitude !== null && (
              <a className="text-sm text-brand-700 underline" target="_blank" rel="noreferrer"
                href={`https://maps.google.com/?q=${a.latitude},${a.longitude}`}>Open nurse&apos;s location in Maps</a>
            )}
            <div className="mt-4"><AlertTimeline a={a} timeZone={timeZone} /></div>
            {a.outcome && <p className="mt-3 rounded-lg bg-brand-50 p-3 text-sm"><b>Outcome:</b> {a.outcome}</p>}
            {(notes ?? []).map((n, i) => (
              <p key={i} className="mt-2 rounded-lg bg-sky-50 p-3 text-sm">
                <b>Doctor advice ({(n.doctor as unknown as { full_name: string })?.full_name}):</b> {n.advice}
                {n.prescription_change && <><br /><b>Prescription change:</b> {n.prescription_change}</>}
              </p>
            ))}
          </section>

          {a.status !== "handled" && (
            <section className="card space-y-3">
              {a.status === "open" && (
                <form action={acknowledgeAlertAction.bind(null, a.id, back)}>
                  <SubmitButton className="btn-secondary">I&apos;ve seen this (acknowledge)</SubmitButton>
                </form>
              )}
              <form action={handleAlertAction.bind(null, a.id, back)} className="space-y-3">
                <h2 className="font-medium">Close the alert</h2>
                <textarea name="outcome" className="input" rows={2} placeholder="What happened? e.g. Rechecked after 20 min, BP 150/90, resting" required />
                <textarea name="advice" className="input" rows={2} placeholder="Advice for nurse and family (optional, shown in the report)" />
                <input name="prescription_change" className="input" placeholder="Prescription change (optional)" />
                <SubmitButton className="btn">Mark handled</SubmitButton>
              </form>
            </section>
          )}
        </div>

        <div className="space-y-4">
          <section className="card text-sm">
            <h2 className="mb-2 font-medium">Client</h2>
            <p>{client?.conditions?.join(", ") || "No conditions recorded"}</p>
            {client?.allergies?.length ? <p className="font-medium text-red-700">Allergies: {client.allergies.join(", ")}</p> : null}
            <p className="mt-2 text-slate-600">{client?.nearest_hospital} {client?.nearest_hospital_phone && <a className="text-brand-700" href={`tel:${client.nearest_hospital_phone}`}>{client.nearest_hospital_phone}</a>}</p>
            {client?.ambulance_phone && <p>Ambulance: <a className="text-brand-700" href={`tel:${client.ambulance_phone}`}>{client.ambulance_phone}</a></p>}
            {clientHref && <Link className="mt-2 inline-block text-brand-700 underline" href={clientHref}>Open client</Link>}
          </section>
          <section className="card text-sm">
            <h2 className="mb-2 font-medium">Recent vitals</h2>
            <ul className="space-y-2">
              {(vitals ?? []).map((v) => {
                const flagged = new Set(evaluateVitals(v, ranges).map((f) => f.key));
                const cell = (k: keyof typeof VITAL_LABELS, val: unknown, suffix = "") =>
                  val === null || val === undefined ? null : <span className={flagged.has(k) ? "font-semibold text-red-700" : ""}>{String(val)}{suffix}</span>;
                return (
                  <li key={v.id} className="border-b border-slate-100 pb-1">
                    <div className="text-xs text-slate-500">{formatInZone(v.recorded_at, timeZone)}</div>
                    <div className="flex flex-wrap gap-x-3">
                      {v.bp_systolic && <span>BP {cell("bp_systolic", v.bp_systolic)}/{cell("bp_diastolic", v.bp_diastolic)}</span>}
                      {v.pulse && <span>Pulse {cell("pulse", v.pulse)}</span>}
                      {v.spo2 && <span>SpO2 {cell("spo2", v.spo2, "%")}</span>}
                      {v.blood_sugar && <span>Sugar {cell("blood_sugar", v.blood_sugar)}</span>}
                      {v.temperature_c && <span>Temp {cell("temperature_c", v.temperature_c, "°")}</span>}
                    </div>
                  </li>
                );
              })}
              {!vitals?.length && <li className="text-slate-500">None recorded.</li>}
            </ul>
          </section>
          <section className="card text-sm">
            <h2 className="mb-2 font-medium">Current medicines</h2>
            <ul className="space-y-1">
              {(meds ?? []).map((m) => <li key={m.name}>{m.name} <span className="text-slate-500">{m.dose} · {m.timing}</span></li>)}
              {!meds?.length && <li className="text-slate-500">None recorded.</li>}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

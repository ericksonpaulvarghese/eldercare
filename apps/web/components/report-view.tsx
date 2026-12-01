import { formatInZone, labRangeText } from "@eldercare/shared";
import { testedOnText } from "@/components/lab-results";
import TrendChart from "@/components/trend-chart";
import { APP_NAME } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

type Stat = { avg: number | null; min: number | null; max: number | null };
export interface ReportSummary {
  month: string;
  visits: { planned: number; completed: number; missed: number; extra: number; avg_minutes: number | null };
  adherence: { taken: number; missed: number; refused: number; percent: number | null };
  adherence_by_medicine: { name: string; percent: number }[];
  vitals: {
    readings: number; out_of_range: number;
    bp_systolic: Stat; bp_diastolic: Stat; pulse: Stat; spo2: Stat; blood_sugar: Stat;
    weight_kg: { first: number | null; last: number | null };
  };
  alerts: { raised_at: string; title: string; severity: string; status: string; outcome: string | null }[];
  doctor_notes: { at: string; doctor: string | null; advice: string; prescription_change: string | null }[];
  nurse_summaries: { at: string; summary: string }[];
  /** Missing in reports built before lab results existed. */
  lab_results?: {
    tested_on: string; title: string; lab_name: string | null; abnormal: number;
    values: { name: string; value: number; unit: string | null; ref_min: number | null; ref_max: number | null; flag: string }[];
  }[];
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-2xl font-semibold">{value}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

const fmt = (s: Stat) => (s.avg === null ? "-" : `${s.avg}`);
const range = (s: Stat) => (s.min === null ? undefined : `range ${s.min} to ${s.max}`);

/** The monthly care report (US-29). Printable; families save it as PDF. */
export default async function ReportView({ clientId, clientName, month, summary: s, nurseSummary, timeZone }: {
  clientId: string; clientName: string; month: string; summary: ReportSummary; nurseSummary: string | null; timeZone: string;
}) {
  const supabase = await createClient();
  const from = new Date(`${month}T00:00:00+05:30`);
  const to = new Date(from);
  to.setMonth(to.getMonth() + 1);
  const { data: vit } = await supabase.from("vitals").select("recorded_at, bp_systolic, bp_diastolic, blood_sugar")
    .eq("client_id", clientId).gte("recorded_at", from.toISOString()).lt("recorded_at", to.toISOString()).order("recorded_at");
  const chartEnd = Math.min(Date.now(), to.getTime());
  const days = Math.max(1, Math.ceil((chartEnd - from.getTime()) / 86400000));
  const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(from);
  const wt = s.vitals.weight_kg;

  return (
    <article className="space-y-4">
      <header className="card">
        <div className="text-sm text-brand-700">{APP_NAME}</div>
        <h1 className="text-2xl font-semibold">Monthly care report: {clientName}</h1>
        <p className="text-slate-500">{monthName}</p>
        {nurseSummary && <p className="mt-3 rounded-lg bg-brand-50 p-3">{nurseSummary}</p>}
      </header>

      <section className="card">
        <h2 className="mb-3 font-medium">Visits</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Visits done" value={`${s.visits.completed}/${s.visits.planned}`} sub={s.visits.extra ? `incl. ${s.visits.extra} extra` : undefined} />
          <Tile label="Missed" value={s.visits.missed} />
          <Tile label="Average visit" value={s.visits.avg_minutes !== null ? `${s.visits.avg_minutes} min` : "-"} />
          <Tile label="Medicine adherence" value={s.adherence.percent !== null ? `${s.adherence.percent}%` : "-"}
            sub={`${s.adherence.taken} taken, ${s.adherence.missed} missed, ${s.adherence.refused} refused`} />
        </div>
        {s.adherence_by_medicine.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-2 text-sm">
            {s.adherence_by_medicine.map((m) => <li key={m.name} className="badge bg-slate-100 text-slate-700">{m.name}: {m.percent}%</li>)}
          </ul>
        )}
      </section>

      <section className="card">
        <h2 className="mb-3 font-medium">Vitals ({s.vitals.readings} readings, {s.vitals.out_of_range} outside normal range)</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Tile label="Average BP" value={`${fmt(s.vitals.bp_systolic)}/${fmt(s.vitals.bp_diastolic)}`} sub={range(s.vitals.bp_systolic)} />
          <Tile label="Average pulse" value={fmt(s.vitals.pulse)} sub={range(s.vitals.pulse)} />
          <Tile label="Average SpO2" value={s.vitals.spo2.avg !== null ? `${s.vitals.spo2.avg}%` : "-"} sub={range(s.vitals.spo2)} />
          <Tile label="Average sugar" value={fmt(s.vitals.blood_sugar)} sub={range(s.vitals.blood_sugar)} />
          <Tile label="Weight" value={wt.last ?? "-"} sub={wt.first !== null && wt.last !== null ? `${(Number(wt.last) - Number(wt.first)).toFixed(1)} kg this month` : undefined} />
        </div>
      </section>

      {(vit ?? []).length > 0 && (
        <TrendChart title="Blood pressure this month" unit="mmHg" days={days} timeZone={timeZone} now={chartEnd}
          series={[
            { name: "Systolic", color: "#257de0", points: (vit ?? []).filter((v) => v.bp_systolic).map((v) => ({ t: v.recorded_at, v: v.bp_systolic! })) },
            { name: "Diastolic", color: "#f47230", points: (vit ?? []).filter((v) => v.bp_diastolic).map((v) => ({ t: v.recorded_at, v: v.bp_diastolic! })) },
          ]} />
      )}

      {(s.lab_results ?? []).length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-medium">Lab results</h2>
          <div className="space-y-3">
            {(s.lab_results ?? []).map((l, i) => (
              <div key={i}>
                <div className="text-sm"><b>{testedOnText(l.tested_on)}</b> · {l.title}{l.lab_name ? ` (${l.lab_name})` : ""}
                  {l.abnormal > 0 ? <span className="ml-2 badge bg-amber-100 text-amber-900">{l.abnormal} outside normal range</span> : null}</div>
                {l.values.length > 0 && (
                  <ul className="mt-1 flex flex-wrap gap-2 text-sm">
                    {l.values.map((v, j) => (
                      <li key={j} className={`badge ${v.flag === "normal" ? "bg-slate-100 text-slate-700" : "bg-amber-100 text-amber-900"}`}
                        title={labRangeText(v.ref_min, v.ref_max) ? `Normal: ${labRangeText(v.ref_min, v.ref_max)}` : undefined}>
                        {v.name}: {Number(v.value)}{v.unit ? ` ${v.unit}` : ""}{v.flag !== "normal" ? ` (${v.flag})` : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">The full reports are in the portal under Lab results.</p>
        </section>
      )}

      <section className="card">
        <h2 className="mb-2 font-medium">Alerts and outcomes</h2>
        {s.alerts.length ? (
          <ul className="space-y-2 text-sm">
            {s.alerts.map((a, i) => (
              <li key={i}><b>{formatInZone(a.raised_at, timeZone)}</b> · {a.severity === "urgent" ? "Urgent" : "Watch"}: {a.title}
                {a.outcome ? <span className="text-slate-600">. Outcome: {a.outcome}</span> : <span className="text-slate-500"> ({a.status})</span>}</li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">No alerts this month.</p>}
      </section>

      {s.doctor_notes.length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-medium">Doctor&apos;s notes</h2>
          <ul className="space-y-2 text-sm">
            {s.doctor_notes.map((n, i) => (
              <li key={i}><b>{formatInZone(n.at, timeZone)}</b>{n.doctor ? ` · ${n.doctor}` : ""}: {n.advice}
                {n.prescription_change && <> <b>Prescription:</b> {n.prescription_change}</>}</li>
            ))}
          </ul>
        </section>
      )}

      {s.nurse_summaries.length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-medium">Nurse&apos;s visit notes</h2>
          <ul className="space-y-1 text-sm">
            {s.nurse_summaries.map((n, i) => <li key={i}><b>{formatInZone(n.at, timeZone, { dateStyle: "medium", timeStyle: undefined })}</b>: {n.summary}</li>)}
          </ul>
        </section>
      )}
    </article>
  );
}

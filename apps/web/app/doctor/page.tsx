import Link from "next/link";
import { ageFrom, formatInZone } from "@eldercare/shared";
import { PageHeader } from "@/components/app-shell";
import { ALERT_SELECT, AlertStatus, SeverityBadge, type AlertRow } from "@/components/alert-view";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// US-28: escalated alerts for the doctor's clients, urgent first. Abnormal lab results count too:
// the doctor is told about them, so they must be on this list to be closed.
export default async function DoctorHome() {
  const me = await requireRole("doctor");
  const supabase = await createClient();
  const [{ data: alerts }, { data: clients }] = await Promise.all([
    supabase.from("alerts").select(ALERT_SELECT).neq("status", "handled").in("kind", ["vitals", "emergency", "lab_result", "other"]).order("raised_at", { ascending: false }),
    supabase.from("clients").select("id, full_name, date_of_birth, conditions, locality").order("full_name"),
  ]);
  const list = ((alerts ?? []) as unknown as AlertRow[]).sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "urgent" ? -1 : 1));
  return (
    <>
      <PageHeader title="Open alerts" subtitle="Urgent alerts for your clients. Close each one with an outcome." />
      <ul className="mb-8 space-y-2">
        {list.map((a) => (
          <li key={a.id}>
            <Link href={`/doctor/alerts/${a.id}`} className={`card flex flex-wrap items-center gap-3 hover:border-brand-500 ${a.severity === "urgent" ? "border-red-300" : ""}`}>
              <SeverityBadge severity={a.severity} />
              <span className="font-medium">{a.client?.full_name}: {a.title}</span>
              <span className="text-sm text-slate-500">{a.details}</span>
              <span className="ml-auto flex items-center gap-2 text-sm text-slate-500">{formatInZone(a.raised_at, me.timezone)} <AlertStatus a={a} /></span>
            </Link>
          </li>
        ))}
        {!list.length && <li className="card text-sm text-slate-500">No open alerts.</li>}
      </ul>
      <h2 className="mb-2 font-medium">Your clients</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {(clients ?? []).map((c) => (
          <Link key={c.id} href={`/doctor/clients/${c.id}`} className="card hover:border-brand-500">
            <div className="font-medium">{c.full_name}</div>
            <div className="text-sm text-slate-500">{[ageFrom(c.date_of_birth) && `${ageFrom(c.date_of_birth)} yrs`, c.locality].filter(Boolean).join(" · ")}</div>
            <div className="text-sm">{(c.conditions as string[]).join(", ")}</div>
          </Link>
        ))}
      </div>
    </>
  );
}

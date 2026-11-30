import Link from "next/link";
import { ageFrom, formatInZone } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import { SeverityBadge } from "@/components/alert-view";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyHome() {
  const me = await requireRole("family");
  const supabase = await createClient();
  const { data: links } = await supabase
    .from("family_links")
    .select("client:clients(id, full_name, date_of_birth, locality, status, nurse:profiles!clients_primary_nurse_id_fkey(full_name))")
    .eq("family_member_id", me.id);
  const parents = (links ?? []).map((l) => l.client as unknown as {
    id: string; full_name: string; date_of_birth: string | null; locality: string | null; status: string; nurse: { full_name: string } | null;
  });
  const ids = parents.map((p) => p.id);
  const now = new Date().toISOString();
  const [{ data: lastVisits }, { data: nextVisits }, { data: alerts }] = await Promise.all([
    supabase.from("visits").select("client_id, check_in_at, nurse_summary").in("client_id", ids).eq("status", "completed").order("check_in_at", { ascending: false }).limit(50),
    supabase.from("visits").select("client_id, scheduled_at").in("client_id", ids).eq("status", "scheduled").gte("scheduled_at", now).order("scheduled_at").limit(50),
    supabase.from("alerts").select("id, client_id, title, severity, status, raised_at").in("client_id", ids).neq("status", "handled").order("raised_at", { ascending: false }),
  ]);

  return (
    <>
      <PageHeader title={`Hello${me.full_name ? `, ${me.full_name}` : ""}`} subtitle={`Times are shown in your time zone (${me.timezone}).`} />
      {!parents.length && <Notice kind="info">Your account isn&apos;t linked to a parent yet. Please contact the care team.</Notice>}
      <div className="grid gap-4 md:grid-cols-2">
        {parents.map((p) => {
          const last = lastVisits?.find((v) => v.client_id === p.id);
          const next = nextVisits?.find((v) => v.client_id === p.id);
          const open = (alerts ?? []).filter((a) => a.client_id === p.id);
          return (
            <section key={p.id} className="card space-y-3">
              <div>
                <h2 className="text-lg font-semibold">{p.full_name}</h2>
                <p className="text-sm text-slate-500">{[ageFrom(p.date_of_birth) && `${ageFrom(p.date_of_birth)} yrs`, p.locality, p.nurse && `Nurse: ${p.nurse.full_name}`].filter(Boolean).join(" · ")}</p>
              </div>
              {open.map((a) => (
                <Link key={a.id} href={`/family/alerts/${a.id}`} className={`flex items-center gap-2 rounded-lg p-3 text-sm ${a.severity === "urgent" ? "bg-red-50" : "bg-amber-50"}`}>
                  <SeverityBadge severity={a.severity} /> <span className="font-medium">{a.title}</span>
                  <span className="ml-auto text-xs text-slate-500">{formatInZone(a.raised_at, me.timezone)}</span>
                </Link>
              ))}
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-lg bg-slate-50 p-3">
                  <dt className="text-xs text-slate-500">Last visit</dt>
                  <dd>{last?.check_in_at ? formatInZone(last.check_in_at, me.timezone) : "None yet"}</dd>
                  {last?.nurse_summary && <dd className="mt-1 text-slate-600">{last.nurse_summary}</dd>}
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <dt className="text-xs text-slate-500">Next visit</dt>
                  <dd>{next ? formatInZone(next.scheduled_at, me.timezone) : "Not scheduled"}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <Link href={`/family/${p.id}`} className="btn">Visit timeline</Link>
                <Link href={`/family/${p.id}/trends`} className="btn-secondary">Health trends</Link>
                <Link href={`/family/messages?client=${p.id}`} className="btn-secondary">Message care team</Link>
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}

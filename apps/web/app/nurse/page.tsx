import Link from "next/link";
import { googleMapsLink } from "@eldercare/shared";
import { PageHeader, StatusBadge } from "@/components/app-shell";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const TZ = "Asia/Kolkata";
const day = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));
const time = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

type MyClient = {
  id: string; full_name: string; status: string; address_line: string | null; locality: string | null;
  latitude: number | null; longitude: number | null; allergies: string[]; conditions: string[];
};
type UpcomingVisit = { id: string; client_id: string; scheduled_at: string; status: string; is_extra: boolean; full_name: string; locality: string | null };

/** The nurse's web home: who she looks after, and her visits for the coming week. */
export default async function NurseHome() {
  const profile = await requireRole("nurse");
  const supabase = await createClient();
  const now = new Date();
  const startOfToday = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(now)}T00:00:00+05:30`);
  const weekAhead = new Date(startOfToday.getTime() + 8 * 864e5);
  const [threads, clients, visits] = await Promise.all([
    supabase.rpc("nurse_message_threads"),
    supabase.from("clients").select("id, full_name, status, address_line, locality, latitude, longitude, allergies, conditions")
      .eq("primary_nurse_id", profile.id).in("status", ["draft", "active", "paused"]).order("full_name"),
    supabase.from("nurse_day_visits").select("id, client_id, scheduled_at, status, is_extra, full_name, locality")
      .eq("nurse_id", profile.id).neq("status", "cancelled")
      .gte("scheduled_at", startOfToday.toISOString()).lt("scheduled_at", weekAhead.toISOString()).order("scheduled_at"),
  ]);
  const unread = ((threads.data ?? []) as { unread: number }[]).reduce((n, t) => n + t.unread, 0);
  const mine = (clients.data ?? []) as MyClient[];
  const upcoming = (visits.data ?? []) as UpcomingVisit[];
  const nextVisit = new Map<string, string>();
  for (const v of upcoming) if (v.status === "scheduled" && !nextVisit.has(v.client_id)) nextVisit.set(v.client_id, v.scheduled_at);

  return (
    <>
      <PageHeader title={`Welcome${profile.full_name ? ", " + profile.full_name : ""}`}
        subtitle="Record visits, vitals, medicines and photos in the nurse Android app. It works without network." />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card" aria-label="Visits this week">
          <h2 className="mb-3 font-medium">Visits this week</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {upcoming.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="w-28 shrink-0 font-medium">{day(v.scheduled_at)}</span>
                <span className="w-16 shrink-0 text-slate-500">{time(v.scheduled_at)}</span>
                <span className="min-w-0 flex-1">{v.full_name}{v.locality ? <span className="text-slate-500"> · {v.locality}</span> : null}</span>
                {v.is_extra && <span className="badge bg-sky-100 text-sky-800">extra</span>}
                {v.status !== "scheduled" && <StatusBadge status={v.status} />}
              </li>
            ))}
            {!upcoming.length && (
              <li className="py-2 text-slate-500">
                {mine.some((c) => c.status === "active") ? "No visits booked for the next 7 days." : "No visits yet. They appear here once the office activates one of your clients."}
              </li>
            )}
          </ul>
        </section>

        <section className="card" aria-label="My clients">
          <h2 className="mb-3 font-medium">My clients <span className="text-sm font-normal text-slate-500">({mine.length})</span></h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {mine.map((c) => (
              <li key={c.id} className="py-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{c.full_name}</span>
                  {c.status !== "active" && <StatusBadge status={c.status} />}
                  <span className="ml-auto text-xs text-slate-500">
                    {nextVisit.has(c.id) ? `Next visit ${day(nextVisit.get(c.id)!)}, ${time(nextVisit.get(c.id)!)}` : c.status === "draft" ? "Visits start once the office activates" : c.status === "paused" ? "Visits paused" : "No visit this week"}
                  </span>
                </div>
                <div className="text-slate-500">
                  {[c.address_line, c.locality].filter(Boolean).join(", ")}
                  {c.latitude !== null && c.longitude !== null && (
                    <> · <a className="text-brand-700 underline" target="_blank" rel="noreferrer" href={googleMapsLink(c.latitude, c.longitude)}>Map</a></>
                  )}
                </div>
                {c.allergies.length > 0 && <div className="font-medium text-red-700">Allergies: {c.allergies.join(", ")}</div>}
                {c.conditions.length > 0 && <div className="text-slate-600">{c.conditions.join(", ")}</div>}
              </li>
            ))}
            {!mine.length && <li className="py-2 text-slate-500">No clients assigned to you yet. The office assigns them on the client&apos;s page.</li>}
          </ul>
        </section>

        <Link href="/nurse/messages" className="card block hover:bg-slate-50 lg:col-span-2">
          <div className="font-medium">Questions from families</div>
          <div className="text-sm text-slate-600">
            {unread > 0 ? `${unread} new question${unread > 1 ? "s" : ""} waiting for a reply` : "No new questions."}
          </div>
        </Link>
      </div>
    </>
  );
}

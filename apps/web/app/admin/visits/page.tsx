import SubmitButton from "@/components/submit-button";
import Link from "next/link";
import { PageHeader, StatusBadge } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { istTime, todayIST } from "@/lib/time";

// Day view of every nurse's visits (US-08, US-15).
export default async function VisitsBoard({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const { date: d } = await searchParams;
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayIST();
  const from = new Date(`${date}T00:00:00+05:30`);
  const to = new Date(from.getTime() + 86400000);
  const supabase = await createClient();
  const { data } = await supabase
    .from("visits")
    .select("id, scheduled_at, status, is_extra, check_in_at, check_out_at, check_in_distance_m, check_in_reason, client:clients(id, full_name, locality), nurse:profiles!visits_nurse_id_fkey(id, full_name)")
    .gte("scheduled_at", from.toISOString())
    .lt("scheduled_at", to.toISOString())
    .neq("status", "cancelled")
    .order("scheduled_at");

  type Row = {
    id: string; scheduled_at: string; status: string; is_extra: boolean; check_in_at: string | null; check_out_at: string | null;
    check_in_distance_m: number | null; check_in_reason: string | null;
    client: { id: string; full_name: string; locality: string | null }; nurse: { id: string; full_name: string } | null;
  };
  const rows = (data ?? []) as unknown as Row[];
  const byNurse = new Map<string, { name: string; rows: Row[] }>();
  for (const r of rows) {
    const key = r.nurse?.id ?? "none";
    if (!byNurse.has(key)) byNurse.set(key, { name: r.nurse?.full_name ?? "No nurse assigned", rows: [] });
    byNurse.get(key)!.rows.push(r);
  }
  const shift = (n: number) => {
    const [y, m, dd] = date.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10);
  };
  const prev = shift(-1);
  const next = shift(1);

  return (
    <>
      <PageHeader
        title="Visits"
        subtitle={`${rows.length} visit(s) · ${rows.filter((r) => r.status === "completed").length} done · ${rows.filter((r) => r.status === "missed").length} missed`}
        actions={
          <form className="flex items-center gap-2">
            <Link className="btn-secondary" href={`/admin/visits?date=${prev}`}>‹</Link>
            <input type="date" name="date" defaultValue={date} className="input w-40" />
            <SubmitButton className="btn-secondary">Go</SubmitButton>
            <Link className="btn-secondary" href={`/admin/visits?date=${next}`}>›</Link>
          </form>
        }
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {[...byNurse.values()].map((g) => (
          <section key={g.name} className="card">
            <h2 className="mb-2 font-medium">{g.name} <span className="text-sm font-normal text-slate-500">({g.rows.length})</span></h2>
            <ul className="divide-y divide-slate-100 text-sm">
              {g.rows.map((r) => {
                const late = r.status === "scheduled" && new Date(r.scheduled_at).getTime() < Date.now() - 3600000;
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="w-12 font-mono">{istTime(r.scheduled_at)}</span>
                    <Link href={`/admin/clients/${r.client.id}`} className="font-medium text-brand-700 hover:underline">{r.client.full_name}</Link>
                    <span className="text-slate-500">{r.client.locality}</span>
                    <span className="ml-auto flex items-center gap-2">
                      {r.check_in_distance_m !== null && r.check_in_distance_m > 200 && (
                        <span className="badge bg-amber-100 text-amber-800" title={r.check_in_reason ?? ""}>{r.check_in_distance_m} m away</span>
                      )}
                      {late ? <span className="badge bg-red-100 text-red-700">late</span> : <StatusBadge status={r.status} />}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {!rows.length && <p className="text-sm text-slate-500">No visits on this day.</p>}
      </div>
    </>
  );
}

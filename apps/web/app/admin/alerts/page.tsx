import Link from "next/link";
import { formatInZone } from "@eldercare/shared";
import { PageHeader } from "@/components/app-shell";
import { ALERT_SELECT, AlertStatus, SeverityBadge, type AlertRow } from "@/components/alert-view";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// US-22: every alert with its timeline.
export default async function AlertsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const me = await requireRole("admin");
  const { show } = await searchParams;
  const supabase = await createClient();
  let q = supabase.from("alerts").select(ALERT_SELECT).order("raised_at", { ascending: false }).limit(200);
  if (show !== "all") q = q.neq("status", "handled");
  const { data } = await q;
  const alerts = (data ?? []) as unknown as AlertRow[];
  const ackMins = alerts.filter((a) => a.acknowledged_at).map((a) => (new Date(a.acknowledged_at!).getTime() - new Date(a.raised_at).getTime()) / 60000);
  const median = ackMins.length ? ackMins.sort((a, b) => a - b)[Math.floor(ackMins.length / 2)] : null;

  return (
    <>
      <PageHeader
        title="Alerts"
        subtitle={median !== null ? `Median time to acknowledge: ${Math.round(median)} min` : undefined}
        actions={
          <div className="flex gap-2 text-sm">
            <Link href="/admin/alerts" className={show !== "all" ? "btn" : "btn-secondary"}>Open</Link>
            <Link href="/admin/alerts?show=all" className={show === "all" ? "btn" : "btn-secondary"}>All</Link>
          </div>
        }
      />
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">Raised</th>
              <th className="px-4 py-2 font-medium">Client</th>
              <th className="px-4 py-2 font-medium">Alert</th>
              <th className="px-4 py-2 font-medium">Severity</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {alerts.map((a) => (
              <tr key={a.id} className={`border-b border-slate-100 last:border-0 ${a.severity === "urgent" && a.status === "open" ? "bg-red-50" : ""}`}>
                <td className="whitespace-nowrap px-4 py-2">{formatInZone(a.raised_at, me.timezone)}</td>
                <td className="px-4 py-2">{a.client?.full_name}</td>
                <td className="px-4 py-2"><Link className="font-medium text-brand-700 hover:underline" href={`/admin/alerts/${a.id}`}>{a.title}</Link>
                  {a.details && <div className="text-xs text-slate-500">{a.details}</div>}</td>
                <td className="px-4 py-2"><SeverityBadge severity={a.severity} /></td>
                <td className="px-4 py-2"><AlertStatus a={a} /></td>
              </tr>
            ))}
            {!alerts.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No open alerts.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

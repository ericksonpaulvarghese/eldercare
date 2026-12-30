import Link from "next/link";
import { PageHeader } from "@/components/app-shell";
import { inr } from "@/components/invoice-view";
import { createClient } from "@/lib/supabase/server";

interface Dashboard {
  today: { total: number; completed: number; in_progress: number; late: number; upcoming: number };
  missed_7d: number;
  alerts: { urgent_open: number; open: number; escalated_open: number };
  invoices: { overdue_count: number; overdue_inr: number; unpaid_inr: number; paid_this_month_inr: number };
  clients: { active: number; draft: number };
  nurses: { id: string; name: string; active_clients: number; cap: number; today_total: number; today_done: number }[];
  unread_messages: number;
}

function Tile({ label, value, href, tone = "plain", sub }: { label: string; value: React.ReactNode; href: string; tone?: "plain" | "bad" | "warn"; sub?: string }) {
  const ring = tone === "bad" ? "border-red-300 bg-red-50" : tone === "warn" ? "border-amber-300 bg-amber-50" : "";
  return (
    <Link href={href} className={`card hover:border-brand-500 ${ring}`}>
      <div className={`text-3xl font-semibold ${tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-800" : "text-brand-700"}`}>{value}</div>
      <div className="mt-1 text-sm text-slate-700">{label}</div>
      {sub && <div className="text-xs text-slate-500">{sub}</div>}
    </Link>
  );
}

// US-31: one screen to run the day.
export default async function OwnerDashboard() {
  const supabase = await createClient();
  const [{ data, error }, drafts, invitedNurses, enquiries] = await Promise.all([
    supabase.rpc("owner_dashboard"),
    supabase.from("clients").select("id, full_name, consent_document_path, plan_id, primary_nurse_id, latitude").eq("status", "draft").order("created_at", { ascending: false }).limit(5),
    supabase.from("invitations").select("full_name").eq("role", "nurse").eq("status", "pending"),
    supabase.from("enquiries").select("id", { count: "exact", head: true }).eq("status", "new"),
  ]);
  if (error || !data) return <p className="text-sm text-red-700">{error?.message ?? "Could not load the dashboard."}</p>;
  const d = data as Dashboard;
  const pct = d.today.total ? Math.round((d.today.completed / d.today.total) * 100) : 0;
  return (
    <>
      <PageHeader title="Today" subtitle={`${d.clients.active} active clients${d.clients.draft ? ` · ${d.clients.draft} still to set up` : ""}`} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Visits done today" value={`${d.today.completed}/${d.today.total}`} href="/admin/visits"
          sub={`${d.today.in_progress} in progress · ${d.today.upcoming} still to come`} />
        <Tile label="Late visits (no check-in after 60 min)" value={d.today.late} href="/admin/visits" tone={d.today.late ? "bad" : "plain"}
          sub={`${d.missed_7d} missed in the last 7 days`} />
        <Tile label="Open alerts" value={d.alerts.open} href="/admin/alerts" tone={d.alerts.urgent_open ? "bad" : d.alerts.open ? "warn" : "plain"}
          sub={`${d.alerts.urgent_open} urgent${d.alerts.escalated_open ? ` · ${d.alerts.escalated_open} escalated` : ""}`} />
        <Tile label="Overdue invoices" value={d.invoices.overdue_count} href="/admin/billing" tone={d.invoices.overdue_count ? "warn" : "plain"}
          sub={`${inr(d.invoices.overdue_inr)} overdue · ${inr(d.invoices.paid_this_month_inr)} paid this month`} />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <h2 className="mb-3 font-medium">Nurse load</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-slate-500"><tr><th className="py-1 font-medium">Nurse</th><th className="py-1 font-medium">Today</th><th className="py-1 font-medium">Active clients</th></tr></thead>
            <tbody>
              {d.nurses.map((n) => (
                <tr key={n.id} className="border-t border-slate-100">
                  <td className="py-2">{n.name}</td>
                  <td className="py-2">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${n.today_done} of ${n.today_total} done`}>
                        <div className="h-full rounded-full bg-brand-600" style={{ width: `${n.today_total ? (n.today_done / n.today_total) * 100 : 0}%` }} />
                      </div>
                      <span>{n.today_done}/{n.today_total}</span>
                    </div>
                  </td>
                  <td className={`py-2 ${n.active_clients > n.cap ? "font-medium text-amber-800" : ""}`}>{n.active_clients} / {n.cap}</td>
                </tr>
              ))}
              {!d.nurses.length && (
                <tr><td colSpan={3} className="py-4 text-slate-500">
                  {invitedNurses.data?.length
                    ? `${invitedNurses.data.map((i) => i.full_name).join(", ")} invited, not signed in yet.`
                    : <>No nurses yet. <Link className="text-brand-700 underline" href="/admin/team">Invite one from Team</Link>.</>}
                </td></tr>
              )}
            </tbody>
          </table>
        </section>
        <section className="card space-y-2 text-sm">
          <h2 className="font-medium">Also waiting</h2>
          <Link href="/admin/enquiries" className={`flex justify-between rounded-lg p-3 ${enquiries.count ? "bg-amber-50 hover:bg-amber-100" : "bg-slate-50 hover:bg-slate-100"}`}><span>New enquiries from the website</span><b>{enquiries.count ?? "-"}</b></Link>
          <Link href="/admin/messages" className="flex justify-between rounded-lg bg-slate-50 p-3 hover:bg-slate-100"><span>Unread family messages</span><b>{d.unread_messages}</b></Link>
          <Link href="/admin/billing" className="flex justify-between rounded-lg bg-slate-50 p-3 hover:bg-slate-100"><span>Unpaid this month</span><b>{inr(d.invoices.unpaid_inr)}</b></Link>
          {(drafts.data ?? []).length > 0 && (
            <div className="rounded-lg bg-amber-50 p-3">
              <div className="mb-1 font-medium text-amber-900">New clients to finish setting up</div>
              <ul className="space-y-1">
                {(drafts.data ?? []).map((c) => {
                  const done = [c.consent_document_path, c.plan_id, c.primary_nurse_id, c.latitude !== null].filter(Boolean).length;
                  return (
                    <li key={c.id} className="flex justify-between gap-2">
                      <Link href={`/admin/clients/${c.id}`} className="text-brand-700 underline">{c.full_name}</Link>
                      <span className="text-xs text-slate-500">{done} of 4 done</span>
                    </li>
                  );
                })}
              </ul>
              {d.clients.draft > 5 && <Link href="/admin/clients?status=draft" className="mt-1 block text-xs text-brand-700 underline">See all {d.clients.draft}</Link>}
            </div>
          )}
          <p className="pt-2 text-xs text-slate-500">Visit progress overall: {pct}% of today&apos;s visits done.</p>
        </section>
      </div>
    </>
  );
}

import SubmitButton from "@/components/submit-button";
import Link from "next/link";
import { Notice, PageHeader, StatusBadge } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { buildReportsAction } from "./actions";

function lastMonth(): string {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  now.setDate(1);
  now.setMonth(now.getMonth() - 1);
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

// US-29: reports are built on the 1st; admin reviews and sends.
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ month?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : lastMonth();
  const supabase = await createClient();
  const { data } = await supabase.from("monthly_reports").select("id, status, sent_at, summary, client:clients(full_name)")
    .eq("month", `${month}-01`).order("status");
  return (
    <>
      <PageHeader title="Monthly reports" subtitle="Built automatically on the 1st. Review each one, add a note, then send."
        actions={
          <form action={buildReportsAction} className="flex gap-2">
            <input type="month" name="month" defaultValue={month} className="input w-44" />
            <SubmitButton className="btn-secondary">Build / refresh</SubmitButton>
          </form>
        } />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
            <tr><th className="px-4 py-2 font-medium">Client</th><th className="px-4 py-2 font-medium">Visits</th><th className="px-4 py-2 font-medium">Adherence</th><th className="px-4 py-2 font-medium">Alerts</th><th className="px-4 py-2 font-medium">Status</th></tr>
          </thead>
          <tbody>
            {(data ?? []).map((r) => {
              const s = r.summary as { visits?: { completed: number; planned: number }; adherence?: { percent: number | null }; alerts?: unknown[] };
              return (
                <tr key={r.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2"><Link className="font-medium text-brand-700 hover:underline" href={`/admin/reports/${r.id}`}>{(r.client as unknown as { full_name: string })?.full_name}</Link></td>
                  <td className="px-4 py-2">{s.visits ? `${s.visits.completed}/${s.visits.planned}` : "-"}</td>
                  <td className="px-4 py-2">{s.adherence?.percent ?? "-"}{s.adherence?.percent != null ? "%" : ""}</td>
                  <td className="px-4 py-2">{s.alerts?.length ?? 0}</td>
                  <td className="px-4 py-2"><StatusBadge status={r.status === "sent" ? "accepted" : "pending"} /> <span className="text-xs text-slate-500">{r.status}</span></td>
                </tr>
              );
            })}
            {!data?.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No reports for {month}. Use Build to create them.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

import SubmitButton from "@/components/submit-button";
import { notFound } from "next/navigation";
import { Notice } from "@/components/app-shell";
import PrintButton from "@/components/print-button";
import ReportView, { type ReportSummary } from "@/components/report-view";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { sendReportAction } from "../actions";

export default async function AdminReport({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const me = await requireRole("admin");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: r } = await supabase.from("monthly_reports").select("*, client:clients(full_name)").eq("id", id).maybeSingle();
  if (!r) notFound();
  return (
    <>
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      <div className="mb-4 flex flex-wrap items-end gap-3 print:hidden">
        {r.status !== "sent" ? (
          <form action={sendReportAction.bind(null, id)} className="flex flex-1 flex-wrap items-end gap-2">
            <label className="flex-1"><span className="label">Note for the family (shown at the top)</span>
              <textarea name="nurse_summary" rows={2} className="input" defaultValue={r.nurse_summary ?? ""} placeholder="e.g. Amma had a stable month. BP slightly high mid-month, now normal." /></label>
            <SubmitButton className="btn">Approve and send</SubmitButton>
          </form>
        ) : (
          <p className="flex-1 text-sm text-slate-500">Sent to the family.</p>
        )}
        <PrintButton />
      </div>
      <ReportView clientId={r.client_id} clientName={(r.client as { full_name: string }).full_name} month={r.month}
        summary={r.summary as ReportSummary} nurseSummary={r.nurse_summary} timeZone={me.timezone} />
    </>
  );
}

import { notFound } from "next/navigation";
import PrintButton from "@/components/print-button";
import ReportView, { type ReportSummary } from "@/components/report-view";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyReport({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireRole("family");
  const { id } = await params;
  const supabase = await createClient();
  const { data: r } = await supabase.from("monthly_reports").select("*, client:clients(full_name)").eq("id", id).maybeSingle();
  if (!r) notFound();
  return (
    <>
      <div className="mb-4 flex justify-end print:hidden"><PrintButton /></div>
      <ReportView clientId={r.client_id} clientName={(r.client as { full_name: string }).full_name} month={r.month}
        summary={r.summary as ReportSummary} nurseSummary={r.nurse_summary} timeZone={me.timezone} />
    </>
  );
}

import SubmitButton from "@/components/submit-button";
import { notFound } from "next/navigation";
import { Notice, PageHeader } from "@/components/app-shell";
import { ALERT_SELECT, AlertTimeline, SeverityBadge, type AlertRow } from "@/components/alert-view";
import { acknowledgeAlertAction } from "@/app/actions/alerts";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyAlert({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const me = await requireRole("family");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("alerts").select(ALERT_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const a = data as unknown as AlertRow;
  const { data: notes } = await supabase.from("doctor_notes").select("advice, prescription_change").eq("alert_id", id);
  return (
    <>
      <PageHeader title={a.title} subtitle={a.client?.full_name} actions={<SeverityBadge severity={a.severity} />} />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      <section className="card space-y-4">
        {a.details && <p>{a.details}</p>}
        <AlertTimeline a={a} timeZone={me.timezone} />
        {a.outcome && <p className="rounded-lg bg-brand-50 p-3 text-sm"><b>What happened:</b> {a.outcome}</p>}
        {(notes ?? []).map((n, i) => <p key={i} className="rounded-lg bg-sky-50 p-3 text-sm"><b>Doctor&apos;s advice:</b> {n.advice}</p>)}
        {a.status === "open" && (
          <form action={acknowledgeAlertAction.bind(null, id, `/family/alerts/${id}`)}>
            <SubmitButton className="btn">I&apos;ve seen this</SubmitButton>
          </form>
        )}
        {a.status !== "handled" && <p className="text-sm text-slate-500">The care team is handling this. You&apos;ll be told the outcome here and by WhatsApp.</p>}
      </section>
    </>
  );
}

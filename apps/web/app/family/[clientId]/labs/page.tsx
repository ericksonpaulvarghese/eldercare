import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app-shell";
import LabResults from "@/components/lab-results";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// Lab reports uploaded by the nurse, doctor or admin, with key values flagged against the normal range.
export default async function FamilyLabs({ params }: { params: Promise<{ clientId: string }> }) {
  const me = await requireRole("family");
  const { clientId } = await params;
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("full_name").eq("id", clientId).maybeSingle();
  if (!c) notFound();
  await supabase.rpc("log_client_view", { p_client: clientId, p_what: "family_lab_results" });
  return (
    <>
      <PageHeader title={c.full_name} subtitle="Lab results. Values outside the normal range are highlighted and the care team is alerted."
        actions={<div className="flex flex-wrap gap-2 text-sm">
          <Link className="btn-secondary" href={`/family/${clientId}`}>Timeline</Link>
          <Link className="btn-secondary" href={`/family/${clientId}/trends`}>Trends</Link>
        </div>} />
      <LabResults clientId={clientId} timeZone={me.timezone} askBase={`/family/messages?client=${clientId}`} />
    </>
  );
}

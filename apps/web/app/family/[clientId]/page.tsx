import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app-shell";
import ClientTimeline from "@/components/client-timeline";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyTimeline({ params, searchParams }: { params: Promise<{ clientId: string }>; searchParams: Promise<{ days?: string }> }) {
  const me = await requireRole("family");
  const { clientId } = await params;
  const days = (await searchParams).days === "90" ? 90 : 30;
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("full_name").eq("id", clientId).maybeSingle();
  if (!c) notFound();
  await supabase.rpc("log_client_view", { p_client: clientId, p_what: "family_timeline" });
  return (
    <>
      <PageHeader title={c.full_name} subtitle="Visit timeline"
        actions={<div className="flex flex-wrap gap-2 text-sm">
          <Link className={days === 30 ? "btn" : "btn-secondary"} href={`/family/${clientId}`}>30 days</Link>
          <Link className={days === 90 ? "btn" : "btn-secondary"} href={`/family/${clientId}?days=90`}>90 days</Link>
          <Link className="btn-secondary" href={`/family/${clientId}/trends`}>Trends</Link>
          <Link className="btn-secondary" href={`/family/${clientId}/labs`}>Lab results</Link>
        </div>} />
      <ClientTimeline clientId={clientId} timeZone={me.timezone} days={days} askBase={`/family/messages?client=${clientId}`} />
    </>
  );
}

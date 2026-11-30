import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/app-shell";
import ClientTrends from "@/components/client-trends";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyTrends({ params, searchParams }: { params: Promise<{ clientId: string }>; searchParams: Promise<{ days?: string }> }) {
  const me = await requireRole("family");
  const { clientId } = await params;
  const days = (await searchParams).days === "90" ? 90 : 30;
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("full_name").eq("id", clientId).maybeSingle();
  if (!c) notFound();
  return (
    <>
      <PageHeader title={c.full_name} subtitle="Health trends. The shaded band is the normal range set by the doctor."
        actions={<div className="flex gap-2 text-sm">
          <Link className={days === 30 ? "btn" : "btn-secondary"} href={`/family/${clientId}/trends`}>30 days</Link>
          <Link className={days === 90 ? "btn" : "btn-secondary"} href={`/family/${clientId}/trends?days=90`}>90 days</Link>
        </div>} />
      <ClientTrends clientId={clientId} timeZone={me.timezone} days={days} />
    </>
  );
}

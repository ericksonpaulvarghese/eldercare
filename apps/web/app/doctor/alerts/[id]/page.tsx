import { notFound } from "next/navigation";
import AlertDetail from "@/components/alert-detail";
import { ALERT_SELECT, type AlertRow } from "@/components/alert-view";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function DoctorAlert({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const me = await requireRole("doctor");
  const { id } = await params;
  const supabase = await createClient();
  const { data } = await supabase.from("alerts").select(ALERT_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const a = data as unknown as AlertRow;
  return <AlertDetail alert={a} back={`/doctor/alerts/${id}`} timeZone={me.timezone} clientHref={`/doctor/clients/${a.client_id}`} sp={await searchParams} />;
}

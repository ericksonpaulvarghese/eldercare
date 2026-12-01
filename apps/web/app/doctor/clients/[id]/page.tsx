import { notFound } from "next/navigation";
import type { VitalRanges } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import ClientMedicines, { type MedicineRow } from "@/components/client-medicines";
import ClientTimeline from "@/components/client-timeline";
import ClientTrends from "@/components/client-trends";
import LabResultForm from "@/components/lab-result-form";
import LabResults from "@/components/lab-results";
import RangesForm from "@/components/ranges-form";
import { setRangesAction } from "@/app/actions/alerts";
import { saveMedicineAction, stopMedicineAction } from "@/app/admin/clients/actions";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function DoctorClient({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const me = await requireRole("doctor");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("full_name, conditions, allergies, health_history, vital_ranges").eq("id", id).maybeSingle();
  if (!c) notFound();
  await supabase.rpc("log_client_view", { p_client: id, p_what: "doctor_client" });
  const { data: meds } = await supabase.from("medicines").select("*").eq("client_id", id).order("name");
  const back = `/doctor/clients/${id}`;
  return (
    <>
      <PageHeader title={c.full_name} subtitle={(c.conditions as string[]).join(", ")} />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {(c.allergies as string[]).length > 0 && <Notice kind="warn">Allergies: {(c.allergies as string[]).join(", ")}</Notice>}
      <div className="space-y-6">
        <ClientTrends clientId={id} timeZone={me.timezone} days={90} />
        <section className="card" id="labs">
          <h2 className="mb-3 font-medium">Lab results</h2>
          <div className="mb-4"><LabResultForm clientId={id} /></div>
          <LabResults clientId={id} timeZone={me.timezone} limit={20} />
        </section>
        <RangesForm ranges={c.vital_ranges as VitalRanges | null} action={setRangesAction.bind(null, id, back)} />
        <ClientMedicines medicines={(meds ?? []) as MedicineRow[]}
          add={saveMedicineAction.bind(null, id, null)}
          save={(m) => saveMedicineAction.bind(null, id, m)}
          stop={(m) => stopMedicineAction.bind(null, id, m)} />
        <div>
          <h2 className="mb-2 font-medium">Recent visits</h2>
          <ClientTimeline clientId={id} timeZone={me.timezone} days={30} />
        </div>
      </div>
    </>
  );
}

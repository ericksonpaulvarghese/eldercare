import SubmitButton from "@/components/submit-button";
import type { Plan } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { savePlanAction } from "./actions";

function PlanRow({ plan }: { plan?: Plan }) {
  return (
    <form action={savePlanAction.bind(null, plan?.id ?? null)} className="grid items-end gap-2 sm:grid-cols-7">
      <label className="sm:col-span-2"><span className="label">Name</span><input name="name" className="input" defaultValue={plan?.name} required /></label>
      <label><span className="label">Visits/week</span><input name="visits_per_week" type="number" min={1} max={14} className="input" defaultValue={plan?.visits_per_week ?? 2} /></label>
      <label><span className="label">₹/month</span><input name="monthly_price_inr" type="number" min={0} step="1" className="input" defaultValue={plan?.monthly_price_inr} required /></label>
      <label><span className="label">₹/extra visit</span><input name="extra_visit_price_inr" type="number" min={0} className="input" defaultValue={plan?.extra_visit_price_inr ?? 0} /></label>
      <label><span className="label">GST %</span><input name="gst_percent" type="number" min={0} max={28} className="input" defaultValue={plan?.gst_percent ?? 18} /></label>
      <div className="flex items-center gap-2">
        {plan && <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="is_active" defaultChecked={plan.is_active} /> Active</label>}
        <SubmitButton className={plan ? "btn-secondary" : "btn"}>{plan ? "Save" : "Add"}</SubmitButton>
      </div>
    </form>
  );
}

export default async function PlansPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: plans } = await supabase.from("plans").select("*").order("visits_per_week");
  return (
    <>
      <PageHeader title="Plans" subtitle="Monthly care plans. Prices are placeholders until you set your own." />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      <div className="space-y-4">
        {(plans ?? []).map((p) => <div key={p.id} className="card"><PlanRow plan={p as Plan} /></div>)}
        <div className="card border-dashed"><h2 className="mb-2 font-medium">New plan</h2><PlanRow /></div>
      </div>
    </>
  );
}

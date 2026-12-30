import { formatInZone } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import SubmitButton from "@/components/submit-button";
import { requireRole } from "@/lib/auth";
import { ENQUIRY_STATUSES } from "@/lib/enquiry";
import { createClient } from "@/lib/supabase/server";
import { setEnquiryStatusAction } from "./actions";

const LABEL: Record<string, string> = { new: "New", contacted: "Contacted", customer: "Became a customer", closed: "Closed" };

// People who asked for a call on the public page.
export default async function EnquiriesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const me = await requireRole("admin");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data, error } = await supabase.from("enquiries").select("id, created_at, name, phone, place, message, source, language, status")
    .order("created_at", { ascending: false }).limit(200);
  const rows = [...(data ?? [])].sort((a, b) => Number(b.status === "new") - Number(a.status === "new"));
  return (
    <>
      <PageHeader title="Enquiries" subtitle="People who asked for a call on the website. New ones are on top." />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {error && <Notice kind="error">Enquiries could not be loaded. If this is the first time, run update-8.sql in the Supabase SQL Editor. ({error.message})</Notice>}
      {!error && !rows.length && <p className="text-sm text-slate-500">No enquiries yet.</p>}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className={`card flex flex-wrap items-start gap-4 ${r.status === "new" ? "border-amber-300" : ""}`}>
            <div className="min-w-0 flex-1 basis-64">
              <h2 className="font-medium break-words">{r.name}</h2>
              <p className="text-sm text-slate-700 break-words">Parents in {r.place}</p>
              {r.message && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{r.message}</p>}
              <p className="mt-2 text-xs text-slate-500">
                {formatInZone(r.created_at, me.timezone)} · wrote in {r.language === "en" ? "English" : "Malayalam"}{r.source ? ` · from ${r.source}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a className="btn" href={`tel:${r.phone}`}>Call {r.phone}</a>
              <a className="btn-secondary" href={`https://wa.me/${r.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer">WhatsApp</a>
            </div>
            <form action={setEnquiryStatusAction.bind(null, r.id)} className="flex items-center gap-2">
              <select name="status" defaultValue={r.status} key={r.status} className="input" aria-label={`Status of ${r.name}`}>
                {ENQUIRY_STATUSES.map((s) => <option key={s} value={s}>{LABEL[s]}</option>)}
              </select>
              <SubmitButton className="btn-secondary">Save</SubmitButton>
            </form>
          </li>
        ))}
      </ul>
    </>
  );
}

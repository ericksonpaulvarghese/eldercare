import SubmitButton from "@/components/submit-button";
import Link from "next/link";
import { Notice, PageHeader } from "@/components/app-shell";
import { inr } from "@/components/invoice-view";
import { razorpayConfigured } from "@/lib/razorpay";
import { createClient } from "@/lib/supabase/server";
import { raiseInvoicesAction } from "./actions";

const STATUS: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700", sent: "bg-sky-100 text-sky-800", paid: "bg-green-100 text-green-800",
  overdue: "bg-red-100 text-red-700", void: "bg-slate-200 text-slate-600",
};

function thisMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(new Date());
}

// US-30
export default async function BillingPage({ searchParams }: { searchParams: Promise<{ month?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : thisMonth();
  const supabase = await createClient();
  const { data } = await supabase.from("invoices").select("id, number, status, total_inr, due_on, reminders_sent, client:clients(full_name)")
    .eq("period_month", `${month}-01`).order("number");
  const rows = data ?? [];
  const sum = (st: string[]) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + Number(r.total_inr), 0);
  return (
    <>
      <PageHeader title="Billing" subtitle={`Paid ${inr(sum(["paid"]))} · unpaid ${inr(sum(["sent", "overdue"]))} · overdue ${inr(sum(["overdue"]))}`}
        actions={
          <form action={raiseInvoicesAction} className="flex gap-2">
            <input type="month" name="month" defaultValue={month} className="input w-44" />
            <SubmitButton className="btn-secondary">Raise / refresh invoices</SubmitButton>
          </form>
        } />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {!razorpayConfigured() && <Notice kind="info">Razorpay keys aren&apos;t set, so invoices go out without a payment link and you mark them paid by hand.</Notice>}
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
            <tr><th className="px-4 py-2 font-medium">Invoice</th><th className="px-4 py-2 font-medium">Client</th><th className="px-4 py-2 text-right font-medium">Total</th><th className="px-4 py-2 font-medium">Due</th><th className="px-4 py-2 font-medium">Status</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100 last:border-0">
                <td className="px-4 py-2"><Link className="font-medium text-brand-700 hover:underline" href={`/admin/billing/${r.id}`}>{r.number}</Link></td>
                <td className="px-4 py-2">{(r.client as unknown as { full_name: string })?.full_name}</td>
                <td className="px-4 py-2 text-right">{inr(r.total_inr)}</td>
                <td className="px-4 py-2">{r.due_on}</td>
                <td className="px-4 py-2"><span className={`badge ${STATUS[r.status]}`}>{r.status}</span>{r.reminders_sent ? <span className="ml-1 text-xs text-slate-500">{r.reminders_sent} reminder(s)</span> : null}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No invoices for {month}. They are raised on the 1st, or use the button above.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

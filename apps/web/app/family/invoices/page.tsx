import Link from "next/link";
import { PageHeader } from "@/components/app-shell";
import { inr } from "@/components/invoice-view";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyInvoices() {
  await requireRole("family");
  const supabase = await createClient();
  const { data } = await supabase.from("invoices").select("id, number, period_month, status, total_inr, due_on, razorpay_payment_link_url, client:clients(full_name)").order("period_month", { ascending: false });
  return (
    <>
      <PageHeader title="Invoices" subtitle="Pay by UPI or card, from India or abroad." />
      <ul className="space-y-3">
        {(data ?? []).map((i) => (
          <li key={i.id} className="card flex flex-wrap items-center gap-3">
            <div>
              <Link href={`/family/invoices/${i.id}`} className="font-medium text-brand-700 hover:underline">{i.number}</Link>
              <div className="text-sm text-slate-500">{(i.client as unknown as { full_name: string })?.full_name} · {new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(new Date(i.period_month))}</div>
            </div>
            <div className="ml-auto text-right">
              <div className="text-lg font-semibold">{inr(i.total_inr)}</div>
              <div className={`text-xs ${i.status === "overdue" ? "text-red-700" : "text-slate-500"}`}>{i.status === "paid" ? "Paid" : i.status === "void" ? "Cancelled, nothing to pay" : `${i.status === "overdue" ? "Overdue" : "Due"} ${i.due_on}`}</div>
            </div>
            {(i.status === "sent" || i.status === "overdue") && i.razorpay_payment_link_url && <a className="btn" href={i.razorpay_payment_link_url} target="_blank" rel="noreferrer">Pay now</a>}
          </li>
        ))}
        {!data?.length && <li className="card text-sm text-slate-500">No invoices yet.</li>}
      </ul>
    </>
  );
}

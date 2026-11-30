import SubmitButton from "@/components/submit-button";
import { notFound } from "next/navigation";
import { Notice } from "@/components/app-shell";
import InvoiceView, { INVOICE_SELECT, type InvoiceData } from "@/components/invoice-view";
import PrintButton from "@/components/print-button";
import { createClient } from "@/lib/supabase/server";
import { markPaidAction, sendInvoiceAction } from "../actions";

export default async function AdminInvoice({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("invoices").select(INVOICE_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const inv = data as unknown as InvoiceData;
  return (
    <>
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      <div className="mb-4 flex flex-wrap gap-2 print:hidden">
        {(inv.status === "draft" || inv.status === "sent") && (
          <form action={sendInvoiceAction.bind(null, id)}><SubmitButton className="btn">{inv.status === "draft" ? "Send to family" : "Resend"}</SubmitButton></form>
        )}
        {inv.status !== "paid" && inv.status !== "draft" && (
          <form action={markPaidAction.bind(null, id)}><SubmitButton className="btn-secondary">Mark paid (bank or cash)</SubmitButton></form>
        )}
        {inv.razorpay_payment_link_url && <a className="btn-secondary" href={inv.razorpay_payment_link_url} target="_blank" rel="noreferrer">Payment link</a>}
        <PrintButton />
      </div>
      <InvoiceView inv={inv} />
    </>
  );
}

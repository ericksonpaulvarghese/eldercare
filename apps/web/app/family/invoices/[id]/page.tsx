import { notFound } from "next/navigation";
import { Notice } from "@/components/app-shell";
import InvoiceView, { INVOICE_SELECT, type InvoiceData } from "@/components/invoice-view";
import PrintButton from "@/components/print-button";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyInvoice({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ paid?: string }> }) {
  await requireRole("family");
  const { id } = await params;
  const { paid } = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.from("invoices").select(INVOICE_SELECT).eq("id", id).maybeSingle();
  if (!data) notFound();
  const inv = data as unknown as InvoiceData;
  return (
    <>
      {paid && inv.status !== "paid" && inv.status !== "void" && <Notice kind="info">Thank you. Your payment is being confirmed; this page updates within a minute.</Notice>}
      {inv.status === "paid" && <Notice kind="ok">Paid. Thank you.</Notice>}
      {inv.status === "void" && <Notice kind="info">This invoice was cancelled. There is nothing to pay.</Notice>}
      <div className="mb-4 flex gap-2 print:hidden">
        {(inv.status === "sent" || inv.status === "overdue") && inv.razorpay_payment_link_url && <a className="btn" href={inv.razorpay_payment_link_url} target="_blank" rel="noreferrer">Pay now</a>}
        <PrintButton />
      </div>
      <InvoiceView inv={inv} />
    </>
  );
}

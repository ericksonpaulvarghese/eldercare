"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createPaymentLink, razorpayConfigured } from "@/lib/razorpay";
import { createClient } from "@/lib/supabase/server";

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");

export async function raiseInvoicesAction(fd: FormData) {
  await requireRole("admin");
  const month = String(fd.get("month") ?? "");
  if (!/^\d{4}-\d{2}$/.test(month)) redirect("/admin/billing?error=Pick a month");
  const supabase = await createClient();
  const { data: clients } = await supabase.from("clients").select("id").eq("status", "active").not("plan_id", "is", null);
  for (const c of clients ?? []) {
    const { error } = await supabase.rpc("build_invoice", { p_client: c.id, p_month: `${month}-01` });
    if (error) redirect(`/admin/billing?month=${month}&error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath("/admin/billing");
  redirect(`/admin/billing?month=${month}&ok=${encodeURIComponent(`${clients?.length ?? 0} invoice(s) ready. Drafts are refreshed; sent ones stay.`)}`);
}

// Creates a Razorpay payment link (if configured) and sends the invoice to the billing contact.
export async function sendInvoiceAction(id: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { data: inv } = await supabase
    .from("invoices")
    .select("id, number, total_inr, due_on, razorpay_payment_link_url, client:clients(full_name), payer:profiles!invoices_billed_to_fkey(full_name, email, phone)")
    .eq("id", id)
    .single();
  if (!inv) redirect("/admin/billing?error=Invoice not found");
  const payer = inv.payer as unknown as { full_name: string; email: string | null; phone: string | null } | null;
  if (!payer) redirect(`/admin/billing/${id}?error=${encodeURIComponent("Set a billing contact on the client first.")}`);

  let linkId: string | null = null;
  let linkUrl: string | null = inv.razorpay_payment_link_url;
  if (!linkUrl && razorpayConfigured()) {
    try {
      const link = await createPaymentLink({
        invoiceId: inv.id,
        invoiceNumber: inv.number,
        amountInr: Number(inv.total_inr),
        description: `${inv.number}: care for ${(inv.client as unknown as { full_name: string }).full_name}`,
        customer: { name: payer.full_name || "Family", email: payer.email, phone: payer.phone },
        callbackUrl: `${SITE()}/family/invoices/${inv.id}?paid=1`,
      });
      linkId = link.id;
      linkUrl = link.short_url;
    } catch (e) {
      redirect(`/admin/billing/${id}?error=${encodeURIComponent(e instanceof Error ? e.message : "Razorpay error")}`);
    }
  }
  const { error } = await supabase.rpc("mark_invoice_sent", { p_invoice: id, p_link_id: linkId, p_link_url: linkUrl });
  if (error) redirect(`/admin/billing/${id}?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/admin/billing");
  redirect(`/admin/billing/${id}?ok=${encodeURIComponent(linkUrl ? "Sent with a payment link." : "Sent. Razorpay isn't set up yet, so there is no payment link; record payment by hand when it arrives.")}`);
}

export async function markPaidAction(id: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_invoice_paid", { p_invoice: id });
  if (error) redirect(`/admin/billing/${id}?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/admin/billing");
  redirect(`/admin/billing/${id}?ok=Marked paid.`);
}

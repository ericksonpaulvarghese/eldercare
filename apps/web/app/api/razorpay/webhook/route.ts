import { NextResponse, type NextRequest } from "next/server";
import { paidInvoiceId, verifyWebhookSignature } from "@/lib/razorpay";
import { createServiceClient } from "@/lib/supabase/service";

// Razorpay calls this when a payment link is paid (US-30). Configure the webhook in the
// Razorpay dashboard with event payment_link.paid and the same secret as RAZORPAY_WEBHOOK_SECRET.
export async function POST(request: NextRequest) {
  const body = await request.text();
  if (!verifyWebhookSignature(body, request.headers.get("x-razorpay-signature"), process.env.RAZORPAY_WEBHOOK_SECRET ?? "")) {
    return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  const invoiceId = paidInvoiceId(JSON.parse(body));
  if (!invoiceId) return NextResponse.json({ ignored: true });
  const supabase = createServiceClient();
  const { error } = await supabase.rpc("mark_invoice_paid", { p_invoice: invoiceId });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

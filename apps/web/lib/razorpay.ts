import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

// Razorpay payment links: INR, UPI and international cards for families abroad (US-30).
// Keys come from the environment only: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.

export function razorpayConfigured(): boolean {
  return Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

export interface PaymentLinkInput {
  invoiceId: string;
  invoiceNumber: string;
  amountInr: number;
  description: string;
  customer: { name: string; email?: string | null; phone?: string | null };
  callbackUrl: string;
  expireBy?: Date;
}

export async function createPaymentLink(input: PaymentLinkInput): Promise<{ id: string; short_url: string }> {
  const auth = Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/payment_links", {
    method: "POST",
    headers: { authorization: `Basic ${auth}`, "content-type": "application/json" },
    body: JSON.stringify({
      amount: Math.round(input.amountInr * 100), // paise
      currency: "INR",
      accept_partial: false,
      reference_id: input.invoiceId,
      description: input.description.slice(0, 2048),
      customer: {
        name: input.customer.name,
        ...(input.customer.email ? { email: input.customer.email } : {}),
        ...(input.customer.phone ? { contact: `+${input.customer.phone.replace(/\D/g, "")}` } : {}),
      },
      notify: { sms: false, email: Boolean(input.customer.email) },
      reminder_enable: false, // our own reminders on day 5 and 10
      notes: { invoice_number: input.invoiceNumber },
      callback_url: input.callbackUrl,
      callback_method: "get",
      ...(input.expireBy ? { expire_by: Math.floor(input.expireBy.getTime() / 1000) } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Razorpay ${res.status}: ${await res.text()}`);
  return (await res.json()) as { id: string; short_url: string };
}

/** Verifies the X-Razorpay-Signature header of a webhook body. */
export function verifyWebhookSignature(body: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(body).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Pulls our invoice id out of a payment_link.paid event, or null for anything else. */
export function paidInvoiceId(event: unknown): string | null {
  const e = event as { event?: string; payload?: { payment_link?: { entity?: { reference_id?: string; status?: string } } } };
  if (e?.event !== "payment_link.paid") return null;
  const link = e.payload?.payment_link?.entity;
  return link?.status === "paid" && link.reference_id ? link.reference_id : null;
}

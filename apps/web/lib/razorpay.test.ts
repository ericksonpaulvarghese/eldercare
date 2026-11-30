import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { paidInvoiceId, verifyWebhookSignature } = await import("./razorpay");

describe("razorpay webhook", () => {
  const body = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { reference_id: "inv-1", status: "paid" } } } });
  const sig = createHmac("sha256", "whsec").update(body).digest("hex");

  it("accepts a valid signature", () => expect(verifyWebhookSignature(body, sig, "whsec")).toBe(true));
  it("rejects a tampered body", () => expect(verifyWebhookSignature(body + " ", sig, "whsec")).toBe(false));
  it("rejects a missing signature or secret", () => {
    expect(verifyWebhookSignature(body, null, "whsec")).toBe(false);
    expect(verifyWebhookSignature(body, sig, "")).toBe(false);
  });
  it("reads the invoice id from a paid event", () => expect(paidInvoiceId(JSON.parse(body))).toBe("inv-1"));
  it("ignores other events", () => expect(paidInvoiceId({ event: "payment.failed" })).toBeNull());
});

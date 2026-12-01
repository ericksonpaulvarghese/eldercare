import crypto from "node:crypto";
import { expect, test } from "@playwright/test";
import { admin, apiAs, expectRefused, newPage, signInWithPhone, submit, todayInKochi } from "../helpers";
import { PHONES, RAZORPAY_WEBHOOK_SECRET } from "../env";

test.describe.configure({ mode: "serial" });

let clientId = "";
let paidInvoice = "";
test.beforeAll(async () => {
  const db = admin();
  clientId = (await db.from("clients").select("id").eq("full_name", "Mary Joseph").single()).data!.id;
  paidInvoice = (await db.from("invoices").select("id").eq("client_id", clientId).eq("status", "paid").limit(1).single()).data!.id;
});

const sign = (body: string) => crypto.createHmac("sha256", RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex");
const paidEvent = (ref: string) => JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { reference_id: ref, status: "paid" } } } });

test("payment confirmations: repeats are harmless, unknown or broken ones don't error", async ({ request }) => {
  for (let i = 0; i < 2; i++) {
    const body = paidEvent(paidInvoice);
    const r = await request.post("/api/razorpay/webhook", { data: body, headers: { "x-razorpay-signature": sign(body), "content-type": "application/json" } });
    expect(r.status()).toBe(200);
  }
  const { data } = await admin().from("invoices").select("status, paid_at").eq("id", paidInvoice).single();
  expect(data?.status).toBe("paid");

  for (const body of [paidEvent("not-ours-123"), paidEvent("00000000-0000-0000-0000-000000000000"), JSON.stringify({ event: "payment.failed" })]) {
    const r = await request.post("/api/razorpay/webhook", { data: body, headers: { "x-razorpay-signature": sign(body), "content-type": "application/json" } });
    expect(r.status(), body).toBe(200);
  }
  const broken = "{not json";
  const r = await request.post("/api/razorpay/webhook", { data: broken, headers: { "x-razorpay-signature": sign(broken) } });
  expect(r.status()).toBe(400);
});

test("an invoice can't be sent when the client has no billing contact", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  // "Joseph Mathew" was set up in the forms tests: active, with a plan, no family.
  const { data: c2 } = await admin().from("clients").select("id").eq("full_name", "Joseph Mathew").single();
  await page.goto("/admin/billing");
  await page.fill("[name=month]", todayInKochi().slice(0, 7));
  await submit(page, 'button:has-text("Raise / refresh invoices")');
  const { data: inv } = await admin().from("invoices").select("id").eq("client_id", c2!.id).single();
  await page.goto(`/admin/billing/${inv!.id}`);
  await expectRefused(page, 'button:has-text("Send to family")', /billing contact/);
});

test("closing an alert needs an outcome; family can mark an alert as seen", async ({ browser }) => {
  const { sb } = await apiAs(PHONES.nurse);
  expect((await sb.rpc("raise_emergency", { p_client: clientId, p_lat: 9.958, p_lng: 76.295 })).error).toBeNull();
  const { data: a } = await admin().from("alerts").select("id").eq("client_id", clientId).eq("kind", "emergency").eq("status", "open").single();

  const fam = await newPage(browser, true);
  await signInWithPhone(fam.page, PHONES.family);
  await fam.page.goto(`/family/alerts/${a!.id}`);
  await submit(fam.page, "main form button");
  const { data: seen } = await admin().from("alerts").select("status").eq("id", a!.id).single();
  expect(seen?.status).not.toBe("open");

  const doc = await newPage(browser);
  await signInWithPhone(doc.page, PHONES.doctor);
  await doc.page.goto(`/doctor/alerts/${a!.id}`);
  await expectRefused(doc.page, 'button:has-text("Mark handled")', /Write the outcome/);
});

test("pausing a client cancels upcoming visits; activating again schedules them", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await page.goto(`/admin/clients/${clientId}`);
  await submit(page, 'button:has-text("Pause")');
  const db = admin();
  const future = () => db.from("visits").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("status", "scheduled").gt("scheduled_at", new Date().toISOString());
  expect((await future()).count).toBe(0);
  await submit(page, 'button:has-text("Resume visits")');
  expect((await future()).count).toBeGreaterThan(0);
  await expect(page.getByText(/Client is now active/)).toBeVisible();
});

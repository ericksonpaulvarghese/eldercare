import { expect, test, type Page } from "@playwright/test";
import { admin, apiAs, expectRefused, newPage, signInWithPhone, submit, todayInKochi } from "../helpers";
import { PHONES } from "../env";

// Bugs found in the full QA sweep (1 Dec 2026), one test each, so they stay fixed.
test.describe.configure({ mode: "serial" });

let clientId = "";
test.beforeAll(async () => {
  clientId = (await admin().from("clients").select("id").eq("full_name", "Mary Joseph").single()).data!.id;
});

const go = async (page: Page, path: string) => {
  const res = await page.goto(path);
  await page.waitForLoadState("networkidle");
  expect(res?.status(), `status of ${path}`).toBeLessThan(400);
};

test("sign-in never forwards to another website", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  for (const bad of ["//evil.example/", "/\\evil.example/", "https://evil.example/"]) {
    await page.goto(`/login?next=${encodeURIComponent(bad)}`);
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).hostname, bad).not.toBe("evil.example");
    expect(new URL(page.url()).pathname).toBe("/admin");
  }
  // A real page on the site, with its query, is kept.
  await page.goto(`/login?next=${encodeURIComponent(`/admin/messages?client=${clientId}`)}`);
  await page.waitForURL(/\/admin\/messages\?client=/);
});

test("changing the visit days moves the upcoming visits to the new days", async ({ browser }) => {
  const db = admin();
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await go(page, `/admin/clients/${clientId}?tab=edit`);
  for (const box of await page.locator("[name=preferred_days]").all()) await box.uncheck();
  await page.check("[name=preferred_days][value='3']"); // Wednesday only
  await page.check("[name=preferred_days][value='6']"); // and Saturday
  await page.click('button:has-text("Save changes")');
  await page.waitForURL(/ok=Saved/);

  const tomorrow = new Date(`${todayInKochi()}T00:00:00+05:30`).getTime() + 864e5;
  const { data: visits } = await db.from("visits").select("scheduled_at, is_extra").eq("client_id", clientId).eq("status", "scheduled")
    .gte("scheduled_at", new Date(tomorrow).toISOString());
  const regular = (visits ?? []).filter((v) => !v.is_extra);
  expect(regular.length).toBeGreaterThan(4);
  const weekday = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short" }).format(new Date(iso));
  expect(new Set(regular.map((v) => weekday(v.scheduled_at)))).toEqual(new Set(["Wed", "Sat"]));
});

test("a one-off visit can't be booked for a time that has already passed today", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await go(page, `/admin/clients/${clientId}`);
  const f = 'form:has-text("One-off visit")';
  await page.fill(`${f} [name=date]`, todayInKochi());
  await page.fill(`${f} [name=time]`, "00:00");
  await expectRefused(page, 'button:has-text("Add visit")', /time has already passed/);
});

test("a client whose plan was switched off keeps it when the profile is saved", async ({ browser }) => {
  const db = admin();
  const { data: c } = await db.from("clients").select("plan_id").eq("id", clientId).single();
  await db.from("plans").update({ is_active: false }).eq("id", c!.plan_id);
  try {
    const { page } = await newPage(browser);
    await signInWithPhone(page, PHONES.admin);
    await go(page, `/admin/clients/${clientId}?tab=edit`);
    await expect(page.locator("[name=plan_id] option:checked")).toContainText(/no longer offered/);
    await page.click('button:has-text("Save changes")');
    await page.waitForURL(/ok=Saved/);
    const { data: after } = await db.from("clients").select("plan_id").eq("id", clientId).single();
    expect(after?.plan_id).toBe(c!.plan_id);
  } finally {
    await db.from("plans").update({ is_active: true }).eq("id", c!.plan_id);
  }
});

test("the owner can correct a medicine's stock after a refill", async ({ browser }) => {
  const db = admin();
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await go(page, `/admin/clients/${clientId}`);
  const { data: med } = await db.from("medicines").select("id, name").eq("client_id", clientId).eq("is_active", true).order("name").limit(1).single();
  const item = page.locator("li", { hasText: med!.name }).first();
  await item.locator("summary").click();
  const form = item.locator("form:has([name=current_stock])");
  await form.locator("[name=current_stock]").fill("60");
  await form.locator("[name=reason]").fill("Refill bought by the son");
  await form.locator('button:has-text("Save")').click();
  await page.waitForURL(/ok=Medicine/);
  const { data: after } = await db.from("medicines").select("current_stock").eq("id", med!.id).single();
  expect(after?.current_stock).toBe(60);
});

test("a nurse who still has clients can't be switched off or given another role", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await go(page, "/admin/team");
  const row = page.locator("tr", { hasText: "Anu Thomas" });
  await row.locator("[name=is_active]").uncheck();
  await page.$$eval("form", (forms) => forms.forEach((f) => ((f as HTMLFormElement).noValidate = true)));
  await row.locator('button:has-text("Save")').click();
  await page.waitForURL(/error=/);
  await expect(page.getByText(/still looks after \d+ client/)).toBeVisible();
  const { data } = await admin().from("profiles").select("is_active, role").eq("full_name", "Anu Thomas").single();
  expect(data).toEqual({ is_active: true, role: "nurse" });
});

test("the doctor sees abnormal lab results among the open alerts", async ({ browser }) => {
  const { sb } = await apiAs(PHONES.nurse);
  const { error } = await sb.rpc("save_lab_result", {
    p: { ref: "qa-sweep-lab", client_id: clientId, title: "Electrolytes", tested_on: todayInKochi(), values: [{ key: "potassium", value: 6.8 }] },
  });
  expect(error).toBeNull();
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.doctor);
  await go(page, "/doctor");
  await expect(page.getByText(/Lab result outside normal range: Electrolytes/)).toBeVisible();
});

test("a cancelled invoice isn't shown to the family as due", async ({ browser }) => {
  const db = admin();
  const { data: inv } = await db.from("invoices").insert({
    number: "INV-QA-0001", client_id: clientId, period_month: "2026-01-01", due_on: "2026-01-08", status: "void",
    subtotal_inr: 100, gst_inr: 18, total_inr: 118, razorpay_payment_link_url: "https://rzp.io/i/qa",
  }).select("id").single();
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.family);
  await go(page, "/family/invoices");
  const card = page.locator("li", { hasText: "INV-QA-0001" });
  await expect(card).toContainText("Cancelled, nothing to pay");
  await expect(card.locator("a:has-text('Pay now')")).toHaveCount(0);
  await go(page, `/family/invoices/${inv!.id}`);
  await expect(page.getByText(/This invoice was cancelled/)).toBeVisible();
  await expect(page.locator("a:has-text('Pay now')")).toHaveCount(0);
});

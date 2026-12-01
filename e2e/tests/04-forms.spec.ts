import { expect, test } from "@playwright/test";
import { admin, expectRefused, newPage, PDF, signInWithPhone, submit } from "../helpers";
import { PHONES } from "../env";

// Every form refuses bad input with a message that says what to fix, and nothing is saved.
test.describe.configure({ mode: "serial" });

let clientId = "";
test.beforeAll(async () => {
  const { data } = await admin().from("clients").select("id").eq("full_name", "Mary Joseph").single();
  clientId = data!.id;
});

test("team invites: missing contact, bad email, and someone who already signed in", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  const form = 'form:has(button:has-text("Create invite"))';
  await page.goto("/admin/team");
  await page.fill(`${form} [name=full_name]`, "No Contact");
  await expectRefused(page, 'button:has-text("Create invite")', /phone number or an email/);
  await page.fill(`${form} [name=full_name]`, "Bad Email");
  await page.fill(`${form} [name=email]`, "not-an-email");
  await expectRefused(page, 'button:has-text("Create invite")', /email address doesn.t look valid/);

  // stranger@e2e.test has an account with no parent (made before sign-in needed an invite).
  await admin().auth.admin.createUser({ email: "stranger@e2e.test", email_confirm: true });
  await page.goto("/admin/team");
  await page.selectOption(`${form} [name=role]`, "nurse");
  await page.fill(`${form} [name=full_name]`, "Late Nurse");
  await page.fill(`${form} [name=email]`, "stranger@e2e.test");
  await submit(page, 'button:has-text("Create invite")');
  await expect(page.getByText(/already had an account, so they are now a nurse/)).toBeVisible();
  const { data } = await admin().from("profiles").select("role, full_name").eq("email", "stranger@e2e.test").single();
  expect(data).toEqual({ role: "nurse", full_name: "Late Nurse" });

  await page.fill(`${form} [name=full_name]`, "Anu again");
  await page.fill(`${form} [name=phone]`, PHONES.nurse);
  await expectRefused(page, 'button:has-text("Create invite")', /already has a nurse account/);
});

test("plans: name and prices are checked", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await page.goto("/admin/plans");
  const add = 'form:has(button:has-text("Add"))';
  await page.fill(`${add} [name=name]`, "");
  await page.fill(`${add} [name=monthly_price_inr]`, "5000");
  await expectRefused(page, `${add} button:has-text("Add")`, /Plan name is required/);
  await page.fill(`${add} [name=name]`, "Test plan");
  await page.fill(`${add} [name=monthly_price_inr]`, "-1");
  await expectRefused(page, `${add} button:has-text("Add")`, /Monthly price can.t be negative/);
});

test("client page forms: family invite, emergency contact, visit time, medicine stock, consent file", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  const go = () => page.goto(`/admin/clients/${clientId}`);

  await go();
  const fam = "form:has([name=is_billing_contact])";
  await page.fill(`${fam} [name=full_name]`, "Cousin");
  await page.fill(`${fam} [name=email]`, "cousin@");
  await expectRefused(page, 'button:has-text("Invite family member")', /email address doesn.t look valid/);

  await go();
  const ec = 'form:has([name=relation])';
  await page.fill(`${ec} [name=name]`, "Neighbour");
  await page.fill(`${ec} [name=phone]`, "abc");
  await expectRefused(page, `${ec} button:has-text("Add")`, /valid phone number/);

  await go();
  const visit = 'form:has-text("One-off visit")';
  await page.fill(`${visit} [name=date]`, "2020-01-01");
  await page.fill(`${visit} [name=time]`, "10:00");
  await expectRefused(page, 'button:has-text("Add visit")', /date has already passed/);

  await go();
  const med = "form:has([name=name]):has([name=current_stock])"; // the add-medicine form (edit forms have stock too)
  await page.fill(`${med} [name=name]`, "Vitamin D");
  await page.fill(`${med} [name=current_stock]`, "-3");
  await expectRefused(page, 'button:has-text("Add medicine")', /whole number, 0 or more/);
  const { count } = await admin().from("medicines").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("name", "Vitamin D");
  expect(count).toBe(0);

  await go();
  await page.setInputFiles("input[name=consent]", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expectRefused(page, "form:has(input[name=consent]) button", /PDF or a photo/);
  await go();
  await page.setInputFiles("input[name=consent]", { name: "consent-v2.pdf", mimeType: "application/pdf", buffer: PDF });
  await submit(page, "form:has(input[name=consent]) button");

  // Editing the profile: clearing a required field is refused and the rest is kept.
  await page.goto(`/admin/clients/${clientId}?tab=edit`);
  await page.fill("[name=locality]", "");
  await page.fill("[name=health_history]", "Fell once in 2024.");
  await page.click('button:has-text("Save changes")');
  await expect(page.getByText("Locality is required").first()).toBeVisible();
  await expect(page.locator("[name=health_history]")).toHaveValue("Fell once in 2024.");
});

test("doctor's normal ranges must make sense", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.doctor);
  await page.goto(`/doctor/clients/${clientId}`);
  await page.fill('[name="pulse.min"]', "100");
  await page.fill('[name="pulse.max"]', "60");
  const button = 'form:has([name="pulse.min"]) button[type=submit]';
  await expectRefused(page, button, /Pulse: normal low \(100\) must be below normal high \(60\)/);

  // A limit left blank uses the default, so it must still fit: normal high 140 is above the default urgent high 130.
  await page.goto(`/doctor/clients/${clientId}`);
  await page.fill('[name="pulse.max"]', "140");
  await expectRefused(page, button, /Pulse: normal high \(140\) must be below urgent high \(130, the default\)/);
});

test("reports: no future months, and a summary is needed before sending", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await page.goto("/admin/reports");
  await page.fill("[name=month]", "2099-01");
  await expectRefused(page, 'button:has-text("Build / refresh")', /hasn.t started yet/);

  // A fresh draft for a second client to try sending without a summary.
  const db = admin();
  const { data: plan } = await db.from("plans").select("id").limit(1).single();
  const { data: c2 } = await db.from("clients").insert({ full_name: "Joseph Mathew", status: "active", plan_id: plan!.id, consent_document_path: "x" }).select("id").single();
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
  await page.goto("/admin/reports");
  await page.fill("[name=month]", month);
  await submit(page, 'button:has-text("Build / refresh")');
  const repId = (await db.from("monthly_reports").select("id").eq("client_id", c2!.id).single()).data!.id;
  await page.goto(`/admin/reports/${repId}`);
  await page.fill("textarea[name=nurse_summary]", "");
  await expectRefused(page, 'button:has-text("Approve and send")', /Write a short summary/);
});

test("family settings save the name and time zone", async ({ browser }) => {
  const { page } = await newPage(browser, true);
  await signInWithPhone(page, PHONES.family);
  await page.goto("/family/settings");
  await page.fill("[name=full_name]", "Anil Joseph");
  await page.selectOption("[name=timezone]", "Asia/Kolkata");
  await submit(page, 'button:has-text("Save")');
  await expect(page.getByText("Saved.")).toBeVisible();
  const { data } = await admin().from("profiles").select("full_name, timezone").eq("phone", PHONES.family.replace("+", "")).single();
  expect(data).toEqual({ full_name: "Anil Joseph", timezone: "Asia/Kolkata" });
});

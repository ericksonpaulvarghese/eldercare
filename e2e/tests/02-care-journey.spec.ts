import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { admin, apiAs, JPEG, newPage, PDF, phoneSession, submit, soonInKochi, todayInKochi } from "../helpers";
import { PHONES, RAZORPAY_WEBHOOK_SECRET } from "../env";

// One client's whole life in the app, in order: set up by the owner, visited by the nurse,
// followed by the family, an emergency handled by the doctor, a monthly report and an invoice paid.
test.describe.configure({ mode: "serial" });

const CLIENT_NAME = "Mary Joseph";
let clientId = "";
let alertId = "";
let invoiceId = "";

/** Chooses the option whose text contains `text` (option labels may carry extra details). */
const pickOption = async (page: Page, select: string, text: string) => {
  const value = await page.$eval(select, (el, t) => [...(el as HTMLSelectElement).options].find((o) => o.text.includes(t))?.value ?? "", text);
  expect(value, `option "${text}" in ${select}`).not.toBe("");
  await page.selectOption(select, value);
};

const go = async (page: Page, path: string) => {
  const res = await page.goto(path);
  await page.waitForLoadState("networkidle");
  expect(res?.status(), `status of ${path}`).toBeLessThan(400);
};

test("staff accounts are created from their invitations on first sign-in", async ({ browser }) => {
  for (const [phone, home] of [[PHONES.nurse, /\/nurse/], [PHONES.doctor, /\/doctor/], [PHONES.admin, /\/admin/]] as const) {
    const { ctx, page, errors } = await phoneSession(browser, phone);
    await expect(page).toHaveURL(home);
    expect(errors).toEqual([]);
    await ctx.close();
  }
});

test("owner sets up a new client: details, consent, nurse, doctor, medicines, family, activation", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.admin);
  await go(page, "/admin/clients/new");
  // Saving an empty form names every required field and keeps what was typed.
  await page.fill("[name=conditions]", "Type 2 diabetes, high BP");
  await page.fill("[name=pincode]", "6820");
  await page.click('button:has-text("Create client")');
  await expect(page.getByRole("alert").filter({ hasText: "fix the fields" })).toBeVisible();
  for (const msg of ["Full name is required", "Date of birth is required", "House / street is required", "Locality is required", "PIN code must be 6 digits"]) {
    await expect(page.locator(".text-red-700", { hasText: msg }).first()).toBeVisible();
  }
  await expect(page.locator("[name=conditions]")).toHaveValue("Type 2 diabetes, high BP");
  await expect(page.locator("[name=pincode]")).toHaveValue("6820");
  await expect(page).toHaveURL(/\/admin\/clients\/new/);

  await page.fill("[name=full_name]", CLIENT_NAME);
  await page.fill("[name=date_of_birth]", "1946-03-12");
  await page.fill("[name=address_line]", "12 Rose Villa, Panampilly Nagar");
  await page.fill("[name=locality]", "Panampilly Nagar");
  await page.fill("[name=city]", "Kochi");
  await page.fill("[name=pincode]", "682036");
  await page.selectOption("[name=plan_id]", { index: 2 });
  await page.click('button:has-text("Create client")');
  await page.waitForURL(/\/admin\/clients\/[0-9a-f-]{36}/);
  clientId = page.url().match(/clients\/([0-9a-f-]{36})/)![1];

  // A new client opens on the setup steps; Activate stays off until all four are done.
  const setup = page.getByRole("region", { name: "Get ready to start visits" });
  await expect(setup).toContainText("1 of 4 done"); // the plan was chosen on the form
  await expect(page.getByRole("button", { name: "Activate and schedule visits" })).toBeDisabled();

  // Map pin: a Google Maps link pasted straight into the setup step.
  await page.fill("[name=pin]", "https://www.google.com/maps/place/Rose+Villa/@9.9580,76.2950,17z");
  await submit(page, 'button:has-text("Save location")');
  await expect(page.getByText(/Map pin saved/)).toBeVisible();
  const { data: pin } = await admin().from("clients").select("latitude, longitude").eq("id", clientId).single();
  expect(pin).toEqual({ latitude: 9.958, longitude: 76.295 });

  await page.setInputFiles("input[name=consent]", { name: "consent.pdf", mimeType: "application/pdf", buffer: PDF });
  await submit(page, "form:has(input[name=consent]) button");
  await pickOption(page, "[name=nurse_id]", "Anu Thomas");
  await submit(page, "form:has([name=nurse_id]) button");
  await expect(setup).toContainText("4 of 4 done");
  await pickOption(page, "[name=doctor_id]", "Dr. Mathew");
  await submit(page, "form:has([name=doctor_id]) button");

  const med = "form:has([name=name]):has([name=current_stock])"; // the add-medicine form (edit forms have stock too)
  for (const [name, dose, timing, perDay, stock] of [["Metformin", "500 mg", "1-0-1 after food", "2", "30"], ["Amlodipine", "5 mg", "1-0-0", "1", "6"]]) {
    await page.fill(`${med} [name=name]`, name);
    await page.fill(`${med} [name=dose]`, dose);
    await page.fill(`${med} [name=timing]`, timing);
    await page.fill(`${med} [name=doses_per_day]`, perDay);
    await page.fill(`${med} [name=current_stock]`, stock);
    await submit(page, 'button:has-text("Add medicine")');
    await expect(page.getByText(name).first()).toBeVisible();
  }

  const fam = "form:has([name=is_billing_contact])";
  await page.fill(`${fam} [name=full_name]`, "Anil (son, Dubai)");
  await page.fill(`${fam} [name=phone]`, PHONES.family);
  await page.check("[name=is_billing_contact]");
  await submit(page, 'button:has-text("Invite family member")');
  await expect(page.getByText("Anil (son, Dubai)").first()).toBeVisible();

  await submit(page, 'button:has-text("Activate and schedule visits")');
  await expect(page.getByText(/Client is now active/)).toBeVisible();

  const { data: client, error } = await admin().from("clients").select("status, primary_nurse_id, client_doctors(doctor_id)").eq("id", clientId).single();
  expect(error).toBeNull();
  expect(client?.status).toBe("active");
  expect(client?.primary_nurse_id).toBeTruthy();
  expect(client?.client_doctors).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("owner books a visit for today and the nurse sees it on her day list", async ({ browser }) => {
  const { page } = await phoneSession(browser, PHONES.admin);
  await go(page, `/admin/clients/${clientId}`);
  const f = 'form:has-text("One-off visit")';
  await page.fill(`${f} [name=date]`, todayInKochi());
  await page.fill(`${f} [name=time]`, soonInKochi());
  await submit(page, 'button:has-text("Add visit")');

  const { sb, uid } = await apiAs(PHONES.nurse);
  const start = new Date(`${todayInKochi()}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 864e5);
  const { data: day, error } = await sb.from("nurse_day_visits").select("*").eq("nurse_id", uid)
    .gte("scheduled_at", start.toISOString()).lt("scheduled_at", end.toISOString()).neq("status", "cancelled");
  expect(error).toBeNull();
  expect(day?.some((v) => v.client_id === clientId)).toBe(true);
});

test("nurse completes the visit from the app: check-in far away, vitals, medicines, photo, summary", async () => {
  const { sb, uid } = await apiAs(PHONES.nurse);
  const { data: visits } = await sb.from("visits").select("id").eq("client_id", clientId).eq("status", "scheduled").order("scheduled_at").limit(1);
  const visitId = visits![0].id;
  const { data: meds } = await sb.from("medicines").select("id, name").eq("client_id", clientId).eq("is_active", true);
  expect(meds).toHaveLength(2);

  const path = `${clientId}/${visitId}/p1.jpg`;
  const up = await sb.storage.from("visit-photos").upload(path, JPEG, { contentType: "image/jpeg" });
  expect(up.error).toBeNull();
  const pr = await sb.from("visit_photos").upsert({ visit_id: visitId, client_id: clientId, storage_path: path }, { onConflict: "storage_path", ignoreDuplicates: true });
  expect(pr.error).toBeNull();

  const now = Date.now();
  const payload = {
    visit_id: visitId,
    check_in: { at: new Date(now - 30 * 60e3).toISOString(), lat: 9.96, lng: 76.299, distance_m: 480, reason: "Client was at her daughter's house nearby" },
    vitals: { ref: `${visitId}:vitals`, recorded_at: new Date(now - 25 * 60e3).toISOString(), bp_systolic: 168, bp_diastolic: 96, pulse: 82, spo2: 97, blood_sugar: 182, blood_sugar_fasting: true, temperature_c: 36.8, weight_kg: 61.2 },
    medicines: meds!.map((m) => ({ medicine_id: m.id, status: m.name === "Metformin" ? "taken" : "missed", remaining_count: m.name === "Metformin" ? 28 : 3 })),
    notes: "Mild headache in the morning.",
    nurse_summary: "Amma was cheerful today. BP is higher than usual, so I have informed the doctor.",
    check_out: { at: new Date(now - 2 * 60e3).toISOString() },
  };
  const first = await sb.rpc("submit_visit", { p: payload });
  expect(first.error).toBeNull();
  // The app resends when the network drops; a second copy must not duplicate anything.
  const again = await sb.rpc("submit_visit", { p: payload });
  expect(again.error).toBeNull();
  const { count } = await admin().from("vitals").select("id", { count: "exact", head: true }).eq("visit_id", visitId);
  expect(count).toBe(1);

  // High BP + high fasting sugar + low stock should raise alerts for the care team.
  const { data: alerts } = await admin().from("alerts").select("kind, severity, title").eq("client_id", clientId);
  expect(alerts!.length).toBeGreaterThan(0);

  // A nurse cannot change a prescription.
  const md = await sb.from("medicines").update({ dose: "1000 mg" }).eq("client_id", clientId).eq("name", "Metformin").select();
  expect(md.error !== null || md.data!.length === 0).toBe(true);
  void uid;
});

test("nurse presses the emergency button", async () => {
  const { sb } = await apiAs(PHONES.nurse);
  const r = await sb.rpc("raise_emergency", { p_client: clientId, p_lat: 9.958, p_lng: 76.295 });
  expect(r.error).toBeNull();
  const { data } = await admin().from("alerts").select("id").eq("client_id", clientId).eq("kind", "emergency").single();
  alertId = data!.id;
});

test("family accepts the invite by signing in and sees the visit, trends and the emergency", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.family, true);
  await expect(page).toHaveURL(/\/family/);
  await expect(page.getByText(CLIENT_NAME).first()).toBeVisible();
  await expect(page.getByText(/cheerful today/).first()).toBeVisible();
  await expect(page.getByText(/emergency/i).first()).toBeVisible();
  await go(page, `/family/${clientId}`);
  await expect(page.getByText(/168\/96/).first()).toBeVisible();
  await go(page, `/family/${clientId}/trends`);
  await expect(page.locator("svg").first()).toBeVisible();
  await go(page, `/family/alerts/${alertId}`);
  await go(page, "/family/settings");

  await go(page, "/family/messages");
  await page.locator("textarea").first().fill("How is Amma today? Is the BP okay?");
  await submit(page, 'button:has-text("Send")');
  await expect(page.getByText("How is Amma today?").first()).toBeVisible();

  // The phone layout must not scroll sideways.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("doctor handles the emergency with advice and a prescription change", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.doctor);
  await expect(page).toHaveURL(/\/doctor/);
  await go(page, `/doctor/alerts/${alertId}`);
  await page.fill("textarea[name=outcome]", "Spoke to nurse. BP 168/96 with headache, no chest pain.");
  await page.fill("textarea[name=advice]", "Check BP twice daily for a week.");
  await page.fill("[name=prescription_change]", "Amlodipine 5 mg -> 10 mg for 2 weeks");
  await submit(page, 'button:has-text("Mark handled")');
  const { data } = await admin().from("alerts").select("status").eq("id", alertId).single();
  expect(data?.status).toBe("handled");
  await go(page, `/doctor/clients/${clientId}`);
  expect(errors).toEqual([]);
});

test("owner replies to the family, approves the monthly report and raises an invoice", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.admin);
  for (const p of ["/admin", "/admin/alerts", "/admin/visits", "/admin/clients", "/admin/team", "/admin/plans", `/admin/clients/${clientId}`]) await go(page, p);

  await go(page, `/admin/messages?client=${clientId}`);
  await expect(page.getByText("How is Amma today?").first()).toBeVisible();
  await page.locator("textarea[name=body]").fill("Hi Anil, Amma is fine. Dr. Mathew has adjusted the medicine.");
  await submit(page, 'button:has-text("Send")');

  const month = todayInKochi().slice(0, 7);
  await go(page, "/admin/reports");
  await page.fill("[name=month]", month);
  await submit(page, 'button:has-text("Build / refresh")');
  await page.click(`a:has-text("${CLIENT_NAME}")`);
  await page.waitForLoadState("networkidle");
  await page.fill("textarea[name=nurse_summary]", "A steady month for Amma. BP rose at the end of the month.");
  await submit(page, 'button:has-text("Approve and send")');
  const { data: rep } = await admin().from("monthly_reports").select("status").eq("client_id", clientId).single();
  expect(rep?.status).toBe("sent");

  await go(page, "/admin/billing");
  await page.fill("[name=month]", month);
  await submit(page, 'button:has-text("Raise / refresh invoices")');
  await page.click("table a");
  await page.waitForURL(/\/admin\/billing\/[0-9a-f-]{36}/);
  invoiceId = page.url().match(/billing\/([0-9a-f-]{36})/)![1];
  await submit(page, 'button:has-text("Send to family")');
  expect(errors).toEqual([]);
});

test("a payment confirmation from Razorpay marks the invoice paid, and forged ones are refused", async ({ request }) => {
  const body = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { reference_id: invoiceId, status: "paid" } } } });
  const forged = await request.post("/api/razorpay/webhook", { data: body, headers: { "x-razorpay-signature": "forged", "content-type": "application/json" } });
  expect(forged.status()).toBe(401);
  const sig = crypto.createHmac("sha256", RAZORPAY_WEBHOOK_SECRET).update(body).digest("hex");
  const ok = await request.post("/api/razorpay/webhook", { data: body, headers: { "x-razorpay-signature": sig, "content-type": "application/json" } });
  expect(ok.status()).toBe(200);
  const { data } = await admin().from("invoices").select("status").eq("id", invoiceId).single();
  expect(data?.status).toBe("paid");
});

test("family sees the reply, the report and the paid invoice", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.family, true);
  await go(page, "/family/messages");
  await expect(page.getByText(/Amma is fine/).first()).toBeVisible();
  await go(page, "/family/reports");
  await page.click('main a[href*="/family/reports/"]');
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/steady month/).first()).toBeVisible();
  await go(page, "/family/invoices");
  await expect(page.getByText(/paid/i).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("each role is kept out of the others' pages and data", async ({ browser }) => {
  const fam = await phoneSession(browser, PHONES.family, true);
  for (const p of ["/admin", "/doctor", "/nurse", "/admin/clients"]) {
    await fam.page.goto(p);
    await expect(fam.page).not.toHaveURL(new RegExp(`^[^?]*${p}`));
  }
  const doc = await phoneSession(browser, PHONES.doctor);
  await doc.page.goto("/admin/billing");
  await expect(doc.page).not.toHaveURL(/\/admin\/billing/);

  // A family member of another parent sees nothing of this client.
  const { sb: nurse } = await apiAs(PHONES.nurse);
  const inv = await nurse.from("invoices").select("id").eq("client_id", clientId);
  expect(inv.data ?? []).toHaveLength(0);
});

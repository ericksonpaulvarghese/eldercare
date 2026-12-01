import { expect, test, type Page } from "@playwright/test";
import { admin, apiAs, PDF, phoneSession, submit } from "../helpers";
import { PHONES } from "../env";

// Lab reports from the nurse app and the owner's web page, seen by the family, who asks about
// one; the nurse and the owner see the question and the nurse replies.
test.describe.configure({ mode: "serial" });

let clientId = "";
let visitId = "";
test.beforeAll(async () => {
  const db = admin();
  clientId = (await db.from("clients").select("id").eq("full_name", "Mary Joseph").single()).data!.id;
  visitId = (await db.from("visits").select("id").eq("client_id", clientId).eq("status", "completed").limit(1).single()).data!.id;
});

const go = async (page: Page, path: string) => {
  const res = await page.goto(path);
  await page.waitForLoadState("networkidle");
  expect(res?.status(), `status of ${path}`).toBeLessThan(400);
};

test("nurse app sends a lab report with its PDF; sending it again changes nothing", async () => {
  const { sb } = await apiAs(PHONES.nurse);
  const path = `${clientId}/${visitId}/lab-e2e/f1.pdf`;
  const up = await sb.storage.from("lab-reports").upload(path, PDF, { contentType: "application/pdf" });
  expect(up.error).toBeNull();
  const payload = {
    ref: `${visitId}:lab:e2e`, client_id: clientId, visit_id: visitId, title: "Kidney function", lab_name: "DDRC",
    tested_on: new Date().toISOString().slice(0, 10), files: [{ path, name: "kft.pdf", mime: "application/pdf" }],
    values: [{ key: "creatinine", value: 1.1 }, { key: "potassium", value: 4.2 }],
  };
  for (let i = 0; i < 2; i++) {
    const { error } = await sb.rpc("save_lab_result", { p: payload });
    expect(error).toBeNull();
  }
  const { count } = await admin().from("lab_results").select("id", { count: "exact", head: true }).eq("client_ref", `${visitId}:lab:e2e`);
  expect(count).toBe(1);
});

test("owner adds a blood test with a PDF report and a high HbA1c", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.admin);
  await go(page, `/admin/clients/${clientId}`);
  await page.click('button:has-text("Add lab result")');
  const form = page.locator('form[aria-label="Add lab result"]');
  await form.locator('input[aria-label="Report files"]').setInputFiles({ name: "blood-test.pdf", mimeType: "application/pdf", buffer: PDF });
  await form.locator('select[aria-label="Test 1"]').selectOption("hba1c");
  await form.locator('input[aria-label="Value 1"]').fill("8.1");
  await expect(form.getByText(/High/).first()).toBeVisible();
  await form.locator('button:has-text("Save lab result")').click();
  await expect(page.getByText(/raised an alert/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Lab result: Blood test").first()).toBeVisible();
  const { data: a } = await admin().from("alerts").select("severity").eq("client_id", clientId).eq("kind", "lab_result").single();
  expect(a?.severity).toBe("watch");
  expect(errors).toEqual([]);
});

test("family sees the results, opens the report and asks about the HbA1c", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.family, true);
  await go(page, `/family/${clientId}/labs`);
  await expect(page.getByText("Lab result: Blood test").first()).toBeVisible();
  await expect(page.getByText("Lab result: Kidney function").first()).toBeVisible();
  await expect(page.getByText("1 outside normal range").first()).toBeVisible();
  await expect(page.getByText("All values normal").first()).toBeVisible();
  const pdf = page.locator('a:has-text("Open report")').first();
  const href = await pdf.getAttribute("href");
  expect((await page.request.get(href!)).status()).toBe(200);

  await go(page, `/family/${clientId}`);
  await expect(page.getByText("Lab result: Blood test").first()).toBeVisible();

  await go(page, `/family/${clientId}/labs`);
  await page.locator("article", { hasText: "Lab result: Blood test" }).getByText("Ask a question about this result").click();
  await page.waitForURL(/\/family\/messages\?.*lab=/);
  await expect(page.getByText("Your question is about:")).toBeVisible();
  await page.locator("textarea[name=body]").fill("Is an HbA1c of 8.1 worrying for Amma?");
  await submit(page, 'button:has-text("Send")');
  await expect(page.getByText(/About: Lab result: Blood test/).first()).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("the client's nurse sees the question and replies", async ({ browser }) => {
  const { page, errors } = await phoneSession(browser, PHONES.nurse, true);
  await expect(page.getByText(/1 new question/)).toBeVisible();
  await go(page, `/nurse/messages?client=${clientId}`);
  await expect(page.getByText("Is an HbA1c of 8.1 worrying").first()).toBeVisible();
  await page.locator("textarea[name=body]").fill("It is a little high. Dr. Mathew will review it this week.");
  await submit(page, 'button:has-text("Send")');
  await go(page, "/nurse");
  await expect(page.getByText("No new questions.")).toBeVisible();
  const { data: n } = await admin().from("notifications").select("id").eq("channel", "whatsapp").like("body", "It is a little high%");
  expect(n?.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("owner sees the question with its topic, and the family sees the nurse's reply", async ({ browser }) => {
  const owner = await phoneSession(browser, PHONES.admin);
  await go(owner.page, `/admin/messages?client=${clientId}`);
  await expect(owner.page.getByText(/About: Lab result: Blood test/).first()).toBeVisible();
  await expect(owner.page.getByText(/Dr. Mathew will review/).first()).toBeVisible();
  expect(owner.errors).toEqual([]);
  await owner.ctx.close();

  const fam = await phoneSession(browser, PHONES.family, true);
  await go(fam.page, "/family/messages");
  await expect(fam.page.getByText(/Dr. Mathew will review/).first()).toBeVisible();
  expect(fam.errors).toEqual([]);
});

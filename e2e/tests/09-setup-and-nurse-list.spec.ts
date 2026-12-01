import { expect, test } from "@playwright/test";
import { admin, expectRefused, newPage, signInWithPhone, submit } from "../helpers";
import { PHONES } from "../env";

// Round two of hands-on testing (1 Dec 2026): opening a draft, the map pin step, and the nurse
// seeing a newly assigned client straight away.
test.describe.configure({ mode: "serial" });

const NAME = "Draft Kurian";
let draftId = "";

test.beforeAll(async () => {
  const db = admin();
  await db.from("clients").delete().eq("full_name", NAME);
  const { data: nurse } = await db.from("profiles").select("id").eq("full_name", "Anu Thomas").single();
  const { data } = await db.from("clients").insert({
    full_name: NAME, status: "draft", address_line: "4 Lake View", locality: "Vyttila", city: "Kochi", pincode: "682019",
    primary_nurse_id: nurse!.id,
  }).select("id").single();
  draftId = data!.id;
});

test("a draft client opens from the client list on a phone, on the setup steps", async ({ browser }) => {
  const { page, errors } = await newPage(browser, true);
  await signInWithPhone(page, PHONES.admin);
  await page.goto("/admin/clients?status=draft");
  await page.getByRole("link", { name: new RegExp(NAME) }).first().click();
  await page.waitForURL(new RegExp(`/admin/clients/${draftId}`));
  await expect(page.getByRole("region", { name: "Get ready to start visits" })).toContainText("1 of 4 done");
  await expect(page.getByLabel("Map pin from Google Maps")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the map pin step refuses a place outside India and swapped numbers", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  await page.goto(`/admin/clients/${draftId}`);
  await page.fill("[name=pin]", "76.2950, 9.9580");
  await expectRefused(page, 'button:has-text("Save location")', /look swapped/);
  await page.fill("[name=pin]", "51.5072, -0.1276");
  await expectRefused(page, 'button:has-text("Save location")', /outside India/);
  await page.fill("[name=pin]", "9.9690, 76.3200");
  await submit(page, 'button:has-text("Save location")');
  const { data } = await admin().from("clients").select("latitude, longitude").eq("id", draftId).single();
  expect(data).toEqual({ latitude: 9.969, longitude: 76.32 });
});

test("a client assigned to a nurse shows on her home page before it is activated", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.nurse);
  await page.goto("/nurse");
  const mine = page.getByRole("region", { name: "My clients" });
  await expect(mine).toContainText(NAME);
  await expect(mine).toContainText(/Visits start once the office activates/);
});

test.afterAll(async () => {
  await admin().from("clients").delete().eq("id", draftId);
});

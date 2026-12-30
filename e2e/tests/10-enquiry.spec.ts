import { expect, test } from "@playwright/test";
import { newPage, phoneSession } from "../helpers";
import { PHONES } from "../env";

test("a visitor from Instagram asks for a call and the owner sees it", async ({ browser }) => {
  const { ctx, page, errors } = await newPage(browser, true);
  await page.goto("/?utm_source=instagram");
  await expect(page.locator("h1")).toContainText("നഴ്സ്");
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.locator("h1")).toContainText("nurse");

  // A missing number is explained, and what was typed stays.
  await page.fill("#name", "Rahul Menon");
  await page.fill("#place", "Thrissur");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/valid phone number/)).toBeVisible();
  await expect(page.locator("#name")).toHaveValue("Rahul Menon");

  await page.fill("#phone", "+971 50 123 4567");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("status")).toContainText("Got it");
  expect(errors).toEqual([]);
  await ctx.close();

  const owner = await phoneSession(browser, PHONES.admin);
  await owner.page.goto("/admin/enquiries");
  const card = owner.page.locator("li.card", { hasText: "Rahul Menon" });
  await expect(card).toContainText("Thrissur");
  await expect(card).toContainText("from instagram");
  await expect(card.locator('a[href="tel:+971501234567"]')).toBeVisible();
  await card.locator("select").selectOption("contacted");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(owner.page.getByText("Saved")).toBeVisible();
  await expect(card.locator("select")).toHaveValue("contacted");
  await owner.ctx.close();
});

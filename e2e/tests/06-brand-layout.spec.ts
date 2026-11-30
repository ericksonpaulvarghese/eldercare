import { expect, test } from "@playwright/test";
import { newPage, BASE_URL } from "../helpers";

// The logo must stay small and the sign-in form must be on screen without scrolling.
for (const [name, mobile, size] of [
  ["laptop", false, { width: 1366, height: 768 }],
  ["large desktop", false, { width: 1920, height: 940 }],
  ["phone", true, null],
] as const) {
  test(`login page fits the screen on ${name}`, async ({ browser }) => {
    const { ctx, page } = await newPage(browser, mobile);
    if (size) await page.setViewportSize(size);
    await page.goto(BASE_URL + "/login");
    const logo = page.getByTestId("login-logo");
    await expect(logo).toBeVisible();
    const box = (await logo.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(240);
    expect(box.y).toBeGreaterThanOrEqual(0);
    const button = page.getByRole("button", { name: "Send OTP" });
    await expect(button).toBeInViewport();
    await ctx.close();
  });
}

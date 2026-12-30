import { expect, test } from "@playwright/test";
import { admin, clearInbox, codeIn, enterCode, latestEmail, linkIn, requestEmailCode, signInWithPhone, watchErrors } from "../helpers";
import { PHONES } from "../env";

test.describe("Signing in", () => {
  test("a signed-out visitor sees the public page, and is sent to sign in for anything else", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("#enquiry")).toBeVisible();
    await page.getByRole("link", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login\?next=%2Fadmin|\/login/);
    await expect(page.getByRole("button", { name: "Send OTP" })).toBeVisible();
  });

  test("owner signs in with the code from the email (8 digits), stays signed in, and signs out", async ({ page }) => {
    const errors = watchErrors(page);
    await clearInbox();
    const sentAt = Date.now() - 2000;
    await requestEmailCode(page, "owner@e2e.test");
    const mail = await latestEmail("owner@e2e.test", sentAt);
    expect(mail.subject).toContain("ZELFX Nursly");
    const code = codeIn(mail.text);
    expect(code, `email body: ${mail.text.slice(0, 300)}`).toMatch(/^\d{8}$/);
    await enterCode(page, code);
    await page.waitForURL(/\/admin/);
    await expect(page.getByText("Owner Erickson").first()).toBeVisible();

    // Coming back to the sign-in page goes straight in.
    await page.goto("/login");
    await expect(page).toHaveURL(/\/admin/);
    await page.goto("/");
    await expect(page).toHaveURL(/\/admin/);

    await page.getByRole("button", { name: /sign out/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/login/);
    expect(errors).toEqual([]);
  });

  test("owner signs in by opening the link in the email", async ({ page }) => {
    await clearInbox();
    const sentAt = Date.now() - 2000;
    await requestEmailCode(page, "owner@e2e.test");
    const link = linkIn((await latestEmail("owner@e2e.test", sentAt)).text);
    expect(link).not.toBe("");
    await page.goto(link);
    await page.waitForURL(/\/admin/);
  });

  test("a wrong code says so and stays on the sign-in page", async ({ page }) => {
    await clearInbox();
    await requestEmailCode(page, "owner@e2e.test");
    await enterCode(page, "11112222");
    await expect(page.getByText(/didn.t work/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /send a new code/i })).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("pressing Enter and clicking Sign in together still signs in", async ({ page }) => {
    await clearInbox();
    const sentAt = Date.now() - 2000;
    await requestEmailCode(page, "owner@e2e.test");
    const code = codeIn((await latestEmail("owner@e2e.test", sentAt)).text);
    const box = page.locator('input[autocomplete="one-time-code"]');
    await box.fill(code);
    await Promise.all([box.press("Enter"), page.click('button:has-text("Sign in")', { force: true })]);
    await page.waitForURL(/\/admin/);
    await expect(page.getByText(/didn.t work/i)).toHaveCount(0);
  });

  test("typing the code after the email's link was opened in the same browser carries on", async ({ page, context }) => {
    await clearInbox();
    const sentAt = Date.now() - 2000;
    await requestEmailCode(page, "owner@e2e.test");
    const mail = await latestEmail("owner@e2e.test", sentAt);
    const other = await context.newPage();
    await other.goto(linkIn(mail.text));
    await other.waitForURL(/\/admin/);
    await enterCode(page, codeIn(mail.text));
    await page.waitForURL(/\/admin/);
  });

  test("only the newest email's code works, and the message says what to do", async ({ page }) => {
    await clearInbox();
    let sentAt = Date.now() - 2000;
    await requestEmailCode(page, "owner@e2e.test");
    const oldCode = codeIn((await latestEmail("owner@e2e.test", sentAt)).text);
    sentAt = Date.now() - 500;
    await requestEmailCode(page, "owner@e2e.test");
    const newCode = codeIn((await latestEmail("owner@e2e.test", sentAt)).text);
    expect(newCode).not.toBe(oldCode);
    await enterCode(page, oldCode);
    await expect(page.getByText(/only the code in the newest email works/i)).toBeVisible();
    await enterCode(page, newCode);
    await page.waitForURL(/\/admin/);
  });

  test("an old link that was already used explains what to do", async ({ page }) => {
    await clearInbox();
    const sentAt = Date.now() - 2000;
    await requestEmailCode(page, "owner@e2e.test");
    const link = linkIn((await latestEmail("owner@e2e.test", sentAt)).text);
    await page.goto(link);
    await page.waitForURL(/\/admin/);
    await page.getByRole("button", { name: /sign out/i }).click();
    await page.goto(link);
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText(/didn.t work|expired|invalid/i).first()).toBeVisible();
  });

  test("an account whose profile went missing is repaired on sign-in", async ({ page }) => {
    const db = admin();
    await db.from("invitations").insert({ role: "doctor", full_name: "Dr. Stuck", email: "stuck@e2e.test" });
    const { data: created, error } = await db.auth.admin.createUser({ email: "stuck@e2e.test", email_confirm: true });
    expect(error).toBeNull();
    // Simulate a login made before the database was reset: no profile, invite still pending.
    await db.from("profiles").delete().eq("id", created.user!.id);
    await db.from("invitations").update({ status: "pending", accepted_by: null, accepted_at: null }).eq("email", "stuck@e2e.test");

    await clearInbox();
    const sentAt = Date.now() - 2000;
    await requestEmailCode(page, "stuck@e2e.test");
    await enterCode(page, codeIn((await latestEmail("stuck@e2e.test", sentAt)).text));
    await page.waitForURL(/\/doctor/);
    const { data: profile } = await db.from("profiles").select("role").eq("id", created.user!.id).single();
    expect(profile?.role).toBe("doctor");
  });

  test("someone who was never invited is told so and gets no code", async ({ page }) => {
    await clearInbox();
    await page.goto("/login");
    await page.click('button:has-text("Email code")');
    await page.fill("#email", "nobody-invited@e2e.test");
    await page.click('button:has-text("Email me a sign-in code")');
    await expect(page.getByText(/this email is not registered/i)).toBeVisible();
    await expect(page.locator('input[autocomplete="one-time-code"]')).toHaveCount(0);
    const { data } = await admin().auth.admin.listUsers();
    expect(data.users.some((u) => u.email === "nobody-invited@e2e.test")).toBe(false);
  });

  test("the invite link sends the code to the invited email, with no email box, and opens the nurse's clients", async ({ page }) => {
    const db = admin();
    const { data: inv } = await db.from("invitations")
      .insert({ role: "nurse", full_name: "Invited Nurse", email: "invited-nurse@e2e.test" }).select("token").single();
    await clearInbox();
    const sentAt = Date.now() - 2000;
    await page.goto(`/invite/${inv!.token}`);
    await expect(page.getByText(/Hello Invited Nurse/)).toBeVisible();
    await expect(page.getByTestId("invited-email")).toHaveText("invited-nurse@e2e.test");
    await expect(page.locator("#email")).toHaveCount(0);
    await page.click('button:has-text("Send my sign-in code")');
    await expect(page.locator('input[autocomplete="one-time-code"]')).toBeVisible();
    await expect(page.getByText(/use a different email/i)).toHaveCount(0);
    await enterCode(page, codeIn((await latestEmail("invited-nurse@e2e.test", sentAt)).text));
    await page.waitForURL(/\/nurse/);
    const { data: status } = await db.from("invitations").select("status").eq("token", inv!.token).single();
    expect(status?.status).toBe("accepted");
  });

  test("opening an invite link while signed in as someone else asks to sign out first", async ({ page }) => {
    const { data: inv } = await admin().from("invitations")
      .insert({ role: "doctor", full_name: "Invited Doctor", email: "invited-doctor@e2e.test" }).select("token").single();
    await signInWithPhone(page, PHONES.admin);
    await page.goto(`/invite/${inv!.token}`);
    await expect(page.getByText(/signed in as/i)).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(new RegExp(`/invite/${inv!.token}`));
    await expect(page.getByTestId("invited-email")).toHaveText("invited-doctor@e2e.test");
  });

  test("a switched-off account is told it is not active", async ({ page }) => {
    const db = admin();
    await db.from("invitations").insert({ role: "nurse", full_name: "Former Nurse", email: "former@e2e.test" });
    const { data: created } = await db.auth.admin.createUser({ email: "former@e2e.test", email_confirm: true });
    await db.from("profiles").update({ is_active: false }).eq("id", created.user!.id);
    await clearInbox();
    const sentAt = Date.now() - 2000;
    await requestEmailCode(page, "former@e2e.test");
    await enterCode(page, codeIn((await latestEmail("former@e2e.test", sentAt)).text));
    await expect(page.getByText(/not active/i)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("phone sign-in with OTP works for the owner and keeps the page asked for", async ({ page }) => {
    await page.goto("/admin/plans");
    await expect(page).toHaveURL(/\/login/);
    await page.fill("#phone", PHONES.admin.replace("+91", ""));
    await page.click('button:has-text("Send OTP")');
    await enterCode(page, "123456");
    await page.waitForURL(/\/admin\/plans/);
  });

  test("a wrong phone OTP says so", async ({ page }) => {
    await page.goto("/login");
    await page.fill("#phone", PHONES.admin);
    await page.click('button:has-text("Send OTP")');
    await enterCode(page, "654321");
    await expect(page.locator(".card")).toContainText(/wrong|invalid|expired/i);
    await expect(page).toHaveURL(/\/login/);
  });
});


import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ANON_KEY, BASE_URL, MAILPIT_URL, SERVICE_ROLE_KEY, SUPABASE_URL, TEST_CODE } from "./env";

export const admin = (): SupabaseClient =>
  createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

/** A signed-in API client, the same way the nurse app talks to the backend. */
export async function apiAs(phone: string): Promise<{ sb: SupabaseClient; uid: string }> {
  await new Promise((r) => setTimeout(r, 1100)); // one SMS per number per second
  const sb = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: se } = await sb.auth.signInWithOtp({ phone });
  if (se) throw se;
  const { data, error } = await sb.auth.verifyOtp({ phone, token: TEST_CODE, type: "sms" });
  if (error) throw error;
  return { sb, uid: data.user!.id };
}

/** Collects browser errors so a test can assert the page didn't crash. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

export async function newPage(browser: Browser, mobile = false): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  const page = await ctx.newPage();
  return { ctx, page, errors: watchErrors(page) };
}

export async function signInWithPhone(page: Page, phone: string, start = "/login") {
  await page.waitForTimeout(1100); // one SMS per number per second
  await page.goto(start);
  await page.fill("#phone", phone);
  await page.click('button:has-text("Send OTP")');
  await page.fill('input[autocomplete="one-time-code"]', TEST_CODE);
  await page.click('button:has-text("Sign in")');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20_000 });
}

export async function phoneSession(browser: Browser, phone: string, mobile = false) {
  const s = await newPage(browser, mobile);
  await signInWithPhone(s.page, phone);
  return s;
}

/** Submits a form that should be refused, skipping the browser's own checks so the server's are tested. */
export async function expectRefused(page: Page, button: string, message: RegExp) {
  await page.$$eval("form", (forms) => forms.forEach((f) => ((f as HTMLFormElement).noValidate = true)));
  const before = page.url();
  await page.click(button);
  await page.waitForURL((u) => u.href !== before && u.searchParams.has("error"), { timeout: 15_000 });
  await page.waitForLoadState("networkidle");
  expect(new URL(page.url()).searchParams.get("error") ?? "").toMatch(message);
  await expect(page.getByText(message).first()).toBeVisible();
}

/** Submits a form and waits for the server action to finish rendering. */
export async function submit(page: Page, selector: string) {
  const posted = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).origin === new URL(page.url()).origin, { timeout: 20_000 });
  const before = page.url();
  await page.click(selector);
  await posted;
  // Server actions redirect back with ?ok=... or ?error=...; wait for that render to land.
  await page.waitForURL((u) => u.href !== before, { timeout: 3_000 }).catch(() => {});
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  const problem = new URL(page.url()).searchParams.get("error");
  if (problem) throw new Error(`The page reported a problem: ${problem}`);
}

// ---- Mailpit (local email inbox) ----
type MailSummary = { ID: string; To: { Address: string }[]; Created: string };
export async function clearInbox() {
  await fetch(`${MAILPIT_URL}/api/v1/messages`, { method: "DELETE" });
}
export async function latestEmail(to: string, after = 0): Promise<{ text: string; html: string; subject: string }> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const list = (await res.json()) as { messages?: (MailSummary & { Subject: string })[] };
    const msgs = (list.messages ?? []).filter((m) => new Date(m.Created).getTime() >= after);
    if (msgs.length) {
      const m = await fetch(`${MAILPIT_URL}/api/v1/message/${msgs[0].ID}`).then((r) => r.json());
      return { text: m.Text ?? "", html: m.HTML ?? "", subject: m.Subject ?? "" };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No email arrived for ${to}`);
}
export const codeIn = (text: string) => text.match(/\b(\d{6,10})\b/)?.[1] ?? "";
export const linkIn = (text: string) => text.match(/https?:\/\/[^\s)"]+\/auth\/v1\/verify\?[^\s)"]+/)?.[0]?.replace(/&amp;/g, "&") ?? "";

export async function requestEmailCode(page: Page, email: string) {
  // Supabase allows one email per address per second (locally; 60s when hosted).
  await page.waitForTimeout(1100);
  await page.goto("/login");
  await page.click('button:has-text("Email code")');
  await page.fill("#email", email);
  await page.click('button:has-text("Email me a sign-in code")');
  await expect(page.locator('input[autocomplete="one-time-code"]')).toBeVisible();
}

export async function enterCode(page: Page, code: string) {
  await page.fill('input[autocomplete="one-time-code"]', code);
  await page.click('button:has-text("Sign in")');
}

export const todayInKochi = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
/** "HH:MM" in Kochi a few minutes from now (a visit can't be booked for a time that has passed). */
export const soonInKochi = (minutes = 10) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(Date.now() + minutes * 60e3));
export { BASE_URL };

// Tiny valid files for uploads.
export const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);
export const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

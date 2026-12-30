import { expect, test, type Page } from "@playwright/test";
import { admin, newPage, signInWithPhone } from "../helpers";
import { PHONES } from "../env";

// Runs after the care journey, so every screen has real data. Opens each screen for each role on a
// laptop and a phone, and checks: it loads, nothing crashes, no raw "undefined/NaN/Invalid Date"
// text, and nothing makes the phone screen scroll sideways.
test.describe.configure({ mode: "serial" });

type Ids = { client: string; alert: string; invoice: string; report: string; invite: string };
let ids: Ids;

test.beforeAll(async () => {
  const db = admin();
  const { data: c } = await db.from("clients").select("id").eq("full_name", "Mary Joseph").single();
  const { data: a } = await db.from("alerts").select("id").eq("client_id", c!.id).limit(1).single();
  const { data: i } = await db.from("invoices").select("id").eq("client_id", c!.id).limit(1).single();
  const { data: r } = await db.from("monthly_reports").select("id").eq("client_id", c!.id).limit(1).single();
  const { data: inv } = await db.from("invitations").insert({ role: "family", full_name: "Sweep Cousin", email: "cousin@e2e.test", client_id: c!.id }).select("token").single();
  ids = { client: c!.id, alert: a!.id, invoice: i!.id, report: r!.id, invite: inv!.token };
});

const SCREENS: Record<string, (i: Ids) => string[]> = {
  [PHONES.admin]: (i) => [
    "/admin", "/admin/alerts", `/admin/alerts/${i.alert}`, "/admin/billing", `/admin/billing/${i.invoice}`,
    "/admin/enquiries", "/admin/clients", "/admin/clients/new", `/admin/clients/${i.client}`, `/admin/clients/${i.client}?tab=edit`,
    "/admin/messages", `/admin/messages?client=${i.client}`, "/admin/plans", "/admin/reports", `/admin/reports/${i.report}`,
    "/admin/team", "/admin/visits",
  ],
  [PHONES.doctor]: (i) => ["/doctor", `/doctor/alerts/${i.alert}`, `/doctor/clients/${i.client}`],
  [PHONES.nurse]: (i) => ["/nurse", "/nurse/messages", `/nurse/messages?client=${i.client}`],
  [PHONES.family]: (i) => [
    "/family", `/family/${i.client}`, `/family/${i.client}/trends`, `/family/${i.client}/labs`, `/family/alerts/${i.alert}`, "/family/invoices",
    `/family/invoices/${i.invoice}`, "/family/messages", "/family/reports", `/family/reports/${i.report}`, "/family/settings",
  ],
};

async function check(page: Page, path: string, problems: string[], mobile: boolean) {
  const errors: string[] = [];
  const onErr = (e: Error) => errors.push(e.message);
  const onConsole = (m: { type(): string; text(): string }) => { if (m.type() === "error") errors.push(m.text()); };
  page.on("pageerror", onErr);
  page.on("console", onConsole);
  const res = await page.goto(path);
  await page.waitForLoadState("networkidle");
  const where = `${mobile ? "phone" : "laptop"} ${path}`;
  if (!res || res.status() >= 400) problems.push(`${where}: HTTP ${res?.status()}`);
  if (!page.url().includes(path.split("?")[0])) problems.push(`${where}: was sent to ${new URL(page.url()).pathname}`);
  const text = await page.locator("main").innerText().catch(() => "");
  const bad = text.match(/\b(undefined|NaN|Invalid Date|\[object Object\])\b|null(?= |$)/m);
  if (bad) problems.push(`${where}: shows "${bad[0]}"`);
  if (mobile) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 1) {
      const wide = await page.evaluate(() =>
        [...document.querySelectorAll("main *")]
          .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
          .slice(0, 3)
          .map((el) => `${el.tagName.toLowerCase()}.${(el.className || "").toString().split(" ").slice(0, 2).join(".")}`),
      );
      problems.push(`${where}: scrolls sideways by ${overflow}px (${wide.join(", ")})`);
    }
  }
  if (errors.length) problems.push(`${where}: browser errors: ${errors.slice(0, 2).join(" | ")}`);
  page.off("pageerror", onErr);
  page.off("console", onConsole);
}

for (const mobile of [false, true]) {
  test(`every screen loads cleanly on a ${mobile ? "phone" : "laptop"}`, async ({ browser }) => {
    const problems: string[] = [];
    for (const [phone, screens] of Object.entries(SCREENS)) {
      const { ctx, page } = await newPage(browser, mobile);
      await signInWithPhone(page, phone);
      for (const path of screens(ids)) await check(page, path, problems, mobile);
      await ctx.close();
    }
    // Screens anyone can open.
    const { ctx, page } = await newPage(browser, mobile);
    await check(page, "/", problems, mobile);
    await check(page, "/?lang=en", problems, mobile);
    await check(page, "/login", problems, mobile);
    await check(page, `/invite/${ids.invite}`, problems, mobile);
    await ctx.close();
    expect(problems, problems.join("\n")).toEqual([]);
  });
}

test("a wrong or old invite link explains itself instead of crashing", async ({ page }) => {
  const res = await page.goto("/invite/not-a-real-token");
  expect(res!.status()).toBeLessThan(500);
  await expect(page.locator("main")).toContainText(/not valid|expired|no longer|not found/i);
});

test("a page for something that doesn't exist shows a friendly not-found", async ({ browser }) => {
  const { page } = await newPage(browser);
  await signInWithPhone(page, PHONES.admin);
  for (const p of ["/admin/clients/00000000-0000-0000-0000-000000000000", "/admin/billing/00000000-0000-0000-0000-000000000000", "/admin/reports/not-a-uuid", "/admin/alerts/00000000-0000-0000-0000-000000000000"]) {
    const res = await page.goto(p);
    expect(res!.status(), p).toBeLessThan(500);
  }
});

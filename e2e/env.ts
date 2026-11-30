import fs from "node:fs";
import path from "node:path";

// Reads settings from the environment, falling back to apps/web/.env.local for local runs.
function fromEnvFile(): Record<string, string> {
  const file = path.join(__dirname, "..", "apps", "web", ".env.local");
  if (!fs.existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}
const file = fromEnvFile();
const get = (...names: string[]) => {
  for (const n of names) {
    const v = process.env[n] ?? file[n];
    if (v) return v.trim();
  }
  return "";
};

export const BASE_URL = get("E2E_BASE_URL") || "http://localhost:3000";
export const SUPABASE_URL = get("NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL") || "http://127.0.0.1:54321";
export const ANON_KEY = get("NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_ANON_KEY", "ANON_KEY");
export const SERVICE_ROLE_KEY = get("SUPABASE_SERVICE_ROLE_KEY", "SERVICE_ROLE_KEY");
export const MAILPIT_URL = get("MAILPIT_URL") || "http://127.0.0.1:54324";
export const RAZORPAY_WEBHOOK_SECRET = get("RAZORPAY_WEBHOOK_SECRET") || "testsecret";

// Phone numbers with a fixed code (supabase/config.jsonc auth.sms.test_otp).
export const PHONES = {
  admin: "+919800000001",
  nurse: "+919800000002",
  doctor: "+919800000003",
  family: "+971500000004",
} as const;
export const TEST_CODE = "123456";

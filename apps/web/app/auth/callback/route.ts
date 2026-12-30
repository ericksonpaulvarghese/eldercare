import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { safePath } from "@/lib/safe-path";
import { createClient } from "@/lib/supabase/server";

// Email sign-in links land here (US-01, families).
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const safeNext = safePath(url.searchParams.get("next"));
  const supabase = await createClient();

  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
      : { error: new Error("missing code") };

  if (error) console.error("sign-in link failed:", error.message);
  // Accept any invite sent to this person after their account already existed.
  else await supabase.rpc("claim_invitations").then(() => undefined, () => undefined);
  return NextResponse.redirect(new URL(error ? "/login?error=link" : safeNext, url.origin));
}

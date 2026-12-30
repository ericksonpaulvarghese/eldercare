import { NextResponse, type NextRequest } from "next/server";
import { safePath } from "@/lib/safe-path";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // An invite page signs out and comes back to itself; everything else goes to sign-in.
  const form = await request.formData().catch(() => null);
  const next = safePath(typeof form?.get("next") === "string" ? (form.get("next") as string) : null);
  return NextResponse.redirect(new URL(next.startsWith("/invite/") ? next : "/login", request.nextUrl.origin), { status: 303 });
}

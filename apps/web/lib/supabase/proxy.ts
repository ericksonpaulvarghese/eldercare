import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login", "/auth", "/invite", "/api/razorpay/webhook"];

/** Refreshes the Supabase session cookie and sends signed-out users to /login. */
export async function updateSession(request: NextRequest) {
  // A missing setting used to crash every page with a bare "Internal Server Error".
  // Say which one is missing instead (names only, never values).
  const missing = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"].filter((k) => !process.env[k]?.trim());
  if (missing.length) {
    return new NextResponse(
      `Setup incomplete: add ${missing.join(" and ")} in the hosting settings (Vercel: Settings > Environment Variables), then redeploy.`,
      { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } },
    );
  }
  // If Supabase sends a sign-in link to the wrong page (e.g. the site root), finish it at /auth/callback.
  const sp = request.nextUrl.searchParams;
  if ((sp.has("code") || sp.has("token_hash")) && !request.nextUrl.pathname.startsWith("/auth/")) {
    const url = request.nextUrl.clone();
    url.pathname = "/auth/callback";
    return NextResponse.redirect(url);
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!.trim(), process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);
  const path = request.nextUrl.pathname;
  if (!signedIn && !PUBLIC_PATHS.some((p) => path.startsWith(p))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // Keep the query too, so a link like /admin/messages?client=... opens the same thread after sign-in.
    url.search = path === "/" ? "" : `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return response;
}

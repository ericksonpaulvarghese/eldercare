import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import type { Profile, UserRole } from "@eldercare/shared";
import { createClient } from "@/lib/supabase/server";

export const HOME_FOR_ROLE: Record<UserRole, string> = {
  admin: "/admin",
  nurse: "/nurse",
  family: "/family",
  doctor: "/doctor",
};

export type AccountState =
  | { kind: "signed_out" }
  | { kind: "ok"; profile: Profile }
  /** Signed in, but no profile could be found or created. `reason` says why, in plain words. */
  | { kind: "no_profile"; email: string | null; phone: string | null; reason: string };

/**
 * Who is signed in, and whether their account is usable. Never throws.
 * Cached per request (layouts and pages both ask), and reads the signed session token locally
 * instead of asking the auth server each time, which saves a round trip to Supabase on every page.
 */
export const getAccount = cache(async (): Promise<AccountState> => {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  if (!claims?.sub) return { kind: "signed_out" };
  const userId = claims.sub;
  const who = { email: (claims.email as string | undefined) || null, phone: (claims.phone as string | undefined) || null };
  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
  if (error) {
    return {
      kind: "no_profile",
      ...who,
      reason:
        error.code === "42501"
          ? "The database is missing an update that lets the app read it. Run fix-sign-in-now.sql in the Supabase SQL Editor."
          : `The database could not be read (${error.message}).`,
    };
  }
  if (data) return { kind: "ok", profile: data as Profile };
  // Signed in but no profile (e.g. the account existed before the database was set up): create it.
  const { error: rpcError } = await supabase.rpc("ensure_profile");
  if (rpcError) {
    const missing = rpcError.code === "PGRST202" || /ensure_profile/.test(rpcError.message);
    return {
      kind: "no_profile",
      ...who,
      reason: missing
        ? "The database is missing the latest update. Run fix-sign-in-now.sql in the Supabase SQL Editor."
        : `Your account could not be set up (${rpcError.message}).`,
    };
  }
  const { data: again } = await supabase.from("profiles").select("*").eq("id", userId).maybeSingle();
  if (again) return { kind: "ok", profile: again as Profile };
  return { kind: "no_profile", ...who, reason: "Your account could not be set up." };
});

export async function getProfile(): Promise<Profile | null> {
  const a = await getAccount();
  return a.kind === "ok" ? a.profile : null;
}

/** Use at the top of a page or action: returns the profile, or redirects. */
export async function requireRole(...roles: UserRole[]): Promise<Profile> {
  const profile = await getProfile();
  if (!profile) redirect("/login?error=account");
  if (!profile.is_active) redirect("/login?error=inactive");
  if (roles.length && !roles.includes(profile.role)) redirect(HOME_FOR_ROLE[profile.role]);
  return profile;
}

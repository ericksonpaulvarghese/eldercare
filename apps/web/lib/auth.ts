import "server-only";
import { redirect } from "next/navigation";
import type { Profile, UserRole } from "@eldercare/shared";
import { createClient } from "@/lib/supabase/server";

export const HOME_FOR_ROLE: Record<UserRole, string> = {
  admin: "/admin",
  nurse: "/nurse",
  family: "/family",
  doctor: "/doctor",
};

export async function getProfile(): Promise<Profile | null> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data } = await supabase.from("profiles").select("*").eq("id", auth.user.id).maybeSingle();
  if (data) return data as Profile;
  // Signed in but no profile (e.g. the account existed before the database was set up): create it.
  await supabase.rpc("ensure_profile");
  const { data: again } = await supabase.from("profiles").select("*").eq("id", auth.user.id).maybeSingle();
  return (again as Profile) ?? null;
}

/** Use at the top of a page or action: returns the profile, or redirects. */
export async function requireRole(...roles: UserRole[]): Promise<Profile> {
  const profile = await getProfile();
  if (!profile) redirect("/login");
  if (!profile.is_active) redirect("/login?error=inactive");
  if (roles.length && !roles.includes(profile.role)) redirect(HOME_FOR_ROLE[profile.role]);
  return profile;
}

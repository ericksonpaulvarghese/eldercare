"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toE164, type UserRole } from "@eldercare/shared";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const STAFF_ROLES: UserRole[] = ["nurse", "doctor", "admin"];

function back(params: Record<string, string>): never {
  redirect(`/admin/team?${new URLSearchParams(params)}`);
}

// US-03
export async function inviteStaffAction(fd: FormData) {
  const admin = await requireRole("admin");
  const role = String(fd.get("role")) as UserRole;
  const fullName = String(fd.get("full_name") ?? "").trim();
  const phoneRaw = String(fd.get("phone") ?? "").trim();
  const email = String(fd.get("email") ?? "").trim().toLowerCase() || null;
  const phone = phoneRaw ? toE164(phoneRaw) : null;
  if (!STAFF_ROLES.includes(role)) back({ error: "Pick a role." });
  if (!fullName) back({ error: "Name is required." });
  if (phoneRaw && !phone) back({ error: "That phone number doesn't look valid." });
  if (!phone && !email) back({ error: "Give a phone number or an email." });
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invitations")
    .insert({ role, full_name: fullName, phone, email, invited_by: admin.id })
    .select("token")
    .single();
  if (error) back({ error: error.message });
  revalidatePath("/admin/team");
  back({ ok: "Invitation created. Share the link.", invite: data.token });
}

export async function resendInviteAction(id: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("resend_invitation", { p_id: id });
  if (error) back({ error: error.message });
  revalidatePath("/admin/team");
  back({ ok: "Invitation renewed for 7 days.", invite: (data as { token: string }).token });
}

export async function revokeInviteAction(id: string) {
  await requireRole("admin");
  const supabase = await createClient();
  await supabase.from("invitations").update({ status: "revoked" }).eq("id", id);
  revalidatePath("/admin/team");
  back({ ok: "Invitation revoked." });
}

export async function updateMemberAction(id: string, fd: FormData) {
  await requireRole("admin");
  const role = String(fd.get("role")) as UserRole;
  const isActive = fd.get("is_active") === "on";
  const cap = Number(fd.get("max_active_clients") || 0) || null;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_update_profile", {
    p_id: id, p_role: role, p_is_active: isActive, p_max_active_clients: cap,
  });
  if (error) back({ error: error.message });
  revalidatePath("/admin/team");
  back({ ok: "Saved." });
}

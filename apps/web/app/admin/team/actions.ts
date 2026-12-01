"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toE164, type UserRole } from "@eldercare/shared";
import { requireRole } from "@/lib/auth";
import { EMAIL_NEEDED, smsSignInEnabled } from "@/lib/signin";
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
  if (!email && !smsSignInEnabled()) back({ error: EMAIL_NEEDED });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back({ error: "That email address doesn't look valid." });
  const supabase = await createClient();

  // Already signed in once (for example before being invited)? An invitation only applies to a new
  // account, so give the existing account the role now instead of leaving the invite unused forever.
  const { data: existing } = await supabase
    .from("profiles")
    .select("id, role, full_name")
    .or([phone ? `phone.eq.${phone.replace("+", "")},phone.eq.${phone}` : "", email ? `email.eq.${email}` : ""].filter(Boolean).join(","))
    .limit(1)
    .maybeSingle();
  if (existing) {
    if (existing.role === role) back({ error: `${existing.full_name || "That person"} already has a ${role} account. They can sign in now.` });
    if (existing.role === "family") {
      const { count } = await supabase.from("family_links").select("client_id", { count: "exact", head: true }).eq("family_member_id", existing.id);
      if (count) back({ error: "That phone or email belongs to a family member. Use a different one for their staff account." });
    }
    const { error: upErr } = await supabase.rpc("admin_update_profile", { p_id: existing.id, p_role: role, p_is_active: true, p_max_active_clients: null });
    if (upErr) back({ error: upErr.message });
    if (!existing.full_name) await supabase.rpc("admin_set_profile_name", { p_id: existing.id, p_full_name: fullName });
    await supabase.from("invitations").insert({
      role, full_name: fullName, phone, email, invited_by: admin.id, status: "accepted", accepted_by: existing.id, accepted_at: new Date().toISOString(),
    });
    revalidatePath("/admin/team");
    back({ ok: `${fullName} already had an account, so they are now a ${role}. They just need to sign in again.` });
  }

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
  if (!data || !(data as { token?: string }).token) back({ error: "That invitation was already used, so it can't be sent again." });
  revalidatePath("/admin/team");
  back({ ok: "Invitation renewed for 7 days.", invite: (data as { token: string }).token });
}

export async function revokeInviteAction(id: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { error } = await supabase.from("invitations").update({ status: "revoked" }).eq("id", id).neq("status", "accepted");
  if (error) back({ error: error.message });
  revalidatePath("/admin/team");
  back({ ok: "Invitation revoked." });
}

export async function updateMemberAction(id: string, fd: FormData) {
  await requireRole("admin");
  const role = String(fd.get("role")) as UserRole;
  const isActive = fd.get("is_active") === "on";
  const cap = Number(fd.get("max_active_clients") || 0) || null;
  if (!STAFF_ROLES.includes(role)) back({ error: "Pick a role." });
  const supabase = await createClient();
  // A nurse who is switched off or moved to another role would keep their clients, and those
  // clients' visits would go to someone who no longer sees them. Move the clients first.
  const { data: current } = await supabase.from("profiles").select("role, full_name").eq("id", id).maybeSingle();
  if (current?.role === "nurse" && (!isActive || role !== "nurse")) {
    const { count } = await supabase.from("clients").select("id", { count: "exact", head: true })
      .eq("primary_nurse_id", id).in("status", ["draft", "active", "paused"]);
    if (count) {
      back({ error: `${current.full_name || "This nurse"} still looks after ${count} client${count > 1 ? "s" : ""}. Assign ${count > 1 ? "them" : "it"} to another nurse first (open each client, Primary nurse).` });
    }
  }
  const { error } = await supabase.rpc("admin_update_profile", {
    p_id: id, p_role: role, p_is_active: isActive, p_max_active_clients: cap,
  });
  if (error) back({ error: error.message });
  revalidatePath("/admin/team");
  back({ ok: "Saved." });
}

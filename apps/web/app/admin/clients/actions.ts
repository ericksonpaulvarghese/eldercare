"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { toE164 } from "@eldercare/shared";
import { requireRole } from "@/lib/auth";
import { activationGaps, parseClientForm, parseLatLng, pinProblem } from "@/lib/forms";
import { EMAIL_NEEDED, smsSignInEnabled } from "@/lib/signin";
import { createClient } from "@/lib/supabase/server";

function back(id: string, params: Record<string, string>): never {
  redirect(`/admin/clients/${id}?${new URLSearchParams(params)}`);
}

// US-04
export type ClientFormState = { fieldErrors?: Record<string, string | undefined>; error?: string; values?: Record<string, string | string[]> };

function formValues(fd: FormData): Record<string, string | string[]> {
  const v: Record<string, string | string[]> = {};
  for (const k of new Set(fd.keys())) {
    if (k.startsWith("$")) continue;
    const all = fd.getAll(k).map(String);
    v[k] = k === "preferred_days" ? all : all[0];
  }
  return v;
}

export async function createClientAction(_prev: ClientFormState, fd: FormData): Promise<ClientFormState> {
  await requireRole("admin");
  const parsed = parseClientForm(fd);
  if ("error" in parsed) return { fieldErrors: parsed.fieldErrors, error: "Please fix the fields marked in red.", values: formValues(fd) };
  const supabase = await createClient();
  const { data, error } = await supabase.from("clients").insert(parsed.data).select("id").single();
  if (error) return { error: `Could not save: ${error.message}`, values: formValues(fd) };
  revalidatePath("/admin/clients");
  redirect(`/admin/clients/${data.id}?ok=Client created. Next: upload the consent form and assign a nurse.`);
}

export async function updateClientAction(id: string, _prev: ClientFormState, fd: FormData): Promise<ClientFormState> {
  await requireRole("admin");
  const parsed = parseClientForm(fd);
  if ("error" in parsed) return { fieldErrors: parsed.fieldErrors, error: "Please fix the fields marked in red.", values: formValues(fd) };
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update(parsed.data).eq("id", id);
  if (error) return { error: `Could not save: ${error.message}`, values: formValues(fd) };
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Saved." });
}

// US-04: consent form must be uploaded before activation.
export async function uploadConsentAction(id: string, fd: FormData) {
  await requireRole("admin");
  const file = fd.get("consent");
  const signedOn = String(fd.get("consent_signed_on") ?? "") || null;
  if (!(file instanceof File) || file.size === 0) back(id, { error: "Choose the signed consent form (PDF or photo)." });
  if (file.size > 10 * 1024 * 1024) back(id, { error: "File is larger than 10 MB." });
  if (!/^(application\/pdf|image\/(jpeg|png|webp|heic|heif))$/.test(file.type) && !/\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    back(id, { error: "Upload the consent form as a PDF or a photo (JPG, PNG, HEIC)." });
  }
  const supabase = await createClient();
  const ext = (file.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "");
  const path = `${id}/consent-${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage.from("consent-forms").upload(path, file, { contentType: file.type });
  if (upErr) back(id, { error: upErr.message });
  const { error } = await supabase
    .from("clients")
    .update({ consent_document_path: path, consent_signed_on: signedOn })
    .eq("id", id);
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Consent form uploaded." });
}

export async function viewConsentAction(id: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("consent_document_path").eq("id", id).single();
  if (!c?.consent_document_path) back(id, { error: "No consent form uploaded." });
  const { data, error } = await supabase.storage.from("consent-forms").createSignedUrl(c.consent_document_path, 60);
  if (error || !data) back(id, { error: error?.message ?? "Could not open file." });
  redirect(data.signedUrl);
}

export async function setStatusAction(id: string, status: "draft" | "active" | "paused" | "ended") {
  await requireRole("admin");
  const supabase = await createClient();
  const { data: c } = await supabase.from("clients").select("consent_document_path, plan_id, primary_nurse_id, latitude, longitude").eq("id", id).single();
  const gaps = c ? activationGaps(c) : ["the client was not found"];
  if (status === "active" && gaps.length) back(id, { error: `Before activating: ${gaps.join(", ")}.` });
  const { error } = await supabase.from("clients").update({ status }).eq("id", id);
  if (error) back(id, { error: error.message });
  let extra = "";
  if (status === "active") {
    const { data: n } = await supabase.rpc("generate_visits", { p_client: id, p_weeks: 4 });
    extra = n ? ` ${n} visit(s) scheduled for the next 4 weeks.` : " Add a plan to schedule visits.";
  }
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: `Client is now ${status}.${extra}` });
}

// US-07: assign a primary nurse; going over the cap shows a warning but is allowed.
export async function assignNurseAction(id: string, fd: FormData) {
  await requireRole("admin");
  const nurseId = String(fd.get("nurse_id") ?? "") || null;
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({ primary_nurse_id: nurseId }).eq("id", id);
  if (error) back(id, { error: error.message });
  let warn = "";
  if (nurseId) {
    const { data: load } = await supabase.from("nurse_load").select("*").eq("nurse_id", nurseId).single();
    if (load && load.assigned_clients > load.max_active_clients) {
      warn = `${load.full_name} now has ${load.assigned_clients} clients, over the cap of ${load.max_active_clients}.`;
    }
  }
  revalidatePath(`/admin/clients/${id}`);
  back(id, warn ? { warn } : { ok: nurseId ? "Nurse assigned." : "Nurse removed." });
}

export async function setPlanAction(id: string, fd: FormData) {
  await requireRole("admin");
  const planId = String(fd.get("plan_id") ?? "") || null;
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({ plan_id: planId }).eq("id", id);
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Plan updated." });
}

export async function addEmergencyContactAction(id: string, fd: FormData) {
  await requireRole("admin");
  const name = String(fd.get("name") ?? "").trim();
  const phone = toE164(String(fd.get("phone") ?? ""));
  const relation = String(fd.get("relation") ?? "").trim() || null;
  if (!name || !phone) back(id, { error: "Emergency contact needs a name and a valid phone number." });
  const supabase = await createClient();
  const { count } = await supabase.from("emergency_contacts").select("*", { count: "exact", head: true }).eq("client_id", id);
  const { error } = await supabase
    .from("emergency_contacts")
    .insert({ client_id: id, name, phone, relation, priority: (count ?? 0) + 1 });
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Emergency contact added." });
}

export async function removeEmergencyContactAction(id: string, contactId: string) {
  await requireRole("admin");
  const supabase = await createClient();
  await supabase.from("emergency_contacts").delete().eq("id", contactId).eq("client_id", id);
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Emergency contact removed." });
}

// US-05: invite a family member to this client. Linked automatically when they first sign in.
export async function inviteFamilyAction(id: string, fd: FormData) {
  const admin = await requireRole("admin");
  const fullName = String(fd.get("full_name") ?? "").trim();
  const phoneRaw = String(fd.get("phone") ?? "").trim();
  const email = String(fd.get("email") ?? "").trim().toLowerCase() || null;
  const isBilling = fd.get("is_billing_contact") === "on";
  const phone = phoneRaw ? toE164(phoneRaw) : null;
  if (!fullName) back(id, { error: "Family member needs a name." });
  if (phoneRaw && !phone) back(id, { error: "That phone number doesn't look valid." });
  if (!phone && !email) back(id, { error: "Give a phone number or an email." });
  if (!email && !smsSignInEnabled()) back(id, { error: EMAIL_NEEDED });
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back(id, { error: "That email address doesn't look valid." });
  const supabase = await createClient();

  // Already has an account? Link straight away.
  const { data: existing } = await supabase
    .from("profiles")
    .select("id, role")
    .or([phone ? `phone.eq.${phone.replace("+", "")},phone.eq.${phone}` : "", email ? `email.eq.${email}` : ""].filter(Boolean).join(","))
    .limit(1)
    .maybeSingle();
  if (existing) {
    if (existing.role !== "family") back(id, { error: "That person already has a staff account." });
    if (isBilling) await supabase.from("family_links").update({ is_billing_contact: false }).eq("client_id", id);
    const { error } = await supabase
      .from("family_links")
      .upsert({ client_id: id, family_member_id: existing.id, is_billing_contact: isBilling });
    if (error) back(id, { error: error.message });
    revalidatePath(`/admin/clients/${id}`);
    back(id, { ok: `${fullName} already had an account and is now linked.` });
  }

  const { data: inv, error } = await supabase
    .from("invitations")
    .insert({ role: "family", full_name: fullName, phone, email, client_id: id, is_billing_contact: isBilling, invited_by: admin.id })
    .select("token")
    .single();
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Invitation created. Share the link below.", invite: inv.token });
}

export async function setBillingContactAction(id: string, memberId: string) {
  await requireRole("admin");
  const supabase = await createClient();
  await supabase.from("family_links").update({ is_billing_contact: false }).eq("client_id", id);
  const { error } = await supabase
    .from("family_links")
    .update({ is_billing_contact: true })
    .eq("client_id", id)
    .eq("family_member_id", memberId);
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Billing contact updated." });
}

export async function unlinkFamilyAction(id: string, memberId: string) {
  await requireRole("admin");
  const supabase = await createClient();
  await supabase.from("family_links").delete().eq("client_id", id).eq("family_member_id", memberId);
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Family member unlinked." });
}

export async function assignDoctorAction(id: string, fd: FormData) {
  await requireRole("admin");
  const doctorId = String(fd.get("doctor_id") ?? "");
  if (!doctorId) back(id, { error: "Pick a doctor." });
  const supabase = await createClient();
  const { error } = await supabase.from("client_doctors").upsert({ client_id: id, doctor_id: doctorId });
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Doctor added." });
}

export async function removeDoctorAction(id: string, doctorId: string) {
  await requireRole("admin");
  const supabase = await createClient();
  await supabase.from("client_doctors").delete().eq("client_id", id).eq("doctor_id", doctorId);
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Doctor removed." });
}

// ---------------------------------------------------------------------------
// Schedule (US-08)
// ---------------------------------------------------------------------------
export async function generateScheduleAction(id: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("generate_visits", { p_client: id, p_weeks: 4 });
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, data ? { ok: `${data} visit(s) scheduled for the next 4 weeks.` } : { warn: "No new visits. The client needs to be active with a plan, or the schedule is already full." });
}

const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** "2026-12-03" + "10:30" in IST → ISO timestamp. */
function istToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  return new Date(`${date}T${time}:00+05:30`).toISOString();
}

export async function addExtraVisitAction(id: string, fd: FormData) {
  await requireRole("admin");
  const at = istToIso(String(fd.get("date") ?? ""), String(fd.get("time") ?? ""));
  if (!at) back(id, { error: "Pick a date and time." });
  if (String(fd.get("date")) < todayIst()) back(id, { error: "That date has already passed. Pick today or a later date." });
  if (new Date(at).getTime() < Date.now()) back(id, { error: "That time has already passed today. Pick a later time." });
  const supabase = await createClient();
  // A visit for a client who isn't active would go to the nurse's list for someone not in service.
  const { data: c } = await supabase.from("clients").select("status").eq("id", id).maybeSingle();
  if (c?.status !== "active") back(id, { error: "Activate the client before adding visits." });
  const { error } = await supabase.rpc("add_extra_visit", { p_client: id, p_at: at });
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "One-off visit added." });
}

export async function moveVisitAction(id: string, visitId: string, fd: FormData) {
  await requireRole("admin");
  const at = istToIso(String(fd.get("date") ?? ""), String(fd.get("time") ?? ""));
  if (!at) back(id, { error: "Pick a date and time." });
  if (String(fd.get("date")) < todayIst()) back(id, { error: "That date has already passed. Pick today or a later date." });
  if (new Date(at).getTime() < Date.now()) back(id, { error: "That time has already passed today. Pick a later time." });
  const supabase = await createClient();
  const { data: moved, error } = await supabase.from("visits").update({ scheduled_at: at }).eq("id", visitId).eq("status", "scheduled").select("id");
  if (error) back(id, { error: error.message });
  if (!moved?.length) back(id, { error: "That visit can't be moved any more (it was already started, done or cancelled)." });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Visit moved." });
}

export async function cancelVisitAction(id: string, visitId: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { data: cancelled, error } = await supabase
    .from("visits")
    .update({ status: "cancelled", cancelled_reason: "Cancelled by admin" })
    .eq("id", visitId)
    .eq("status", "scheduled")
    .select("id");
  if (error) back(id, { error: error.message });
  if (!cancelled?.length) back(id, { error: "That visit can't be cancelled any more (it was already started or done)." });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: "Visit cancelled." });
}

// ---------------------------------------------------------------------------
// Medicines (US-16)
// ---------------------------------------------------------------------------
export async function saveMedicineAction(id: string, medicineId: string | null, fd: FormData) {
  const me = await requireRole("admin", "doctor");
  const back = (_: string, params: Record<string, string>): never =>
    redirect(`${me.role === "doctor" ? "/doctor" : "/admin"}/clients/${id}?${new URLSearchParams(params)}`);
  const name = String(fd.get("name") ?? "").trim();
  if (!medicineId && !name) back(id, { error: "Medicine name is required." });
  const reason = String(fd.get("reason") ?? "").trim();
  if (medicineId && !reason) back(id, { error: "Give a reason for the change (kept in the medicine history)." });
  const perDay = Number(fd.get("doses_per_day") || 1);
  const stock = String(fd.get("current_stock") ?? "").trim();
  if (stock && !(Number.isInteger(Number(stock)) && Number(stock) >= 0)) back(id, { error: "Tablets in stock must be a whole number, 0 or more." });
  if (!(perDay > 0 && perDay <= 12)) back(id, { error: "Doses per day must be between 0.5 and 12." });
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_medicine", {
    p_medicine: {
      ...(medicineId ? { id: medicineId } : { client_id: id }),
      ...(name ? { name } : {}),
      dose: String(fd.get("dose") ?? "").trim(),
      timing: String(fd.get("timing") ?? "").trim(),
      doses_per_day: Number.isFinite(perDay) && perDay > 0 ? perDay : 1,
      ...(stock ? { current_stock: Number(stock) } : {}),
    },
    p_reason: reason || "Added",
  });
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  revalidatePath(`/doctor/clients/${id}`);
  back(id, { ok: medicineId ? "Medicine updated." : "Medicine added." });
}

export async function stopMedicineAction(id: string, medicineId: string, fd: FormData) {
  const me = await requireRole("admin", "doctor");
  const back = (_: string, params: Record<string, string>): never =>
    redirect(`${me.role === "doctor" ? "/doctor" : "/admin"}/clients/${id}?${new URLSearchParams(params)}`);
  const reason = String(fd.get("reason") ?? "").trim();
  if (!reason) back(id, { error: "Give a reason for stopping the medicine." });
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_medicine", { p_medicine: { id: medicineId, is_active: false }, p_reason: reason });
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  revalidatePath(`/doctor/clients/${id}`);
  back(id, { ok: "Medicine stopped." });
}

// ---------------------------------------------------------------------------
// Map pin: paste the numbers or a Google Maps link (short share links are opened to find the place).
// ---------------------------------------------------------------------------
async function resolvePin(input: string): Promise<{ lat: number; lng: number } | null> {
  const direct = parseLatLng(input);
  if (direct) return direct;
  let url = input.trim().match(/https?:\/\/\S+/)?.[0];
  if (!url || !/^https:\/\/(maps\.app\.goo\.gl|goo\.gl|g\.co|www\.google\.[a-z.]+|maps\.google\.[a-z.]+)\//i.test(url)) return null;
  for (let hop = 0; hop < 4 && url; hop++) {
    try {
      const res: Response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(5000) });
      const next: string | null = res.headers.get("location");
      const found = parseLatLng(next ?? "") ?? (next ? null : parseLatLng(await res.text()));
      if (found) return found;
      url = next ? new URL(next, url).toString() : undefined;
    } catch {
      return null;
    }
  }
  return null;
}

export async function setPinAction(id: string, fd: FormData) {
  await requireRole("admin");
  const input = String(fd.get("pin") ?? "").trim();
  if (!input) back(id, { error: "Paste the location from Google Maps first." });
  const pin = await resolvePin(input);
  const problem = pinProblem(pin);
  if (problem) back(id, { error: problem });
  const supabase = await createClient();
  const { error } = await supabase.from("clients").update({ latitude: pin!.lat, longitude: pin!.lng }).eq("id", id);
  if (error) back(id, { error: error.message });
  revalidatePath(`/admin/clients/${id}`);
  back(id, { ok: `Map pin saved (${pin!.lat.toFixed(5)}, ${pin!.lng.toFixed(5)}). Open it in Maps to check it is the right house.` });
}

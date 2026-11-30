"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

function safeBack(path: string, params: Record<string, string>): never {
  const base = path.startsWith("/") && !path.startsWith("//") ? path : "/";
  redirect(`${base}?${new URLSearchParams(params)}`);
}

// US-20: anyone who was notified can acknowledge.
export async function acknowledgeAlertAction(alertId: string, back: string) {
  await requireRole();
  const supabase = await createClient();
  const { error } = await supabase.rpc("acknowledge_alert", { p_alert: alertId });
  if (error) safeBack(back, { error: error.message });
  revalidatePath(back);
  safeBack(back, { ok: "Acknowledged. The care team can see you have seen it." });
}

// US-22, US-28: admin or doctor closes the alert with an outcome (and optional advice).
export async function handleAlertAction(alertId: string, back: string, fd: FormData) {
  await requireRole("admin", "doctor");
  const outcome = String(fd.get("outcome") ?? "").trim();
  const advice = String(fd.get("advice") ?? "").trim();
  const rx = String(fd.get("prescription_change") ?? "").trim();
  if (!outcome) safeBack(back, { error: "Write the outcome before closing the alert." });
  const supabase = await createClient();
  const { error } = await supabase.rpc("handle_alert", {
    p_alert: alertId, p_outcome: outcome, p_advice: advice || null, p_prescription_change: rx || null,
  });
  if (error) safeBack(back, { error: error.message });
  revalidatePath(back);
  safeBack(back, { ok: "Alert closed. Family and nurse have been told." });
}

// US-26
export async function sendMessageAction(clientId: string, back: string, fd: FormData) {
  const me = await requireRole("admin", "family", "doctor", "nurse");
  const body = String(fd.get("body") ?? "").trim();
  if (!body) safeBack(back, { error: "Type a message first." });
  const supabase = await createClient();
  const { error } = await supabase.from("messages").insert({ client_id: clientId, sender_id: me.id, body: body.slice(0, 4000) });
  if (error) safeBack(back, { error: error.message });
  if (me.role === "admin") await supabase.rpc("mark_messages_read", { p_client: clientId });
  revalidatePath(back);
  safeBack(back, { client: clientId, ok: "Sent." });
}

// US-12: doctor sets a client's normal ranges.
export async function setRangesAction(clientId: string, back: string, fd: FormData) {
  await requireRole("admin", "doctor");
  const keys = ["bp_systolic", "bp_diastolic", "pulse", "spo2", "blood_sugar", "temperature_c"];
  const ranges: Record<string, Record<string, number>> = {};
  for (const k of keys) {
    for (const b of ["min", "max", "urgentMin", "urgentMax"]) {
      const raw = String(fd.get(`${k}.${b}`) ?? "").trim();
      if (raw === "") continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) safeBack(back, { error: `${k} ${b} is not a number.` });
      (ranges[k] ??= {})[b] = n;
    }
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_vital_ranges", { p_client: clientId, p_ranges: Object.keys(ranges).length ? ranges : null });
  if (error) safeBack(back, { error: error.message });
  revalidatePath(back);
  safeBack(back, { ok: "Normal ranges saved. New readings use them." });
}

export async function markNotificationsReadAction(back: string) {
  const me = await requireRole();
  const supabase = await createClient();
  await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("recipient_id", me.id).is("read_at", null);
  revalidatePath(back);
  redirect(back);
}

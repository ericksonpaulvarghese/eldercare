"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function buildReportsAction(fd: FormData) {
  await requireRole("admin");
  const month = String(fd.get("month") ?? "");
  if (!/^\d{4}-\d{2}$/.test(month)) redirect("/admin/reports?error=Pick a month");
  const thisMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
  if (month > thisMonth) redirect(`/admin/reports?error=${encodeURIComponent("That month hasn't started yet. Pick this month or an earlier one.")}`);
  const supabase = await createClient();
  const { data: clients } = await supabase.from("clients").select("id").in("status", ["active", "paused"]);
  for (const c of clients ?? []) {
    const { error } = await supabase.rpc("build_monthly_report", { p_client: c.id, p_month: `${month}-01` });
    if (error) redirect(`/admin/reports?month=${month}&error=${encodeURIComponent(error.message)}`);
  }
  revalidatePath("/admin/reports");
  redirect(`/admin/reports?month=${month}&ok=${encodeURIComponent(`${clients?.length ?? 0} report(s) built. Drafts are refreshed; sent ones stay as they are.`)}`);
}

export async function sendReportAction(id: string, fd: FormData) {
  await requireRole("admin");
  const note = String(fd.get("nurse_summary") ?? "").trim();
  if (note.length < 10) redirect(`/admin/reports/${id}?error=${encodeURIComponent("Write a short summary for the family before sending (a sentence or two).")}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("send_monthly_report", { p_report: id, p_nurse_summary: note });
  if (error) redirect(`/admin/reports/${id}?error=${encodeURIComponent(error.message)}`);
  revalidatePath(`/admin/reports/${id}`);
  redirect(`/admin/reports/${id}?ok=Sent to the family.`);
}

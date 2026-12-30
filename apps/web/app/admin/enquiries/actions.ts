"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { ENQUIRY_STATUSES } from "@/lib/enquiry";
import { createClient } from "@/lib/supabase/server";

export async function setEnquiryStatusAction(id: string, fd: FormData) {
  const me = await requireRole("admin");
  const status = String(fd.get("status") ?? "");
  if (!(ENQUIRY_STATUSES as readonly string[]).includes(status)) redirect("/admin/enquiries?error=Choose a status");
  const supabase = await createClient();
  const { error } = await supabase.from("enquiries").update({ status, handled_by: me.id }).eq("id", id);
  if (error) redirect(`/admin/enquiries?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/admin/enquiries");
  redirect("/admin/enquiries?ok=Saved");
}

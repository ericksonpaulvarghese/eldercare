"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const planSchema = z.object({
  name: z.string().trim().min(2).max(80),
  visits_per_week: z.coerce.number().int().min(1).max(14),
  monthly_price_inr: z.coerce.number().min(0),
  extra_visit_price_inr: z.coerce.number().min(0),
  gst_percent: z.coerce.number().min(0).max(28),
});

export async function savePlanAction(id: string | null, fd: FormData) {
  await requireRole("admin");
  const parsed = planSchema.safeParse(Object.fromEntries(fd.entries()));
  if (!parsed.success) redirect(`/admin/plans?error=${encodeURIComponent(parsed.error.issues[0].message)}`);
  const row = { ...parsed.data, is_active: fd.get("is_active") !== null || id === null };
  const supabase = await createClient();
  const { error } = id ? await supabase.from("plans").update(row).eq("id", id) : await supabase.from("plans").insert(row);
  if (error) redirect(`/admin/plans?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/admin/plans");
  redirect("/admin/plans?ok=Saved");
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

const money = (label: string) =>
  z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number({ message: `${label} is required` }).min(0, `${label} can't be negative`));

const planSchema = z.object({
  name: z.string().trim().min(2, "Plan name is required (at least 2 letters)").max(80, "Plan name is too long"),
  visits_per_week: z.coerce.number({ message: "Visits per week must be a number" }).int("Visits per week must be a whole number").min(1, "Visits per week must be at least 1").max(14, "Visits per week can be at most 14"),
  monthly_price_inr: money("Monthly price"),
  extra_visit_price_inr: money("Extra visit price"),
  gst_percent: z.preprocess((v) => (v === "" || v === null || v === undefined ? 18 : v), z.coerce.number().min(0, "GST can't be negative").max(28, "GST can be at most 28%")),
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

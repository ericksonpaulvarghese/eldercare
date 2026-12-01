"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

function back(path: string, params: Record<string, string>): never {
  const base = path.startsWith("/") && !path.startsWith("//") ? path : "/";
  redirect(`${base}?${new URLSearchParams(params)}`);
}

// Admin removes a result entered by mistake, with its files.
export async function deleteLabResultAction(resultId: string, backTo: string) {
  await requireRole("admin");
  const supabase = await createClient();
  const { data: files } = await supabase.from("lab_result_files").select("storage_path").eq("lab_result_id", resultId);
  const { error } = await supabase.from("lab_results").delete().eq("id", resultId);
  if (error) back(backTo, { error: error.message });
  if (files?.length) await supabase.storage.from("lab-reports").remove(files.map((f) => f.storage_path));
  revalidatePath(backTo);
  back(backTo, { ok: "Lab result removed." });
}

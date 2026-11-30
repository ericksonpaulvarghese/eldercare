import SubmitButton from "@/components/submit-button";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { COMMON_TIMEZONES } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

async function saveSettings(fd: FormData) {
  "use server";
  const me = await requireRole("family");
  const tz = String(fd.get("timezone") ?? "");
  const name = String(fd.get("full_name") ?? "").trim().slice(0, 120);
  if (!(COMMON_TIMEZONES as readonly string[]).includes(tz)) redirect("/family/settings?error=Pick a time zone from the list");
  const supabase = await createClient();
  await supabase.from("profiles").update({ timezone: tz, ...(name ? { full_name: name } : {}) }).eq("id", me.id);
  revalidatePath("/family");
  redirect("/family/settings?ok=1");
}

// US-05: each family member sets their own time zone for times and notifications.
export default async function FamilySettings({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const me = await requireRole("family");
  const sp = await searchParams;
  return (
    <>
      <PageHeader title="Settings" />
      {sp.ok && <Notice kind="ok">Saved.</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      <form action={saveSettings} className="card max-w-md space-y-4">
        <label className="block"><span className="label">Your name</span><input name="full_name" className="input" defaultValue={me.full_name} /></label>
        <label className="block"><span className="label">Your time zone</span>
          <select name="timezone" className="input" defaultValue={me.timezone}>
            {COMMON_TIMEZONES.map((tz) => <option key={tz} value={tz}>{tz.replace("_", " ")}</option>)}
          </select>
        </label>
        <SubmitButton className="btn">Save</SubmitButton>
      </form>
    </>
  );
}

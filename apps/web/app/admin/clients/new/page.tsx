import { Notice, PageHeader } from "@/components/app-shell";
import ClientForm from "@/components/client-form";
import { createClient } from "@/lib/supabase/server";
import type { Plan } from "@eldercare/shared";
import { createClientAction } from "../actions";

export default async function NewClientPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const { data: plans } = await supabase.from("plans").select("*").eq("is_active", true).order("visits_per_week");
  return (
    <>
      <PageHeader title="New client" subtitle="The profile stays in draft until the consent form is uploaded." />
      {error && <Notice kind="error">{error}</Notice>}
      <ClientForm plans={(plans ?? []) as Plan[]} action={createClientAction} submitLabel="Create client" />
    </>
  );
}

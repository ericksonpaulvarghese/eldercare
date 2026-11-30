import Link from "next/link";
import { Notice, PageHeader } from "@/components/app-shell";
import MessageThread from "@/components/message-thread";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyMessages({ searchParams }: { searchParams: Promise<{ client?: string; error?: string }> }) {
  const me = await requireRole("family");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: links } = await supabase.from("family_links").select("client:clients(id, full_name)").eq("family_member_id", me.id);
  const parents = (links ?? []).map((l) => l.client as unknown as { id: string; full_name: string });
  const selected = parents.find((p) => p.id === sp.client) ?? parents[0];
  return (
    <>
      <PageHeader title="Messages" subtitle="Write any time. The care team replies during Kochi working hours." />
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {parents.length > 1 && (
        <div className="mb-4 flex gap-2">
          {parents.map((p) => <Link key={p.id} href={`/family/messages?client=${p.id}`} className={p.id === selected?.id ? "btn" : "btn-secondary"}>{p.full_name}</Link>)}
        </div>
      )}
      {selected ? <MessageThread clientId={selected.id} back="/family/messages" me={me} /> : <p className="text-sm text-slate-500">No parent linked yet.</p>}
    </>
  );
}

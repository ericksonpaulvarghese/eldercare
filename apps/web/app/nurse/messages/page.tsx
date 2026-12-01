import Link from "next/link";
import { formatInZone } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import MessageThread from "@/components/message-thread";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

type Thread = { client_id: string; full_name: string; last_at: string | null; last_body: string | null; unread: number };

// Family questions for the nurse's own clients; the admin sees the same threads.
export default async function NurseMessages({ searchParams }: { searchParams: Promise<{ client?: string; error?: string; ok?: string }> }) {
  const me = await requireRole("nurse");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.rpc("nurse_message_threads");
  const threads = (data ?? []) as Thread[];
  const selected = threads.find((t) => t.client_id === sp.client)?.client_id ?? threads.find((t) => t.last_at)?.client_id ?? threads[0]?.client_id;
  if (selected) await supabase.rpc("mark_messages_read", { p_client: selected });
  return (
    <>
      <PageHeader title="Questions from families" subtitle="Reply here. The admin sees the same conversation." />
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {sp.ok && <Notice kind="ok">Reply sent. The family has been told.</Notice>}
      <div className="grid gap-4 md:grid-cols-3">
        <ul className="card divide-y divide-slate-100 p-0">
          {threads.map((t) => (
            <li key={t.client_id}>
              <Link href={`/nurse/messages?client=${t.client_id}`} className={`block px-4 py-3 text-sm hover:bg-slate-50 ${t.client_id === selected ? "bg-brand-50" : ""}`}>
                <div className="flex items-center justify-between">
                  <span className="font-medium">{t.full_name}</span>
                  {t.unread > 0 && t.client_id !== selected && <span className="badge bg-brand-600 text-white">{t.unread}</span>}
                </div>
                {t.last_body && <div className="truncate text-slate-500">{t.last_body}</div>}
                {t.last_at && <div className="text-xs text-slate-400">{formatInZone(t.last_at, me.timezone)}</div>}
              </Link>
            </li>
          ))}
          {!threads.length && <li className="px-4 py-6 text-sm text-slate-500">No clients assigned to you yet.</li>}
        </ul>
        <div className="md:col-span-2">
          {selected ? <MessageThread clientId={selected} back="/nurse/messages" me={me} /> : null}
        </div>
      </div>
    </>
  );
}

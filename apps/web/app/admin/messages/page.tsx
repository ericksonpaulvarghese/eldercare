import Link from "next/link";
import { formatInZone } from "@eldercare/shared";
import { Notice, PageHeader } from "@/components/app-shell";
import MessageThread from "@/components/message-thread";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

// US-26: family messages inbox.
export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ client?: string; error?: string; ok?: string }> }) {
  const me = await requireRole("admin");
  const sp = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase
    .from("messages")
    .select("client_id, created_at, body, read_by_admin_at, client:clients(full_name), sender:profiles(role)")
    .order("created_at", { ascending: false })
    .limit(500);
  const threads = new Map<string, { name: string; last: string; preview: string; unread: number }>();
  for (const m of data ?? []) {
    const sender = m.sender as unknown as { role: string } | null;
    const t = threads.get(m.client_id) ?? {
      name: (m.client as unknown as { full_name: string })?.full_name ?? "", last: m.created_at, preview: m.body, unread: 0,
    };
    if (!m.read_by_admin_at && sender?.role === "family") t.unread++;
    threads.set(m.client_id, t);
  }
  const selected = sp.client && threads.has(sp.client) ? sp.client : sp.client || [...threads.keys()][0];
  if (selected) await supabase.rpc("mark_messages_read", { p_client: selected });

  return (
    <>
      <PageHeader title="Messages" subtitle="Questions from families. The client's nurse sees and can answer them too." />
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {sp.ok && <Notice kind="ok">Reply sent. The family has been told.</Notice>}
      <div className="grid gap-4 md:grid-cols-3">
        <ul className="card divide-y divide-slate-100 p-0">
          {[...threads.entries()].map(([id, t]) => (
            <li key={id}>
              <Link href={`/admin/messages?client=${id}`} className={`block px-4 py-3 text-sm hover:bg-slate-50 ${id === selected ? "bg-brand-50" : ""}`}>
                <div className="flex items-center justify-between">
                  <span className="font-medium">{t.name}</span>
                  {t.unread > 0 && id !== selected && <span className="badge bg-brand-600 text-white">{t.unread}</span>}
                </div>
                <div className="truncate text-slate-500">{t.preview}</div>
                <div className="text-xs text-slate-400">{formatInZone(t.last, me.timezone)}</div>
              </Link>
            </li>
          ))}
          {!threads.size && <li className="px-4 py-6 text-sm text-slate-500">No messages yet.</li>}
        </ul>
        <div className="md:col-span-2">
          {selected ? <MessageThread clientId={selected} back="/admin/messages" me={me} /> : null}
        </div>
      </div>
    </>
  );
}

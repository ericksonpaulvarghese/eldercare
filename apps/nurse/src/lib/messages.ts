import { supabase } from "./supabase";

export interface Thread {
  client_id: string;
  full_name: string;
  last_at: string | null;
  last_body: string | null;
  unread: number;
}

export interface ThreadMessage {
  id: string;
  body: string;
  created_at: string;
  sender_id: string;
  sender: { full_name: string; role: string } | null;
  visit: { scheduled_at: string; check_in_at: string | null } | null;
  lab: { title: string; tested_on: string } | null;
}

export async function loadThreads(): Promise<Thread[]> {
  const { data, error } = await supabase.rpc("nurse_message_threads");
  if (error) throw error;
  return (data ?? []) as Thread[];
}

export async function unreadCount(): Promise<number> {
  return (await loadThreads()).reduce((n, t) => n + t.unread, 0);
}

/** Loads the thread and marks the family's questions as read for this nurse. */
export async function loadThread(clientId: string): Promise<{ messages: ThreadMessage[]; clientName: string | null }> {
  const [{ data, error }, { data: c }] = await Promise.all([
    supabase.from("messages")
      .select("id, body, created_at, sender_id, sender:profiles(full_name, role), visit:visits(scheduled_at, check_in_at), lab:lab_results(title, tested_on)")
      .eq("client_id", clientId).order("created_at").limit(300),
    supabase.from("clients").select("full_name").eq("id", clientId).maybeSingle(),
  ]);
  if (error) throw error;
  await supabase.rpc("mark_messages_read", { p_client: clientId });
  return { messages: (data ?? []) as unknown as ThreadMessage[], clientName: c?.full_name ?? null };
}

export async function sendReply(clientId: string, senderId: string, body: string): Promise<void> {
  const { error } = await supabase.from("messages").insert({ client_id: clientId, sender_id: senderId, body: body.slice(0, 4000) });
  if (error) throw error;
  await supabase.rpc("mark_messages_read", { p_client: clientId });
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

/** "Lab result: Blood test (28 Nov)" or "Visit on 28 Nov". */
export function topicText(m: Pick<ThreadMessage, "visit" | "lab">): string | null {
  if (m.lab) return `Lab result: ${m.lab.title} (${day(`${m.lab.tested_on}T12:00:00+05:30`)})`;
  if (m.visit) return `Visit on ${day(m.visit.check_in_at ?? m.visit.scheduled_at)}`;
  return null;
}

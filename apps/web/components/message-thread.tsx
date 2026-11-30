import SubmitButton from "@/components/submit-button";
import { formatInZone, type Profile } from "@eldercare/shared";
import { sendMessageAction } from "@/app/actions/alerts";
import { createClient } from "@/lib/supabase/server";

/** One client's conversation between the family and the care team (US-26). */
export default async function MessageThread({ clientId, back, me }: { clientId: string; back: string; me: Profile }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("messages")
    .select("id, body, created_at, sender_id, sender:profiles(full_name, role)")
    .eq("client_id", clientId)
    .order("created_at")
    .limit(300);
  return (
    <section className="card flex flex-col gap-3">
      <ul className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto">
        {(data ?? []).map((m) => {
          const sender = m.sender as unknown as { full_name: string; role: string } | null;
          const mine = m.sender_id === me.id;
          return (
            <li key={m.id} className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${mine ? "self-end bg-brand-600 text-white" : "self-start bg-slate-100"}`}>
              <div className={`mb-0.5 text-xs ${mine ? "text-brand-100" : "text-slate-500"}`}>
                {mine ? "You" : `${sender?.full_name || "Someone"} (${sender?.role === "family" ? "family" : "care team"})`} · {formatInZone(m.created_at, me.timezone)}
              </div>
              <div className="whitespace-pre-wrap">{m.body}</div>
            </li>
          );
        })}
        {!data?.length && <li className="text-sm text-slate-500">No messages yet.</li>}
      </ul>
      <form action={sendMessageAction.bind(null, clientId, back)} className="flex gap-2">
        <textarea name="body" rows={2} className="input" placeholder="Write a message" required />
        <SubmitButton className="btn self-end">Send</SubmitButton>
      </form>
    </section>
  );
}

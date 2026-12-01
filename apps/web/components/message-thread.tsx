import Link from "next/link";
import SubmitButton from "@/components/submit-button";
import { testedOnText } from "@/components/lab-results";
import { formatInZone, type Profile } from "@eldercare/shared";
import { sendMessageAction } from "@/app/actions/alerts";
import { createClient } from "@/lib/supabase/server";

export interface MessageAbout {
  visitId?: string;
  labResultId?: string;
}

type Topic = {
  visit: { id: string; scheduled_at: string; check_in_at: string | null } | null;
  lab: { id: string; title: string; tested_on: string } | null;
};

const ROLE_LABEL: Record<string, string> = { family: "family", nurse: "nurse", admin: "care team", doctor: "doctor" };

/** Where a topic chip leads, for the person reading the thread. */
function topicHref(me: Profile, clientId: string, t: Topic): string | null {
  if (me.role === "family") return t.lab ? `/family/${clientId}/labs#lab-${t.lab.id}` : `/family/${clientId}`;
  if (me.role === "admin") return `/admin/clients/${clientId}${t.lab ? "#labs" : ""}`;
  if (me.role === "doctor") return `/doctor/clients/${clientId}${t.lab ? "#labs" : ""}`;
  return null;
}

function topicText(t: Topic, timeZone: string): string | null {
  if (t.lab) return `Lab result: ${t.lab.title} (${testedOnText(t.lab.tested_on)})`;
  if (t.visit) return `Visit on ${formatInZone(t.visit.check_in_at ?? t.visit.scheduled_at, timeZone, { dateStyle: "medium", timeStyle: undefined })}`;
  return null;
}

/**
 * One client's conversation between the family and the care team (US-26). A message can be a
 * question about a visit or a lab result; the nurse and the admin answer in the same thread.
 */
export default async function MessageThread({ clientId, back, me, about }: {
  clientId: string; back: string; me: Profile; about?: MessageAbout;
}) {
  const supabase = await createClient();
  const [{ data }, aboutTopic] = await Promise.all([
    supabase
      .from("messages")
      .select("id, body, created_at, sender_id, sender:profiles(full_name, role), visit:visits(id, scheduled_at, check_in_at), lab:lab_results(id, title, tested_on)")
      .eq("client_id", clientId)
      .order("created_at")
      .limit(300),
    (async (): Promise<Topic | null> => {
      if (about?.labResultId) {
        const { data: lab } = await supabase.from("lab_results").select("id, title, tested_on").eq("id", about.labResultId).eq("client_id", clientId).maybeSingle();
        return lab ? { lab, visit: null } : null;
      }
      if (about?.visitId) {
        const { data: visit } = await supabase.from("visits").select("id, scheduled_at, check_in_at").eq("id", about.visitId).eq("client_id", clientId).maybeSingle();
        return visit ? { visit, lab: null } : null;
      }
      return null;
    })(),
  ]);
  const aboutText = aboutTopic ? topicText(aboutTopic, me.timezone) : null;
  return (
    <section className="card flex flex-col gap-3">
      <ul className="flex max-h-[28rem] flex-col gap-2 overflow-y-auto">
        {(data ?? []).map((m) => {
          const sender = m.sender as unknown as { full_name: string; role: string } | null;
          const topic = { visit: m.visit, lab: m.lab } as unknown as Topic;
          const tText = topicText(topic, me.timezone);
          const tHref = tText ? topicHref(me, clientId, topic) : null;
          const mine = m.sender_id === me.id;
          return (
            <li key={m.id} className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${mine ? "self-end bg-brand-600 text-white" : "self-start bg-slate-100"}`}>
              <div className={`mb-0.5 text-xs ${mine ? "text-brand-100" : "text-slate-500"}`}>
                {mine ? "You" : `${sender?.full_name || "Someone"} (${ROLE_LABEL[sender?.role ?? ""] ?? "care team"})`} · {formatInZone(m.created_at, me.timezone)}
              </div>
              {tText && (
                <div className={`mb-1 text-xs font-medium ${mine ? "text-white" : "text-brand-700"}`}>
                  About: {tHref ? <Link href={tHref} className="underline">{tText}</Link> : tText}
                </div>
              )}
              <div className="whitespace-pre-wrap">{m.body}</div>
            </li>
          );
        })}
        {!data?.length && <li className="text-sm text-slate-500">No messages yet.</li>}
      </ul>
      <form action={sendMessageAction.bind(null, clientId, back)} className="flex flex-col gap-2">
        {aboutTopic && aboutText && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-brand-50 px-3 py-2 text-sm">
            <span>Your question is about: <b>{aboutText}</b></span>
            <Link href={`${back}?client=${clientId}`} className="text-xs text-slate-500 hover:underline">Not about this</Link>
            {aboutTopic.visit && <input type="hidden" name="visit_id" value={aboutTopic.visit.id} />}
            {aboutTopic.lab && <input type="hidden" name="lab_result_id" value={aboutTopic.lab.id} />}
          </div>
        )}
        <div className="flex gap-2">
          <textarea name="body" rows={2} className="input" required
            placeholder={aboutText ? "Type your question" : "Write a message"} autoFocus={Boolean(aboutText)} />
          <SubmitButton className="btn self-end">Send</SubmitButton>
        </div>
      </form>
    </section>
  );
}

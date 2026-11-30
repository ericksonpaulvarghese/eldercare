// Delivers queued notifications (SMS, WhatsApp, phone call, push). Run every minute by pg_cron
// or a Supabase scheduled trigger. Each provider is optional: without its keys, rows are marked
// "skipped" so nothing piles up, and the in-app copy is always there.
//
// Secrets (set with `supabase secrets set`, never in git):
//   MSG91_AUTH_KEY, MSG91_FLOW_ID               SMS in India (DLT-approved flow with ##title## ##body##)
//   WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TEMPLATE   Meta WhatsApp Cloud API
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM            phone calls for escalation
//   APP_URL                                     web app address for links
import { createClient } from "npm:@supabase/supabase-js@2";

type Row = {
  id: string;
  channel: "push" | "sms" | "whatsapp" | "call";
  title: string;
  body: string;
  link: string | null;
  phone: string | null;
  attempts: number;
};

const env = (k: string) => Deno.env.get(k) ?? "";
const e164 = (p: string | null) => (p ? `+${p.replace(/\D/g, "")}` : null);

async function sendSms(to: string, title: string, body: string): Promise<void> {
  const res = await fetch("https://control.msg91.com/api/v5/flow", {
    method: "POST",
    headers: { authkey: env("MSG91_AUTH_KEY"), "content-type": "application/json" },
    body: JSON.stringify({ template_id: env("MSG91_FLOW_ID"), recipients: [{ mobiles: to.replace("+", ""), title, body: body.slice(0, 120) }] }),
  });
  if (!res.ok) throw new Error(`MSG91 ${res.status}: ${await res.text()}`);
}

async function sendWhatsApp(to: string, title: string, body: string): Promise<void> {
  // Business-initiated WhatsApp messages must use an approved template with two text parameters.
  const res = await fetch(`https://graph.facebook.com/v21.0/${env("WHATSAPP_PHONE_NUMBER_ID")}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${env("WHATSAPP_TOKEN")}`, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: to.replace("+", ""),
      type: "template",
      template: {
        name: env("WHATSAPP_TEMPLATE") || "care_update",
        language: { code: "en" },
        components: [{ type: "body", parameters: [{ type: "text", text: title }, { type: "text", text: body.slice(0, 900) || "-" }] }],
      },
    }),
  });
  if (!res.ok) throw new Error(`WhatsApp ${res.status}: ${await res.text()}`);
}

async function placeCall(to: string, title: string): Promise<void> {
  const sid = env("TWILIO_ACCOUNT_SID");
  const twiml = `<Response><Say>Urgent alert. ${title.replace(/[<>&]/g, " ")}. Please open the care dashboard now.</Say></Response>`;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Calls.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${btoa(`${sid}:${env("TWILIO_AUTH_TOKEN")}`)}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: to, From: env("TWILIO_FROM"), Twiml: twiml }),
  });
  if (!res.ok) throw new Error(`Twilio ${res.status}: ${await res.text()}`);
}

function configured(channel: Row["channel"]): boolean {
  switch (channel) {
    case "sms": return Boolean(env("MSG91_AUTH_KEY") && env("MSG91_FLOW_ID"));
    case "whatsapp": return Boolean(env("WHATSAPP_TOKEN") && env("WHATSAPP_PHONE_NUMBER_ID"));
    case "call": return Boolean(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && env("TWILIO_FROM"));
    case "push": return false; // phone push arrives with the family mobile app (later phase)
  }
}

Deno.serve(async () => {
  const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data, error } = await supabase.from("pending_notifications").select("*").order("created_at").limit(100);
  if (error) return new Response(error.message, { status: 500 });

  const appUrl = env("APP_URL");
  const results = { sent: 0, failed: 0, skipped: 0 };
  for (const n of (data ?? []) as Row[]) {
    const to = e164(n.phone);
    if (!configured(n.channel) || !to) {
      await supabase.from("notifications").update({ status: "skipped", error: to ? "provider not configured" : "no phone" }).eq("id", n.id);
      results.skipped++;
      continue;
    }
    const body = n.link && appUrl ? `${n.body} ${appUrl}${n.link}` : n.body;
    try {
      if (n.channel === "sms") await sendSms(to, n.title, body);
      if (n.channel === "whatsapp") await sendWhatsApp(to, n.title, body);
      if (n.channel === "call") await placeCall(to, n.title);
      await supabase.from("notifications").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", n.id);
      results.sent++;
    } catch (e) {
      const attempts = n.attempts + 1;
      await supabase.from("notifications")
        .update({ attempts, error: String(e).slice(0, 500), status: attempts >= 5 ? "failed" : "pending" })
        .eq("id", n.id);
      results.failed++;
    }
  }
  return Response.json(results);
});

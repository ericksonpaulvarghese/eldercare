import { APP_NAME } from "@/lib/brand";

export function inviteUrl(token: string): string {
  const base = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";
  return `${base.replace(/\/$/, "")}/invite/${token}`;
}

/** One-tap WhatsApp share (US-03). Opens WhatsApp with the message ready to send. */
export function whatsappInviteLink(token: string, name: string, phone?: string | null): string {
  const text = `Hello ${name}, you have been invited to ${APP_NAME}. Tap to join: ${inviteUrl(token)}`;
  const to = phone ? phone.replace(/\D/g, "") : "";
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

export function smsInviteLink(token: string, name: string, phone: string): string {
  const text = `Hello ${name}, join ${APP_NAME}: ${inviteUrl(token)}`;
  return `sms:${phone}?body=${encodeURIComponent(text)}`;
}

export function emailInviteLink(token: string, name: string, email: string): string {
  const subject = `You're invited to ${APP_NAME}`;
  const body = `Hello ${name},\n\nYou have been invited to ${APP_NAME}. Open this link to join:\n${inviteUrl(token)}\n\nThe link expires in 7 days.`;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

import { emailInviteLink, inviteUrl, smsInviteLink, whatsappInviteLink } from "@/lib/invite";

export default function InviteShare({ token, name, phone, email }: { token: string; name: string; phone?: string | null; email?: string | null }) {
  return (
    <div className="mb-4 rounded-lg border border-brand-100 bg-brand-50 p-3 text-sm">
      <p className="mb-2 font-medium text-brand-700">Send this invite to {name}</p>
      <input readOnly className="input mb-2 font-mono text-xs" value={inviteUrl(token)} />
      <div className="flex flex-wrap gap-2">
        <a className="btn" href={whatsappInviteLink(token, name, phone)} target="_blank" rel="noreferrer">WhatsApp</a>
        {phone && <a className="btn-secondary" href={smsInviteLink(token, name, phone)}>SMS</a>}
        {email && <a className="btn-secondary" href={emailInviteLink(token, name, email)}>Email</a>}
      </div>
    </div>
  );
}

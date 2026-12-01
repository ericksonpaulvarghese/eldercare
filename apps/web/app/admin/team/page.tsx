import SubmitButton from "@/components/submit-button";
import { Notice, PageHeader, StatusBadge } from "@/components/app-shell";
import InviteShare from "@/components/invite-share";
import { smsSignInEnabled } from "@/lib/signin";
import { createClient } from "@/lib/supabase/server";
import { inviteStaffAction, resendInviteAction, revokeInviteAction, updateMemberAction } from "./actions";

type Search = { ok?: string; error?: string; invite?: string };

export default async function TeamPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sms = smsSignInEnabled();
  const sp = await searchParams;
  const supabase = await createClient();
  const [{ data: staff }, { data: load }, { data: invites }] = await Promise.all([
    supabase.from("profiles").select("*").in("role", ["admin", "nurse", "doctor"]).order("role").order("full_name"),
    supabase.from("nurse_load").select("*"),
    supabase.from("invitations").select("*").in("status", ["pending", "expired"]).order("created_at", { ascending: false }),
  ]);
  const loadById = new Map((load ?? []).map((l) => [l.nurse_id, l]));
  const shared = sp.invite ? (invites ?? []).find((i) => i.token === sp.invite) : null;

  return (
    <>
      <PageHeader title="Team" subtitle="Nurses, doctors and admins" />
      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {shared && <InviteShare token={shared.token} name={shared.full_name} phone={shared.phone} email={shared.email} />}

      <section className="card mb-6">
        <h2 className="mb-3 font-medium">Invite someone</h2>
        <form action={inviteStaffAction} className="grid gap-3 sm:grid-cols-5">
          <select name="role" className="input" defaultValue="nurse">
            <option value="nurse">Nurse</option>
            <option value="doctor">Doctor</option>
            <option value="admin">Admin</option>
          </select>
          <input name="full_name" className="input" placeholder="Full name" required />
          <input name="phone" className="input" placeholder="Mobile" inputMode="tel" />
          <input name="email" type="email" className="input" placeholder={sms ? "Email (optional)" : "Email (needed to sign in)"} required={!sms} />
          <SubmitButton className="btn">Create invite</SubmitButton>
        </form>
        <p className="mt-2 text-xs text-slate-500">
          {sms
            ? "They sign in with this phone or email and get the role automatically."
            : "They sign in with a code sent to this email and get the role automatically. SMS sign-in is not switched on yet, so the email is needed; the mobile is kept for WhatsApp."}
          {" "}After creating it, send them the invite link with the WhatsApp or Email button. Invites expire after 7 days.
        </p>
      </section>

      <section className="card mb-6 overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Contact</th>
              <th className="px-4 py-2 font-medium">Clients</th>
              <th className="px-4 py-2 font-medium">Role, cap and access</th>
            </tr>
          </thead>
          <tbody>
            {(staff ?? []).map((s) => {
              const l = loadById.get(s.id);
              const over = l && l.assigned_clients > l.max_active_clients;
              return (
                <tr key={s.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-2 font-medium">{s.full_name || "(not set)"}</td>
                  <td className="px-4 py-2 text-slate-500">{[s.phone && `+${String(s.phone).replace(/^\+/, "")}`, s.email].filter(Boolean).join(" · ")}</td>
                  <td className={`px-4 py-2 ${over ? "font-medium text-amber-700" : ""}`}>
                    {s.role === "nurse" ? `${l?.assigned_clients ?? 0} / ${s.max_active_clients}${over ? " (over cap)" : ""}` : "-"}
                  </td>
                  <td className="px-4 py-2">
                    <form action={updateMemberAction.bind(null, s.id)} className="flex flex-wrap items-center gap-2">
                      <select name="role" defaultValue={s.role} className="input w-28">
                        <option value="nurse">Nurse</option>
                        <option value="doctor">Doctor</option>
                        <option value="admin">Admin</option>
                      </select>
                      {s.role === "nurse" && (
                        <input name="max_active_clients" type="number" min={1} max={60} defaultValue={s.max_active_clients} className="input w-20" aria-label="Client cap" />
                      )}
                      <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="is_active" defaultChecked={s.is_active} /> Active</label>
                      <SubmitButton className="text-xs text-brand-700 underline">Save</SubmitButton>
                    </form>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2 className="mb-3 font-medium">Open invitations</h2>
        <ul className="divide-y divide-slate-100 text-sm">
          {(invites ?? []).map((i) => {
            const expired = i.status === "expired" || new Date(i.expires_at) < new Date();
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="font-medium">{i.full_name}</span>
                <span className="text-slate-500">{i.role} · {[i.phone, i.email].filter(Boolean).join(" · ")}</span>
                <StatusBadge status={expired ? "expired" : "pending"} />
                <span className="ml-auto flex gap-3">
                  {!expired && <a className="text-xs text-brand-700 underline" href={`/admin/team?invite=${i.token}`}>Share</a>}
                  <form action={resendInviteAction.bind(null, i.id)}><SubmitButton className="text-xs text-brand-700 underline">Resend</SubmitButton></form>
                  <form action={revokeInviteAction.bind(null, i.id)}><SubmitButton className="text-xs text-red-700 underline">Revoke</SubmitButton></form>
                </span>
              </li>
            );
          })}
          {!invites?.length && <li className="py-2 text-slate-500">No open invitations.</li>}
        </ul>
      </section>
    </>
  );
}

import Link from "next/link";
import Image from "next/image";
import { redirect } from "next/navigation";
import { APP_NAME } from "@/lib/brand";
import { getAccount, HOME_FOR_ROLE } from "@/lib/auth";
import { smsSignInEnabled } from "@/lib/signin";
import { createClient } from "@/lib/supabase/server";
import LoginForm from "@/app/login/login-form";

const ROLE_TEXT: Record<string, string> = {
  family: "a family member, to follow your parent's care",
  nurse: "a nurse on the care team",
  doctor: "an on-call doctor",
  admin: "an administrator",
};

/**
 * One-tap invite link (US-03). The sign-in code goes to the email the invite was sent to; the
 * person can't type a different one. Signing in with it accepts the invite and opens their home.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createClient();
  const [{ data }, { data: invitedEmail }, account] = await Promise.all([
    supabase.rpc("get_invitation", { p_token: token }),
    supabase.rpc("invitation_email", { p_token: token }),
    getAccount(),
  ]);
  const inv = Array.isArray(data) ? data[0] : null;
  const email = typeof invitedEmail === "string" && invitedEmail ? invitedEmail : null;
  const open = inv && inv.status === "pending" && !inv.expired;

  // Already signed in as the invited person: accept and go in.
  // Who this browser is signed in as, by email or (for staff signed in by SMS) mobile number.
  const signedInAs =
    account.kind === "ok" ? account.profile.email || account.profile.phone || account.profile.full_name || "another account"
    : account.kind === "no_profile" ? account.email || account.phone || "another account"
    : null;
  if (open && email && account.kind === "ok" && account.profile.email?.toLowerCase() === email.toLowerCase()) {
    await supabase.rpc("claim_invitations");
    const { data: me } = await supabase.from("profiles").select("role").eq("id", account.profile.id).maybeSingle();
    redirect(HOME_FOR_ROLE[(me?.role ?? account.profile.role) as keyof typeof HOME_FOR_ROLE]);
  }

  let body: React.ReactNode;
  if (!inv) body = <p>This invite link is not valid. Please ask the care team for a new one.</p>;
  else if (inv.status === "accepted") body = <p>This invite has already been used. <Link className="text-brand-700 underline" href="/login">Sign in</Link>.</p>;
  else if (!open) body = <p>This invite has expired. Please ask the care team to resend it.</p>;
  else if (signedInAs)
    body = (
      <>
        <p className="mb-3">Hello {inv.full_name}, you have been invited as {ROLE_TEXT[inv.role] ?? inv.role}.</p>
        <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          This browser is signed in as <b>{signedInAs}</b>. Sign out first, then open the invite link again.
        </p>
        <form action="/auth/signout" method="post">
          <input type="hidden" name="next" value={`/invite/${token}`} />
          <button className="btn w-full">Sign out</button>
        </form>
      </>
    );
  else if (!email)
    body = (
      <>
        <p className="mb-3">Hello {inv.full_name}, you have been invited as {ROLE_TEXT[inv.role] ?? inv.role}.</p>
        {smsSignInEnabled() ? (
          <>
            <p className="mb-5 text-sm text-slate-600">Sign in with the mobile number ending <b>{(inv.phone_hint ?? "").slice(-4)}</b>.</p>
            <Link href="/login" className="btn w-full">Continue to sign in</Link>
          </>
        ) : (
          <p className="text-sm text-slate-600">This invite has no email address. Please ask the care team to add your email and send the invite again.</p>
        )}
      </>
    );
  const withForm = Boolean(open && email && !signedInAs);
  if (withForm && inv)
    body = (
      <>
        <p className="mb-4 text-center">Hello {inv.full_name}, you have been invited as {ROLE_TEXT[inv.role] ?? inv.role}.</p>
        <LoginForm next="/" invitedEmail={email!} />
      </>
    );

  return (
    <main className="flex min-h-screen p-4">
      <div className="m-auto w-full max-w-sm">
        <h1 className="mb-4 flex justify-center">
          <Image src="/brand/logo-stacked.png" alt={APP_NAME} width={120} height={153} priority className="h-auto max-w-full" style={{ width: 120, height: "auto" }} />
        </h1>
        <div className={withForm ? "" : "card"}>{body}</div>
      </div>
    </main>
  );
}

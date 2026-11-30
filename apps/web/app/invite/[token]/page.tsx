import Link from "next/link";
import { APP_NAME } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";

const ROLE_TEXT: Record<string, string> = {
  family: "a family member, to follow your parent's care",
  nurse: "a nurse on the care team",
  doctor: "an on-call doctor",
  admin: "an administrator",
};

// One-tap invite link (US-03). Signing in with the invited phone/email accepts it automatically.
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_invitation", { p_token: token });
  const inv = Array.isArray(data) ? data[0] : null;

  let body: React.ReactNode;
  if (!inv) body = <p>This invite link is not valid. Please ask the care team for a new one.</p>;
  else if (inv.status === "accepted") body = <p>This invite has already been used. <Link className="text-brand-700 underline" href="/login">Sign in</Link>.</p>;
  else if (inv.status !== "pending" || inv.expired) body = <p>This invite has expired. Please ask the care team to resend it.</p>;
  else
    body = (
      <>
        <p className="mb-3">Hello {inv.full_name}, you have been invited as {ROLE_TEXT[inv.role] ?? inv.role}.</p>
        <p className="mb-5 text-sm text-slate-600">
          Sign in with {inv.phone_hint ? <>the mobile number ending <b>{inv.phone_hint.slice(-4)}</b></> : null}
          {inv.phone_hint && inv.email_hint ? " or " : null}
          {inv.email_hint ? <>the email <b>{inv.email_hint}</b></> : null}. You&apos;ll be connected automatically.
        </p>
        <Link href="/login" className="btn w-full">Continue to sign in</Link>
      </>
    );

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="card w-full max-w-sm">
        <h1 className="mb-4 text-xl font-semibold text-brand-700">{APP_NAME}</h1>
        {body}
      </div>
    </main>
  );
}

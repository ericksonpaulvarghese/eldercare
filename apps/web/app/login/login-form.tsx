"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toE164 } from "@eldercare/shared";
import { createClient } from "@/lib/supabase/client";
import { smsSignInEnabled } from "@/lib/signin";

type Mode = "phone" | "email";

// The mail server refused to send (for example a sender not yet set up): say so in plain words.
const sendFailure = (msg: string) => (/error sending|smtp|unexpected_failure/i.test(msg) ? "We could not send the email right now. Please try again in a few minutes. If it keeps happening, contact the care team." : msg);

// Supabase refuses a new code if one was sent moments ago. That is not a failure: the last code still works.
const isTooSoon = (msg: string) => /security purposes|only request this after/i.test(msg);
// Only people the care team invited (or who already have an account) get a code.
const NOT_INVITED = "This email is not registered. Use the email address the care team invited, or ask them to send you an invite.";
const NOT_INVITED_PHONE = "This mobile number is not registered. Use the number the care team invited, or ask them to send you an invite.";

/** False only when the database says no; if the check itself fails, let Supabase decide. */
async function known(target: { email?: string; phone?: string }): Promise<boolean> {
  const { data, error } = await createClient().rpc("can_sign_in", { p_email: target.email ?? null, p_phone: target.phone ?? null });
  return error ? true : data !== false;
}

const tooSoonMessage = (msg: string, via: "SMS" | "email") => {
  const secs = Number(msg.match(/after (\d+) second/)?.[1] ?? 0);
  return `We sent you a code a moment ago. Type the code from the newest ${via} below.${secs > 0 ? ` You can ask for a new one in ${secs} seconds.` : ""}`;
};

/**
 * Sign-in with a code. On an invite page, `invitedEmail` fixes the address: the code goes to the
 * email the invite was sent to, and the person can't type another one.
 */
export default function LoginForm({ next, invitedEmail }: { next: string; invitedEmail?: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(smsSignInEnabled() && !invitedEmail ? "phone" : "email");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState(invitedEmail ?? "");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // One check at a time: pressing Enter and clicking Sign in together would use the code twice,
  // and the second try would wrongly say the code is wrong.
  const checking = useRef(false);

  // A code works only once. If it was already used (a double submit, or the email's link opened in
  // this browser), the person is in fact signed in: carry on instead of showing an error.
  async function alreadySignedIn() {
    const { data } = await createClient().auth.getSession();
    return Boolean(data.session);
  }

  async function finish() {
    // Accept any invite sent to this person after their account already existed.
    await createClient().rpc("claim_invitations").then(() => undefined, () => undefined);
    router.replace(next);
    router.refresh();
  }

  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!sentAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [sentAt]);
  const waitSecs = sentAt ? Math.max(0, 60 - Math.floor((now - sentAt) / 1000)) : 0;

  async function sendOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const e164 = toE164(phone);
    if (!e164) return setError("Enter a valid mobile number, with country code if outside India (e.g. +971...).");
    setBusy(true);
    if (!(await known({ phone: e164 }))) {
      setBusy(false);
      return setError(NOT_INVITED_PHONE);
    }
    const { error } = await createClient().auth.signInWithOtp({ phone: e164 });
    setBusy(false);
    if (error && !isTooSoon(error.message)) return setError(error.message);
    setSentTo(e164);
    if (error) setMessage(tooSoonMessage(error.message, "SMS"));
  }

  async function verifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!sentTo || checking.current) return;
    checking.current = true;
    setError(null);
    setBusy(true);
    const { error } = await createClient().auth.verifyOtp({ phone: sentTo, token: code.trim(), type: "sms" });
    if (error && (await alreadySignedIn())) return finish();
    checking.current = false;
    setBusy(false);
    if (error) {
      return setError(/expired|invalid/i.test(error.message) ? "That OTP is wrong or has expired. Use the newest SMS, or send a new one." : error.message);
    }
    finish();
  }

  const [emailSent, setEmailSent] = useState(false);

  // Some Supabase emails sign in with tokens in the address after "#", which the server never sees.
  // Finish those here, and show any error Supabase put there.
  useEffect(() => {
    const hash = window.location.hash.startsWith("#") ? new URLSearchParams(window.location.hash.slice(1)) : null;
    if (!hash) return;
    const access_token = hash.get("access_token");
    const refresh_token = hash.get("refresh_token");
    if (access_token && refresh_token) {
      createClient().auth.setSession({ access_token, refresh_token }).then(({ error }) => {
        if (error) return setError(error.message);
        window.history.replaceState(null, "", window.location.pathname);
        finish();
      });
    } else if (hash.get("error_description")) {
      setError(`Sign-in link problem: ${hash.get("error_description")}. Please send a new email.`);
    }
  }, []);

  async function verifyEmailCode(e: React.FormEvent) {
    e.preventDefault();
    if (checking.current) return;
    checking.current = true;
    setError(null);
    setBusy(true);
    const { error } = await createClient().auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    if (error && (await alreadySignedIn())) return finish();
    checking.current = false;
    setBusy(false);
    if (error) {
      setCode("");
      return setError(
        /expired|invalid/i.test(error.message)
          ? "That code didn't work. A code works only once, and only the code in the newest email works. Tap \"Send a new code\" below and use the code from that email."
          : error.message,
      );
    }
    finish();
  }

  async function sendEmailLink(e: React.FormEvent | React.MouseEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    if (!invitedEmail && !(await known({ email: email.trim() }))) {
      setBusy(false);
      return setError(NOT_INVITED);
    }
    const { error } = await createClient().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
    });
    setBusy(false);
    if (error && !isTooSoon(error.message)) return setError(sendFailure(error.message));
    setEmailSent(true);
    setCode("");
    if (!error) setSentAt(Date.now());
    setMessage(
      error
        ? tooSoonMessage(error.message, "email")
        : `We emailed ${email.trim()}. Type the code from the email below, or open the link on this device.`,
    );
  }

  return (
    <div className="card">
      {smsSignInEnabled() && !invitedEmail && <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 text-sm">
        {(["phone", "email"] as Mode[]).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => {
              setMode(m);
              setError(null);
              setMessage(null);
            }}
            className={`rounded-md py-1.5 font-medium ${mode === m ? "bg-white shadow-sm" : "text-slate-500"}`}
          >
            {m === "phone" ? "Mobile OTP" : "Email code"}
          </button>
        ))}
      </div>}

      {mode === "phone" && !sentTo && (
        <form onSubmit={sendOtp} className="space-y-4">
          <div>
            <label className="label" htmlFor="phone">Mobile number</label>
            <input id="phone" className="input" inputMode="tel" autoComplete="tel" placeholder="98470 12345 or +971 50 123 4567"
              value={phone} onChange={(e) => setPhone(e.target.value)} required />
          </div>
          <button className="btn w-full" disabled={busy}>{busy ? "Sending..." : "Send OTP"}</button>
        </form>
      )}

      {mode === "phone" && sentTo && (
        <form onSubmit={verifyOtp} className="space-y-4">
          <p className="text-sm text-slate-600">Enter the code sent to {sentTo}. It expires in 5 minutes.</p>
          <input className="input text-center text-lg tracking-widest" inputMode="numeric" autoComplete="one-time-code"
            maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required />
          <button className="btn w-full" disabled={busy || code.length < 6}>{busy ? "Checking..." : "Sign in"}</button>
          <button type="button" className="w-full text-sm text-slate-500 underline" onClick={() => { setSentTo(null); setCode(""); }}>
            Use a different number
          </button>
        </form>
      )}

      {mode === "email" && emailSent && (
        <form onSubmit={verifyEmailCode} className="space-y-4">
          <p className="text-sm text-slate-600">Enter the code from the email sent to {email.trim()}.</p>
          <input className="input text-center text-lg tracking-widest" inputMode="numeric" autoComplete="one-time-code"
            maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} required />
          <button className="btn w-full" disabled={busy || code.length < 6}>{busy ? "Checking..." : "Sign in"}</button>
          <button type="button" className="btn-secondary w-full" disabled={busy || waitSecs > 0} onClick={sendEmailLink}>
            {waitSecs > 0 ? `Send a new code (in ${waitSecs}s)` : "Send a new code"}
          </button>
          {!invitedEmail && (
            <button type="button" className="w-full text-sm text-slate-500 underline" onClick={() => { setEmailSent(false); setCode(""); setMessage(null); setError(null); }}>
              Use a different email
            </button>
          )}
        </form>
      )}

      {mode === "email" && !emailSent && invitedEmail && (
        <form onSubmit={sendEmailLink} className="space-y-4">
          <div>
            <p className="label">Your email</p>
            <p className="rounded-lg bg-slate-50 px-3 py-2 font-medium" data-testid="invited-email">{invitedEmail}</p>
            <p className="mt-1 text-xs text-slate-500">This is the email the care team invited. We&apos;ll send your sign-in code there.</p>
          </div>
          <button className="btn w-full" disabled={busy}>{busy ? "Sending..." : "Send my sign-in code"}</button>
        </form>
      )}

      {mode === "email" && !emailSent && !invitedEmail && (
        <form onSubmit={sendEmailLink} className="space-y-4">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input id="email" type="email" className="input" autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <button className="btn w-full" disabled={busy}>{busy ? "Sending..." : "Email me a sign-in code"}</button>
        </form>
      )}

      {message && <p className="mt-4 rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{message}</p>}
      {error && <p className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </div>
  );
}

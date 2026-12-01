/**
 * Whether sign-in by SMS code is switched on. Off until the SMS provider (DLT + MSG91) is set up on
 * the live project; until then everyone signs in with an email code, so invites need an email.
 * Set NEXT_PUBLIC_SMS_SIGNIN=on once SMS works (local Supabase and the browser tests turn it on).
 */
export function smsSignInEnabled(): boolean {
  return process.env.NEXT_PUBLIC_SMS_SIGNIN === "on";
}

export const EMAIL_NEEDED =
  "Add their email address. Sign-in by SMS is not switched on yet, so they sign in with a code sent to their email.";

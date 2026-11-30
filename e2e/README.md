# End-to-end tests

Browser tests for the web app and the nurse app's backend calls, against a local Supabase.
They cover sign-in (email code, email link, phone OTP, wrong codes, stuck and switched-off accounts)
and one client's whole journey: setup with form checks, nurse visit, emergency, family views and
messages, doctor advice, monthly report, invoice and Razorpay payment, and role access limits.

Run locally:

```bash
pnpm exec supabase gen signing-key --algorithm ES256  # once; save as a JSON array in supabase/signing_keys.json
pnpm exec supabase start
pnpm exec supabase db reset          # the tests expect a fresh database
pnpm --filter web build
pnpm --filter e2e test:e2e           # starts the web app if it isn't running
```

Settings come from `apps/web/.env.local` (or the environment): `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `RAZORPAY_WEBHOOK_SECRET`.
Emails are read from the local Mailpit inbox (http://127.0.0.1:54324).

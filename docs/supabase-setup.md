# Setting up Supabase (Mumbai) for production

You don't need this until the first pilot. Everything is developed and tested locally first.

## 1. Create the project (about 5 minutes)

1. Go to https://supabase.com and sign up (GitHub sign-in is easiest). The free plan is enough for the pilot.
2. Click **New project**.
   - Name: `eldercare`
   - Database password: generate one and keep it in a password manager.
   - Region: **South Asia (Mumbai)**. This keeps health data in India (DPDP Act).
3. Wait for the project to finish setting up.

## 2. What to share with the developer

From **Project Settings → API** (or **Data API**):

| Value | Where it goes | Secret? |
| --- | --- | --- |
| Project URL | `NEXT_PUBLIC_SUPABASE_URL` | No |
| `anon` / publishable key | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | No (safe in the browser) |
| `service_role` / secret key | `SUPABASE_SERVICE_ROLE_KEY` on the server only | **Yes** |
| Project reference (the id in the URL) | `supabase link --project-ref …` | No |

Share the secret key only through the hosting provider's environment settings or a password
manager, never in chat, email or git.

## 3. Apply the schema

```bash
pnpm exec supabase login
pnpm exec supabase link --project-ref <project-ref>
pnpm exec supabase db push        # runs supabase/migrations
```

Then run `supabase/seed.sql` once in the SQL editor, and add the first admin:

```sql
insert into public.invitations (role, full_name, phone) values ('admin', 'Your name', '+91XXXXXXXXXX');
```

## 4. Phone sign-in (SMS)

In **Authentication → Sign In / Providers → Phone**, enable phone sign-in and pick an SMS provider.
For India, Indian DLT registration is required for SMS; MSG91 or Twilio Verify are the usual choices.
For a small pilot, the team can use test OTP numbers or email sign-in while DLT is approved.

## 5. Auth URLs

In **Authentication → URL Configuration**, set the Site URL to the web app's address and add
`https://<your-domain>/auth/callback` to the redirect URLs.

## 6. Notifications (SMS, WhatsApp, escalation calls)

Alerts and messages are queued in the `notifications` table and shown in the app straight away.
The `notify` edge function delivers the SMS, WhatsApp and phone-call copies:

```bash
pnpm exec supabase functions deploy notify
pnpm exec supabase secrets set APP_URL=https://<your-domain> \
  MSG91_AUTH_KEY=... MSG91_FLOW_ID=... \
  WHATSAPP_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... WHATSAPP_TEMPLATE=care_update \
  TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... TWILIO_FROM=+1...
```

Each provider is optional; without its keys those rows are marked "skipped". Then, in
**Integrations → Cron**, add a job that calls the `notify` function every minute.
The WhatsApp template `care_update` needs two body variables ({{1}} title, {{2}} details) and
must be approved by Meta before it can be sent.

## 7. Payments (Razorpay)

1. Create a Razorpay account (business KYC needed for live mode; test mode works straight away).
2. In the web app's hosting settings set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
   `RAZORPAY_WEBHOOK_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` (server only).
3. In Razorpay **Settings → Webhooks**, add `https://<your-domain>/api/razorpay/webhook` with the event
   `payment_link.paid` and the same webhook secret.
4. Enable international cards in Razorpay so families abroad can pay.

Without these keys, invoices are still raised and sent; you mark them paid by hand.

## 8. Things to set in the Supabase dashboard

- **Auth → Rate limits / OTP**: OTP expiry 300 seconds (spec: 5 minutes). Supabase also rate-limits
  repeated wrong codes; review the limits before launch.
- **Auth → Multi-factor**: turn on TOTP so admins and doctors can add a second step.

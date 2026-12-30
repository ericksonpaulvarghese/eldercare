# ZELFX Nursly

Software for a Kochi home-care service for elderly parents of families living abroad. One nurse
looks after about 20 clients with home visits, vitals checks and medicine monitoring; a doctor and
an ambulance are on call; families abroad pay monthly and follow the care online.

The product spec (roles, workflows, 32 user stories US-01..US-32) lives in the project's spec doc.
Story IDs are referenced in code comments and commit messages.

## What's in the repo

| Path | What |
| --- | --- |
| `supabase/migrations` | Postgres schema, row-level security, storage buckets |
| `supabase/tests` | Access-rule tests that run on plain Postgres (`pnpm db:test`) |
| `apps/web` | Next.js web app: admin dashboard now; family portal and doctor screens next |
| `packages/shared` | Types and logic shared with the nurse app (vitals ranges, phone numbers, distances, time zones) |

Planned: `apps/nurse` (Expo / React Native Android app for nurses, offline-first) in milestone 2.

## Milestones

All four milestones are merged or in review:

1. **Foundation**: schema and access rules for every MVP table, phone OTP and email sign-in,
   invitations, admin screens for clients, family members, emergency contacts, consent forms, nurse
   and doctor assignment, plans and team. Stories US-01 to US-05, US-07.
2. **Visits and the nurse app**: schedule generation, nurse daily list, check-in with GPS, vitals,
   medicines and adherence, photos, offline sync, missed-visit detection. US-08, 09, 11 to 18.
3. **Alerts, family portal, doctor**: abnormal-vitals alerts with escalation, emergency button, visit
   timeline and trends for families, messaging, doctor review. US-20 to 22, 24 to 26, 28.
4. **Reports and billing**: monthly PDF report, invoices with Razorpay, owner dashboard. US-29 to 31.

Added after the milestones:

- **Lab results**: the nurse (in the app, offline), the doctor or the admin adds a lab report as
  PDF or photos plus its key values. Values are flagged against the lab's printed range or the
  usual range in `packages/shared/src/labs.ts` (placeholders for the doctor to confirm); abnormal
  values raise an alert. Families see results on the timeline and a Lab results page, and in the
  monthly report.
- **Public page and enquiries**: signed-out visitors to `/` see what the service is (Malayalam, or English
  with `?lang=en`) and can ask for a call. Admins see the enquiries under Enquiries. `?utm_source=instagram`
  on a link records where the person came from.
- **Questions from families**: a family member can ask about a specific visit or lab result. The
  client's nurse (web and app) and the admin see it in the client's message thread and reply.

## Run it locally

Needs Node 22, pnpm 10 and Docker (for the local Supabase stack).

```bash
pnpm install
pnpm exec supabase start          # local Postgres, Auth and Storage; applies migrations and seed.sql
cp apps/web/.env.example apps/web/.env.local   # fill in the URL and keys printed by `supabase status`
```

Create the first admin, then start the app:

```bash
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
  -c "insert into public.invitations (role, full_name, phone) values ('admin', 'Owner', '+919800000001');"
pnpm dev                          # http://localhost:3000
```

Sign in with mobile `9800000001` and OTP `123456`. Locally, the demo numbers listed under
`auth.sms.test_otp` in `supabase/config.jsonc` always accept `123456` and no SMS is sent.

## Tests

```bash
pnpm db:test      # schema + access rules on a throwaway Postgres database (needs psql and a local Postgres)
pnpm test         # unit tests
pnpm typecheck
```

CI runs all three on every pull request.

## Going live

See [docs/supabase-setup.md](docs/supabase-setup.md) for creating the Supabase project in the
Mumbai region and which keys go where. Never commit keys: `.env*` files are ignored by git.

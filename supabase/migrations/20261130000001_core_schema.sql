-- Core schema for the NRI parent care app (MVP).
-- All timestamps are timestamptz (stored in UTC). Each user's time zone lives on their profile.
-- Story IDs (US-xx) refer to the product spec.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('admin', 'nurse', 'family', 'doctor');
create type public.client_status as enum ('draft', 'active', 'paused', 'ended');
create type public.visit_status as enum ('scheduled', 'in_progress', 'completed', 'missed', 'cancelled');
create type public.medicine_check_status as enum ('taken', 'missed', 'refused');
create type public.alert_kind as enum ('vitals', 'missed_visit', 'emergency', 'low_stock', 'other');
create type public.alert_severity as enum ('watch', 'urgent');
create type public.alert_status as enum ('open', 'acknowledged', 'handled');
create type public.invoice_status as enum ('draft', 'sent', 'paid', 'overdue', 'void');
create type public.report_status as enum ('draft', 'approved', 'sent');
create type public.invite_status as enum ('pending', 'accepted', 'expired', 'revoked');

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------
-- One row per signed-in user (auth.users). Role decides what they can see (US-02).
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null default 'family',
  full_name text not null default '',
  phone text,
  email text,
  timezone text not null default 'Asia/Kolkata',
  max_active_clients int not null default 20,          -- nurse cap (US-07)
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Invitations (US-03). Accepted when the invited phone/email signs in.
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  role public.user_role not null,
  full_name text not null,
  phone text,
  email text,
  client_id uuid,                                      -- for family invites
  is_billing_contact boolean not null default false,
  status public.invite_status not null default 'pending',
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  invited_by uuid references public.profiles (id),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_by uuid references public.profiles (id),
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint invitations_contact check (phone is not null or email is not null)
);

-- ---------------------------------------------------------------------------
-- Plans and clients
-- ---------------------------------------------------------------------------
create table public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  visits_per_week int not null check (visits_per_week between 1 and 14),
  monthly_price_inr numeric(10, 2) not null check (monthly_price_inr >= 0),
  extra_visit_price_inr numeric(10, 2) not null default 0,
  gst_percent numeric(5, 2) not null default 18,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- The elderly person receiving care (US-04). Not an app user in the MVP.
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  date_of_birth date,
  gender text,
  photo_path text,
  language text not null default 'Malayalam',
  address_line text not null default '',
  locality text,
  city text not null default 'Kochi',
  pincode text,
  latitude double precision,
  longitude double precision,
  blood_group text,
  conditions text[] not null default '{}',
  allergies text[] not null default '{}',
  health_history text,
  nearest_hospital text,
  nearest_hospital_phone text,
  ambulance_phone text,
  consent_document_path text,                          -- required to activate (US-04)
  consent_signed_on date,
  status public.client_status not null default 'draft',
  primary_nurse_id uuid references public.profiles (id),
  plan_id uuid references public.plans (id),
  preferred_days int[] not null default '{}',          -- ISO weekday 1=Mon..7=Sun (US-08)
  preferred_time time not null default '10:00',
  -- Per-client normal ranges set by the doctor (US-12). Null = use defaults.
  vital_ranges jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint clients_active_needs_consent
    check (status <> 'active' or consent_document_path is not null)
);

alter table public.invitations
  add constraint invitations_client_fk foreign key (client_id) references public.clients (id) on delete cascade;

create table public.emergency_contacts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  relation text,
  phone text not null,
  priority int not null default 1,
  created_at timestamptz not null default now()
);

-- Family members linked to a client (US-05). One billing contact per client.
create table public.family_links (
  client_id uuid not null references public.clients (id) on delete cascade,
  family_member_id uuid not null references public.profiles (id) on delete cascade,
  relation text,
  is_billing_contact boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (client_id, family_member_id)
);
create unique index family_links_one_billing
  on public.family_links (client_id) where is_billing_contact;

-- Doctors consulted on a client.
create table public.client_doctors (
  client_id uuid not null references public.clients (id) on delete cascade,
  doctor_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (client_id, doctor_id)
);

-- ---------------------------------------------------------------------------
-- Visits (E3, E4)
-- ---------------------------------------------------------------------------
create table public.visits (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  nurse_id uuid references public.profiles (id),
  scheduled_at timestamptz not null,
  is_extra boolean not null default false,             -- one-off / billable extra
  status public.visit_status not null default 'scheduled',
  check_in_at timestamptz,
  check_in_lat double precision,
  check_in_lng double precision,
  check_in_distance_m int,
  check_in_reason text,                                -- required if > 200 m (US-11)
  check_out_at timestamptz,
  notes text,
  nurse_summary text,
  cancelled_reason text,
  client_ref text,                                     -- offline client-generated id (US-14)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint visits_far_checkin_needs_reason
    check (check_in_distance_m is null or check_in_distance_m <= 200 or coalesce(check_in_reason, '') <> '')
);
create index visits_client_time on public.visits (client_id, scheduled_at);
create index visits_nurse_time on public.visits (nurse_id, scheduled_at);
create unique index visits_client_ref on public.visits (client_ref) where client_ref is not null;

create table public.vitals (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid references public.visits (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  recorded_by uuid references public.profiles (id),
  recorded_at timestamptz not null default now(),
  bp_systolic int,
  bp_diastolic int,
  pulse int,
  spo2 int,
  blood_sugar numeric(6, 1),                           -- mg/dL
  blood_sugar_fasting boolean,
  temperature_c numeric(4, 1),
  weight_kg numeric(5, 1),
  out_of_range text[] not null default '{}',           -- which fields were flagged
  client_ref text unique
);
create index vitals_client_time on public.vitals (client_id, recorded_at);

create table public.visit_photos (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  storage_path text not null,
  caption text,
  uploaded_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Medicines (E5)
-- ---------------------------------------------------------------------------
create table public.medicines (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  dose text not null default '',
  timing text not null default '',                     -- e.g. "1-0-1 after food"
  doses_per_day numeric(4, 1) not null default 1,
  instructions text,
  is_active boolean not null default true,
  started_on date not null default current_date,
  stopped_on date,
  current_stock int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- History of every change (US-16).
create table public.medicine_changes (
  id uuid primary key default gen_random_uuid(),
  medicine_id uuid not null references public.medicines (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  changed_by uuid references public.profiles (id),
  change_kind text not null,                           -- created / updated / stopped
  reason text,
  before jsonb,
  after jsonb,
  changed_at timestamptz not null default now()
);

create table public.medicine_checks (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits (id) on delete cascade,
  medicine_id uuid not null references public.medicines (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  status public.medicine_check_status not null,
  remaining_count int,                                 -- US-18
  note text,
  created_at timestamptz not null default now(),
  unique (visit_id, medicine_id)
);

-- ---------------------------------------------------------------------------
-- Alerts and doctor (E6, E8)
-- ---------------------------------------------------------------------------
create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  visit_id uuid references public.visits (id) on delete set null,
  kind public.alert_kind not null,
  severity public.alert_severity not null,
  status public.alert_status not null default 'open',
  title text not null,
  details text,
  latitude double precision,
  longitude double precision,
  raised_by uuid references public.profiles (id),
  raised_at timestamptz not null default now(),
  acknowledged_by uuid references public.profiles (id),
  acknowledged_at timestamptz,
  escalated_at timestamptz,                            -- 15-min owner call (US-20)
  handled_by uuid references public.profiles (id),
  handled_at timestamptz,
  outcome text
);
create index alerts_open on public.alerts (status, raised_at) where status <> 'handled';
create index alerts_client on public.alerts (client_id, raised_at);

create table public.doctor_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  alert_id uuid references public.alerts (id) on delete set null,
  doctor_id uuid not null references public.profiles (id),
  advice text not null,
  prescription_change text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Messages (US-26)
-- ---------------------------------------------------------------------------
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  sender_id uuid not null references public.profiles (id),
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_by_admin_at timestamptz
);
create index messages_client_time on public.messages (client_id, created_at);

-- ---------------------------------------------------------------------------
-- Reports and billing (E9, E10)
-- ---------------------------------------------------------------------------
create table public.monthly_reports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  status public.report_status not null default 'draft',
  summary jsonb not null default '{}',
  nurse_summary text,
  pdf_path text,
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (client_id, month)
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  client_id uuid not null references public.clients (id) on delete cascade,
  billed_to uuid references public.profiles (id),
  period_month date not null,
  status public.invoice_status not null default 'draft',
  subtotal_inr numeric(12, 2) not null default 0,
  gst_inr numeric(12, 2) not null default 0,
  total_inr numeric(12, 2) not null default 0,
  due_on date,
  razorpay_payment_link_id text,
  razorpay_payment_link_url text,
  paid_at timestamptz,
  reminders_sent int not null default 0,
  created_at timestamptz not null default now(),
  unique (client_id, period_month)
);

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  description text not null,
  quantity numeric(8, 2) not null default 1,
  unit_price_inr numeric(12, 2) not null,
  amount_inr numeric(12, 2) generated always as (quantity * unit_price_inr) stored
);

-- ---------------------------------------------------------------------------
-- Audit log (US-02)
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,                                -- view / insert / update / delete
  entity text not null,
  entity_id uuid,
  client_id uuid,
  details jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_client on public.audit_log (client_id, created_at);

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger clients_touch before update on public.clients
  for each row execute function public.touch_updated_at();
create trigger visits_touch before update on public.visits
  for each row execute function public.touch_updated_at();
create trigger medicines_touch before update on public.medicines
  for each row execute function public.touch_updated_at();

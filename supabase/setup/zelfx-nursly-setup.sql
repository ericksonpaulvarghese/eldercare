-- ZELFX Nursly: ONE-FILE FIRST-TIME SETUP. Safe to run again if it fails half way.
-- WARNING: the first part wipes the public schema. Use it only for the first setup, never after going live.

drop trigger if exists on_auth_user_created on auth.users;
drop policy if exists storage_read on storage.objects;
drop policy if exists storage_insert on storage.objects;
drop policy if exists storage_delete on storage.objects;

do $$
declare r record;
begin
  for r in select format('drop view if exists public.%I cascade', viewname) s from pg_views where schemaname = 'public' loop
    execute r.s;
  end loop;
  for r in select format('drop table if exists public.%I cascade', tablename) s from pg_tables where schemaname = 'public' loop
    execute r.s;
  end loop;
  for r in select format('drop function if exists %s cascade', p.oid::regprocedure) s
             from pg_proc p where p.pronamespace = 'public'::regnamespace loop
    execute r.s;
  end loop;
  for r in select format('drop type if exists public.%I cascade', t.typname) s
             from pg_type t where t.typnamespace = 'public'::regnamespace and t.typtype in ('e', 'c', 'd')
              and not exists (select 1 from pg_class c where c.reltype = t.oid) loop
    execute r.s;
  end loop;
  for r in select format('drop sequence if exists public.%I cascade', sequencename) s from pg_sequences where schemaname = 'public' loop
    execute r.s;
  end loop;
end $$;



-- ===== 20261130000001_core_schema.sql =====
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

-- ===== 20261130000002_access_rules.sql =====
-- Row-level security, sign-up handling, invitations and audit (US-01, US-02, US-03, US-16).
-- Rule of thumb: admins see everything; nurses see clients assigned to them; family members see
-- only their linked parent(s); doctors see clients they are consulted on.

-- ---------------------------------------------------------------------------
-- Helper functions (security definer so policies don't recurse through RLS)
-- ---------------------------------------------------------------------------
create or replace function public.my_role() returns public.user_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;

create or replace function public.is_nurse_of(p_client uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() = 'nurse' and (
    exists (select 1 from public.clients c where c.id = p_client and c.primary_nurse_id = auth.uid())
    or exists (select 1 from public.visits v where v.client_id = p_client and v.nurse_id = auth.uid()
               and v.scheduled_at > now() - interval '2 days')
  )
$$;

create or replace function public.is_family_of(p_client uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() = 'family' and exists (
    select 1 from public.family_links f where f.client_id = p_client and f.family_member_id = auth.uid()
  )
$$;

create or replace function public.is_doctor_of(p_client uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() = 'doctor' and exists (
    select 1 from public.client_doctors d where d.client_id = p_client and d.doctor_id = auth.uid()
  )
$$;

create or replace function public.can_see_client(p_client uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.is_nurse_of(p_client)
      or public.is_family_of(p_client) or public.is_doctor_of(p_client)
$$;

-- Care team = people who record or change clinical data.
create or replace function public.is_care_team_of(p_client uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.is_nurse_of(p_client) or public.is_doctor_of(p_client)
$$;

-- Digits only, so "+91 98470 12345", "919847012345" and "+919847012345" all match.
create or replace function public.normalize_phone(p text) returns text
language sql immutable as $$
  select nullif(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '')
$$;

-- ---------------------------------------------------------------------------
-- Sign-up: create the profile and accept a matching invitation (US-03)
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  inv public.invitations;
begin
  select * into inv from public.invitations i
   where i.status = 'pending' and i.expires_at > now()
     and ((new.phone is not null and public.normalize_phone(i.phone) = public.normalize_phone(new.phone))
       or (new.email is not null and lower(i.email) = lower(new.email)))
   order by i.created_at desc limit 1;

  insert into public.profiles (id, role, full_name, phone, email)
  values (new.id,
          coalesce(inv.role, 'family'),
          coalesce(inv.full_name, ''),
          coalesce(new.phone, inv.phone),
          coalesce(new.email, inv.email));

  if inv.id is not null then
    update public.invitations set status = 'accepted', accepted_by = new.id, accepted_at = now()
     where id = inv.id;
    if inv.role = 'family' and inv.client_id is not null then
      insert into public.family_links (client_id, family_member_id, is_billing_contact)
      values (inv.client_id, new.id, inv.is_billing_contact)
      on conflict do nothing;
    end if;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Admin resends an invite: new token, 7 more days.
create or replace function public.resend_invitation(p_id uuid) returns public.invitations
language plpgsql security definer set search_path = public as $$
declare
  inv public.invitations;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.invitations
     set status = 'pending', token = encode(extensions.gen_random_bytes(18), 'hex'),
         expires_at = now() + interval '7 days'
   where id = p_id and status <> 'accepted'
  returning * into inv;
  return inv;
end $$;

-- Expire stale invitations (called by a scheduled job).
create or replace function public.expire_invitations() returns int
language sql security definer set search_path = public as $$
  with x as (update public.invitations set status = 'expired'
             where status = 'pending' and expires_at <= now() returning 1)
  select count(*)::int from x
$$;

-- Admin changes someone's role or deactivates them.
create or replace function public.admin_update_profile(
  p_id uuid, p_role public.user_role, p_is_active boolean, p_max_active_clients int default null
) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare
  pr public.profiles;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  if p_id = auth.uid() and (p_role <> 'admin' or not p_is_active) then
    raise exception 'you cannot remove your own admin access';
  end if;
  update public.profiles
     set role = p_role, is_active = p_is_active,
         max_active_clients = coalesce(p_max_active_clients, max_active_clients)
   where id = p_id returning * into pr;
  return pr;
end $$;

-- Doctor (or admin) sets a client's normal vital ranges (US-12).
create or replace function public.set_vital_ranges(p_client uuid, p_ranges jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (public.is_admin() or public.is_doctor_of(p_client)) then raise exception 'not allowed'; end if;
  update public.clients set vital_ranges = p_ranges where id = p_client;
end $$;

-- ---------------------------------------------------------------------------
-- Audit log (US-02): writes by trigger, views by log_client_view()
-- ---------------------------------------------------------------------------
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
  cid uuid;
begin
  cid := case when tg_table_name = 'clients' then (rec ->> 'id')::uuid
              else (rec ->> 'client_id')::uuid end;
  insert into public.audit_log (actor_id, action, entity, entity_id, client_id, details)
  values (auth.uid(), lower(tg_op), tg_table_name, (rec ->> 'id')::uuid, cid,
          case when tg_op = 'UPDATE' then jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new))
               else rec end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['clients', 'emergency_contacts', 'visits', 'vitals', 'medicines',
                           'medicine_checks', 'alerts', 'doctor_notes', 'invoices']
  loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I
                    for each row execute function public.audit_row()', t, t);
  end loop;
end $$;

create or replace function public.log_client_view(p_client uuid, p_what text default 'client')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_see_client(p_client) then raise exception 'not allowed'; end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, client_id)
  values (auth.uid(), 'view', p_what, p_client, p_client);
end $$;

-- ---------------------------------------------------------------------------
-- Medicine history (US-16)
-- ---------------------------------------------------------------------------
create or replace function public.track_medicine_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.medicine_changes (medicine_id, client_id, changed_by, change_kind, reason, before, after)
  values (new.id, new.client_id, auth.uid(),
          case when tg_op = 'INSERT' then 'created'
               when not new.is_active and old.is_active then 'stopped'
               else 'updated' end,
          current_setting('app.change_reason', true),
          case when tg_op = 'UPDATE' then to_jsonb(old) end,
          to_jsonb(new));
  return new;
end $$;

create trigger medicines_history after insert or update on public.medicines
  for each row execute function public.track_medicine_change();

-- Save a medicine with a reason in one call (the reason lands in medicine_changes).
create or replace function public.save_medicine(p_medicine jsonb, p_reason text default null)
returns public.medicines
language plpgsql security invoker set search_path = public as $$
declare
  m public.medicines;
begin
  perform set_config('app.change_reason', coalesce(p_reason, ''), true);
  if p_medicine ? 'id' and nullif(p_medicine ->> 'id', '') is not null then
    update public.medicines set
      name = coalesce(p_medicine ->> 'name', name),
      dose = coalesce(p_medicine ->> 'dose', dose),
      timing = coalesce(p_medicine ->> 'timing', timing),
      doses_per_day = coalesce((p_medicine ->> 'doses_per_day')::numeric, doses_per_day),
      instructions = coalesce(p_medicine ->> 'instructions', instructions),
      is_active = coalesce((p_medicine ->> 'is_active')::boolean, is_active),
      stopped_on = case when (p_medicine ->> 'is_active')::boolean is false then current_date else stopped_on end,
      current_stock = coalesce((p_medicine ->> 'current_stock')::int, current_stock)
    where id = (p_medicine ->> 'id')::uuid
    returning * into m;
  else
    insert into public.medicines (client_id, name, dose, timing, doses_per_day, instructions, current_stock)
    values ((p_medicine ->> 'client_id')::uuid, p_medicine ->> 'name', coalesce(p_medicine ->> 'dose', ''),
            coalesce(p_medicine ->> 'timing', ''), coalesce((p_medicine ->> 'doses_per_day')::numeric, 1),
            p_medicine ->> 'instructions', (p_medicine ->> 'current_stock')::int)
    returning * into m;
  end if;
  if m.id is null then raise exception 'medicine not found or not allowed'; end if;
  return m;
end $$;

-- ---------------------------------------------------------------------------
-- Guard: non-admins can't move or reassign visits, only record them.
-- ---------------------------------------------------------------------------
create or replace function public.guard_visit_update() returns trigger
language plpgsql as $$
begin
  if not public.is_admin() then
    if new.client_id is distinct from old.client_id or new.nurse_id is distinct from old.nurse_id
       or new.scheduled_at is distinct from old.scheduled_at or new.is_extra is distinct from old.is_extra then
      raise exception 'only an admin can reschedule or reassign a visit';
    end if;
  end if;
  return new;
end $$;

create trigger visits_guard before update on public.visits
  for each row execute function public.guard_visit_update();

-- Guard: nurses may only update a medicine's stock count (US-18).
create or replace function public.guard_medicine_update() returns trigger
language plpgsql as $$
begin
  if public.my_role() = 'nurse' and
     (to_jsonb(new) - 'current_stock' - 'updated_at') is distinct from (to_jsonb(old) - 'current_stock' - 'updated_at') then
    raise exception 'nurses can only update the stock count';
  end if;
  return new;
end $$;

create trigger medicines_guard before update on public.medicines
  for each row execute function public.guard_medicine_update();

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['profiles', 'invitations', 'plans', 'clients', 'emergency_contacts',
    'family_links', 'client_doctors', 'visits', 'vitals', 'visit_photos', 'medicines',
    'medicine_changes', 'medicine_checks', 'alerts', 'doctor_notes', 'messages',
    'monthly_reports', 'invoices', 'invoice_lines', 'audit_log']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- profiles: see yourself, admin sees all, and people who share a client can see each other's names.
create policy profiles_select on public.profiles for select using (
  id = auth.uid() or public.is_admin()
  or exists (select 1 from public.clients c
             where (c.primary_nurse_id = profiles.id and public.can_see_client(c.id)))
  or exists (select 1 from public.family_links f
             where f.family_member_id = profiles.id and public.is_care_team_of(f.client_id))
  or exists (select 1 from public.client_doctors d
             where d.doctor_id = profiles.id and public.can_see_client(d.client_id))
  or (public.my_role() in ('nurse', 'doctor') and profiles.role in ('admin', 'doctor', 'nurse'))
);
-- Users edit only their own name, email and time zone; role changes go through admin_update_profile.
revoke update on public.profiles from authenticated, anon;
grant update (full_name, email, timezone) on public.profiles to authenticated;
create policy profiles_update_self on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

-- invitations: admin only.
create policy invitations_admin on public.invitations for all using (public.is_admin()) with check (public.is_admin());

-- plans: everyone signed in can read; admin manages.
create policy plans_read on public.plans for select using (auth.uid() is not null);
create policy plans_admin on public.plans for all using (public.is_admin()) with check (public.is_admin());

-- clients
create policy clients_select on public.clients for select using (public.can_see_client(id));
create policy clients_admin on public.clients for all using (public.is_admin()) with check (public.is_admin());

-- Tables keyed by client_id: everyone who can see the client reads; admin writes.
create policy emergency_contacts_select on public.emergency_contacts for select using (public.can_see_client(client_id));
create policy emergency_contacts_admin on public.emergency_contacts for all using (public.is_admin()) with check (public.is_admin());

create policy family_links_select on public.family_links for select using (
  family_member_id = auth.uid() or public.is_care_team_of(client_id));
create policy family_links_admin on public.family_links for all using (public.is_admin()) with check (public.is_admin());

create policy client_doctors_select on public.client_doctors for select using (public.can_see_client(client_id));
create policy client_doctors_admin on public.client_doctors for all using (public.is_admin()) with check (public.is_admin());

-- visits: nurses update their own; admin does everything.
create policy visits_select on public.visits for select using (public.can_see_client(client_id));
create policy visits_admin on public.visits for all using (public.is_admin()) with check (public.is_admin());
create policy visits_nurse_update on public.visits for update
  using (nurse_id = auth.uid() and public.my_role() = 'nurse')
  with check (nurse_id = auth.uid());

-- vitals / photos / medicine checks: recorded by the care team.
create policy vitals_select on public.vitals for select using (public.can_see_client(client_id));
create policy vitals_insert on public.vitals for insert with check (public.is_care_team_of(client_id));
create policy vitals_admin on public.vitals for update using (public.is_admin());
create policy vitals_admin_delete on public.vitals for delete using (public.is_admin());

create policy visit_photos_select on public.visit_photos for select using (public.can_see_client(client_id));
create policy visit_photos_insert on public.visit_photos for insert with check (public.is_care_team_of(client_id));
create policy visit_photos_delete on public.visit_photos for delete using (public.is_admin() or uploaded_by = auth.uid());

create policy medicine_checks_select on public.medicine_checks for select using (public.can_see_client(client_id));
create policy medicine_checks_write on public.medicine_checks for insert with check (public.is_care_team_of(client_id));
create policy medicine_checks_update on public.medicine_checks for update using (public.is_care_team_of(client_id));

-- medicines: admin and doctor manage; nurses update stock.
create policy medicines_select on public.medicines for select using (public.can_see_client(client_id));
create policy medicines_insert on public.medicines for insert with check (public.is_admin() or public.is_doctor_of(client_id));
create policy medicines_update on public.medicines for update using (public.is_care_team_of(client_id));
create policy medicine_changes_select on public.medicine_changes for select using (public.can_see_client(client_id));

-- alerts: care team raises; anyone who sees the client reads; admin/doctor handle.
create policy alerts_select on public.alerts for select using (public.can_see_client(client_id));
create policy alerts_insert on public.alerts for insert with check (public.is_care_team_of(client_id));
create policy alerts_update on public.alerts for update using (public.is_admin() or public.is_doctor_of(client_id));

-- doctor notes
create policy doctor_notes_select on public.doctor_notes for select using (public.can_see_client(client_id));
create policy doctor_notes_insert on public.doctor_notes for insert
  with check (doctor_id = auth.uid() and (public.is_doctor_of(client_id) or public.is_admin()));

-- messages: family and care team for that client.
create policy messages_select on public.messages for select using (public.can_see_client(client_id));
create policy messages_insert on public.messages for insert
  with check (sender_id = auth.uid() and public.can_see_client(client_id));
create policy messages_admin_update on public.messages for update using (public.is_admin());

-- reports: family sees only sent ones.
create policy reports_select on public.monthly_reports for select using (
  public.is_care_team_of(client_id) or (status = 'sent' and public.is_family_of(client_id)));
create policy reports_admin on public.monthly_reports for all using (public.is_admin()) with check (public.is_admin());

-- invoices: admin manages; family sees non-draft invoices for their parent.
create policy invoices_select on public.invoices for select using (
  public.is_admin() or (status <> 'draft' and public.is_family_of(client_id)));
create policy invoices_admin on public.invoices for all using (public.is_admin()) with check (public.is_admin());
create policy invoice_lines_select on public.invoice_lines for select using (
  exists (select 1 from public.invoices i where i.id = invoice_id));
create policy invoice_lines_admin on public.invoice_lines for all using (public.is_admin()) with check (public.is_admin());

-- audit log: admin reads; nobody writes directly.
create policy audit_log_admin_read on public.audit_log for select using (public.is_admin());

-- Acknowledge an alert: anyone notified about it (US-20).
create or replace function public.acknowledge_alert(p_alert uuid) returns public.alerts
language plpgsql security definer set search_path = public as $$
declare
  a public.alerts;
begin
  select * into a from public.alerts where id = p_alert;
  if a.id is null or not public.can_see_client(a.client_id) then raise exception 'not allowed'; end if;
  update public.alerts
     set status = case when status = 'open' then 'acknowledged' else status end,
         acknowledged_by = coalesce(acknowledged_by, auth.uid()),
         acknowledged_at = coalesce(acknowledged_at, now())
   where id = p_alert returning * into a;
  return a;
end $$;

-- Public invite page (/invite/<token>): show who the invite is for, nothing else.
create or replace function public.get_invitation(p_token text)
returns table (full_name text, role public.user_role, phone_hint text, email_hint text, status public.invite_status, expired boolean)
language sql stable security definer set search_path = public as $$
  select i.full_name, i.role,
         case when i.phone is not null then '******' || right(public.normalize_phone(i.phone), 4) end,
         case when i.email is not null then left(i.email, 2) || '***@' || split_part(i.email, '@', 2) end,
         i.status, i.expires_at <= now()
    from public.invitations i where i.token = p_token
$$;
grant execute on function public.get_invitation(text) to anon, authenticated;

-- Active-client count per nurse, for the cap warning (US-07).
create or replace view public.nurse_load with (security_invoker = true) as
  select p.id as nurse_id, p.full_name, p.max_active_clients,
         count(c.id) filter (where c.status = 'active') as active_clients,
         count(c.id) as assigned_clients
    from public.profiles p
    left join public.clients c on c.primary_nurse_id = p.id
   where p.role = 'nurse'
   group by p.id;

-- ===== 20261130000003_storage.sql =====
-- Private storage buckets. Object paths start with the client id: "<client_id>/<file>".
-- Families view photos through short-lived signed URLs only (US-13).

insert into storage.buckets (id, name, public)
values ('consent-forms', 'consent-forms', false),
       ('client-photos', 'client-photos', false),
       ('visit-photos', 'visit-photos', false),
       ('reports', 'reports', false)
on conflict (id) do nothing;

create or replace function public.path_client_id(p_name text) returns uuid
language plpgsql immutable as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;

create policy storage_read on storage.objects for select using (
  bucket_id in ('consent-forms', 'client-photos', 'visit-photos', 'reports')
  and (
    (bucket_id = 'consent-forms' and public.is_admin())
    or (bucket_id in ('client-photos', 'visit-photos') and public.can_see_client(public.path_client_id(name)))
    or (bucket_id = 'reports' and public.can_see_client(public.path_client_id(name)))
  )
);

create policy storage_insert on storage.objects for insert with check (
  (bucket_id in ('consent-forms', 'client-photos', 'reports') and public.is_admin())
  or (bucket_id = 'visit-photos' and public.is_care_team_of(public.path_client_id(name)))
);

create policy storage_delete on storage.objects for delete using (
  bucket_id in ('consent-forms', 'client-photos', 'visit-photos', 'reports') and public.is_admin()
);

-- ===== 20261130000004_visits_engine.sql =====
-- Milestone 2: visit schedule, nurse visit submission, missed visits, vitals and stock alerts.
-- Stories: US-08, US-09, US-11, US-12, US-14, US-15, US-17, US-18, US-20 (alert creation only).

-- ---------------------------------------------------------------------------
-- Vital ranges. Must match DEFAULT_VITAL_RANGES in packages/shared/src/vitals.ts
-- (a test checks both). Placeholders until the on-call doctor confirms them.
-- ---------------------------------------------------------------------------
create or replace function public.default_vital_ranges() returns jsonb
language sql immutable as $$
  select '{
    "bp_systolic":   {"min": 90,   "max": 150,  "urgentMin": 80, "urgentMax": 180},
    "bp_diastolic":  {"min": 60,   "max": 95,   "urgentMin": 50, "urgentMax": 110},
    "pulse":         {"min": 55,   "max": 100,  "urgentMin": 45, "urgentMax": 130},
    "spo2":          {"min": 94,                "urgentMin": 90},
    "blood_sugar":   {"min": 80,   "max": 200,  "urgentMin": 60, "urgentMax": 350},
    "temperature_c": {"min": 35.5, "max": 37.8, "urgentMin": 35, "urgentMax": 39}
  }'::jsonb
$$;

-- Returns one row per out-of-range value: key, value, severity, direction.
create or replace function public.evaluate_vitals(p_reading jsonb, p_custom jsonb default null)
returns table (key text, value numeric, severity public.alert_severity, direction text)
language plpgsql immutable as $$
declare
  k text;
  r jsonb;
  v numeric;
begin
  for k, r in select * from jsonb_each(public.default_vital_ranges()) loop
    r := r || coalesce(p_custom -> k, '{}'::jsonb);
    if p_reading ? k and jsonb_typeof(p_reading -> k) = 'number' then
      v := (p_reading ->> k)::numeric;
      key := k; value := v;
      if r ? 'urgentMin' and v < (r ->> 'urgentMin')::numeric then severity := 'urgent'; direction := 'low'; return next;
      elsif r ? 'urgentMax' and v > (r ->> 'urgentMax')::numeric then severity := 'urgent'; direction := 'high'; return next;
      elsif r ? 'min' and v < (r ->> 'min')::numeric then severity := 'watch'; direction := 'low'; return next;
      elsif r ? 'max' and v > (r ->> 'max')::numeric then severity := 'watch'; direction := 'high'; return next;
      end if;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Schedule generation (US-08)
-- ---------------------------------------------------------------------------
-- Days used when the client has no preferred days: spread across the week.
create or replace function public.default_visit_days(p_per_week int) returns int[]
language sql immutable as $$
  select case least(greatest(p_per_week, 1), 7)
    when 1 then array[3]
    when 2 then array[2, 5]
    when 3 then array[1, 3, 5]
    when 4 then array[1, 2, 4, 6]
    when 5 then array[1, 2, 3, 4, 5]
    when 6 then array[1, 2, 3, 4, 5, 6]
    else array[1, 2, 3, 4, 5, 6, 7] end
$$;

-- Creates scheduled visits for the next p_weeks weeks. Skips dates that already have a
-- non-extra visit, so it is safe to run every day. Returns how many visits were created.
create or replace function public.generate_visits(p_client uuid, p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  days int[];
  d date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  created int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.id is null or c.status <> 'active' or c.plan_id is null then return 0; end if;
  select * into p from public.plans where id = c.plan_id;
  days := case when cardinality(c.preferred_days) > 0 then c.preferred_days
               else public.default_visit_days(p.visits_per_week) end;

  for d in select generate_series(today + 1, today + p_weeks * 7, interval '1 day')::date loop
    if extract(isodow from d)::int = any (days)
       and not exists (select 1 from public.visits v
                        where v.client_id = c.id and not v.is_extra
                          and (v.scheduled_at at time zone 'Asia/Kolkata')::date = d) then
      insert into public.visits (client_id, nurse_id, scheduled_at)
      values (c.id, c.primary_nurse_id, (d + c.preferred_time) at time zone 'Asia/Kolkata');
      created := created + 1;
    end if;
  end loop;
  return created;
end $$;

create or replace function public.generate_all_visits(p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  total int := 0;
  cid uuid;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  for cid in select id from public.clients where status = 'active' loop
    total := total + public.generate_visits(cid, p_weeks);
  end loop;
  return total;
end $$;

-- When a client's nurse changes, move their future scheduled visits to the new nurse.
create or replace function public.follow_primary_nurse() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.primary_nurse_id is distinct from old.primary_nurse_id then
    update public.visits set nurse_id = new.primary_nurse_id
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  if new.status in ('paused', 'ended') and old.status = 'active' then
    update public.visits set status = 'cancelled', cancelled_reason = 'Client ' || new.status
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  return new;
end $$;

create trigger clients_follow_nurse after update on public.clients
  for each row execute function public.follow_primary_nurse();

-- ---------------------------------------------------------------------------
-- Missed visits (US-15): alert at +60 min, mark Missed after the day ends (IST).
-- Run every 10-15 minutes from a scheduled job.
-- ---------------------------------------------------------------------------
create or replace function public.check_missed_visits()
returns table (alerts_raised int, marked_missed int)
language plpgsql security definer set search_path = public as $$
declare
  a int;
  m int;
begin
  with late as (
    select v.id, v.client_id, v.scheduled_at from public.visits v
     where v.status = 'scheduled' and v.check_in_at is null
       and v.scheduled_at < now() - interval '60 minutes'
       and not exists (select 1 from public.alerts x where x.visit_id = v.id and x.kind = 'missed_visit')
  ), ins as (
    insert into public.alerts (client_id, visit_id, kind, severity, title, details)
    select l.client_id, l.id, 'missed_visit', 'watch', 'Visit not started',
           'No check-in 60 minutes after the scheduled time ('
             || to_char(l.scheduled_at at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') || ' IST).'
      from late l
    returning 1
  )
  select count(*) into a from ins;

  with upd as (
    update public.visits set status = 'missed'
     where status = 'scheduled' and check_in_at is null
       and (scheduled_at at time zone 'Asia/Kolkata')::date < (now() at time zone 'Asia/Kolkata')::date
    returning 1
  )
  select count(*) into m from upd;

  alerts_raised := a; marked_missed := m;
  return next;
end $$;

-- ---------------------------------------------------------------------------
-- Nurse visit submission (US-11, 12, 14, 17, 18). One idempotent call per visit, so the
-- offline app can retry safely. Payload:
-- {
--   "visit_id": uuid,
--   "check_in":  {"at": ts, "lat": n, "lng": n, "distance_m": n, "reason": text},
--   "check_out": {"at": ts},                       -- optional (visit still in progress)
--   "vitals":    {"ref": text, "recorded_at": ts, "bp_systolic": n, ...},   -- optional
--   "medicines": [{"medicine_id": uuid, "status": "taken|missed|refused", "remaining_count": n, "note": text}],
--   "notes": text, "nurse_summary": text
-- }
-- ---------------------------------------------------------------------------
create or replace function public.submit_visit(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v public.visits;
  c public.clients;
  vit jsonb := p -> 'vitals';
  vitals_id uuid;
  flags jsonb := '[]'::jsonb;
  worst public.alert_severity;
  med jsonb;
  m public.medicines;
  days_left numeric;
  alerts_created int := 0;
begin
  select * into v from public.visits where id = (p ->> 'visit_id')::uuid for update;
  if v.id is null then raise exception 'visit not found'; end if;
  if not (public.is_admin() or (v.nurse_id = auth.uid() and public.my_role() = 'nurse')) then
    raise exception 'not allowed';
  end if;
  if v.status in ('cancelled') then raise exception 'visit was cancelled'; end if;
  select * into c from public.clients where id = v.client_id;

  -- Check in (first one wins; resubmits don't move it)
  if p ? 'check_in' and v.check_in_at is null then
    update public.visits set
      check_in_at = coalesce((p #>> '{check_in,at}')::timestamptz, now()),
      check_in_lat = (p #>> '{check_in,lat}')::double precision,
      check_in_lng = (p #>> '{check_in,lng}')::double precision,
      check_in_distance_m = (p #>> '{check_in,distance_m}')::int,
      check_in_reason = nullif(p #>> '{check_in,reason}', ''),
      status = 'in_progress'
    where id = v.id returning * into v;
  end if;

  -- Vitals (idempotent by ref)
  if vit is not null and jsonb_typeof(vit) = 'object'
     and not exists (select 1 from public.vitals where client_ref = vit ->> 'ref') then
    select coalesce(jsonb_agg(to_jsonb(e)), '[]'::jsonb) into flags
      from public.evaluate_vitals(vit, c.vital_ranges) e;
    insert into public.vitals (visit_id, client_id, recorded_by, recorded_at, bp_systolic, bp_diastolic, pulse, spo2,
                               blood_sugar, blood_sugar_fasting, temperature_c, weight_kg, out_of_range, client_ref)
    values (v.id, v.client_id, auth.uid(), coalesce((vit ->> 'recorded_at')::timestamptz, now()),
            (vit ->> 'bp_systolic')::int, (vit ->> 'bp_diastolic')::int, (vit ->> 'pulse')::int, (vit ->> 'spo2')::int,
            (vit ->> 'blood_sugar')::numeric, (vit ->> 'blood_sugar_fasting')::boolean,
            (vit ->> 'temperature_c')::numeric, (vit ->> 'weight_kg')::numeric,
            array(select f ->> 'key' from jsonb_array_elements(flags) f), vit ->> 'ref')
    returning id into vitals_id;

    if jsonb_array_length(flags) > 0 then
      worst := case when flags @> '[{"severity":"urgent"}]' then 'urgent' else 'watch' end;
      insert into public.alerts (client_id, visit_id, kind, severity, title, details, raised_by)
      values (v.client_id, v.id, 'vitals', worst,
              case when worst = 'urgent' then 'Urgent: vitals out of range' else 'Vitals outside normal range' end,
              (select string_agg(replace(f ->> 'key', '_', ' ') || ' ' || (f ->> 'value') || ' (' || (f ->> 'direction') || ')', ', ')
                 from jsonb_array_elements(flags) f),
              auth.uid());
      alerts_created := alerts_created + 1;
    end if;
  end if;

  -- Medicines: adherence + stock (US-17, US-18)
  for med in select * from jsonb_array_elements(coalesce(p -> 'medicines', '[]'::jsonb)) loop
    select * into m from public.medicines
     where id = (med ->> 'medicine_id')::uuid and client_id = v.client_id;
    continue when m.id is null;
    insert into public.medicine_checks (visit_id, medicine_id, client_id, status, remaining_count, note)
    values (v.id, m.id, v.client_id, (med ->> 'status')::public.medicine_check_status,
            (med ->> 'remaining_count')::int, nullif(med ->> 'note', ''))
    on conflict (visit_id, medicine_id) do update
      set status = excluded.status, remaining_count = excluded.remaining_count, note = excluded.note;

    if med ? 'remaining_count' and jsonb_typeof(med -> 'remaining_count') = 'number' then
      update public.medicines set current_stock = (med ->> 'remaining_count')::int where id = m.id;
      days_left := (med ->> 'remaining_count')::numeric / greatest(m.doses_per_day, 0.1);
      if days_left < 7 and not exists (
        select 1 from public.alerts a where a.client_id = v.client_id and a.kind = 'low_stock'
           and a.status <> 'handled' and a.details like m.name || ':%') then
        insert into public.alerts (client_id, visit_id, kind, severity, title, details, raised_by)
        values (v.client_id, v.id, 'low_stock', 'watch', 'Medicine running low',
                m.name || ': about ' || floor(days_left)::int || ' day(s) left. Please arrange a refill.', auth.uid());
        alerts_created := alerts_created + 1;
      end if;
    end if;
  end loop;

  update public.visits set
    notes = coalesce(nullif(p ->> 'notes', ''), notes),
    nurse_summary = coalesce(nullif(p ->> 'nurse_summary', ''), nurse_summary)
  where id = v.id;

  if p ? 'check_out' and v.check_out_at is null then
    update public.visits set check_out_at = coalesce((p #>> '{check_out,at}')::timestamptz, now()), status = 'completed'
     where id = v.id;
  end if;

  select * into v from public.visits where id = v.id;
  return jsonb_build_object('visit_id', v.id, 'status', v.status, 'flags', flags, 'alerts_created', alerts_created);
end $$;

-- Nurse's list for a day (US-09). Ordered by time; the app re-orders by distance when it has GPS.
create or replace view public.nurse_day_visits with (security_invoker = true) as
  select v.id, v.client_id, v.nurse_id, v.scheduled_at, v.status, v.check_in_at, v.check_out_at, v.is_extra,
         c.full_name, c.address_line, c.locality, c.latitude, c.longitude, c.allergies, c.conditions,
         c.ambulance_phone, c.nearest_hospital, c.nearest_hospital_phone, c.vital_ranges
    from public.visits v join public.clients c on c.id = v.client_id;

-- ---------------------------------------------------------------------------
-- Admin schedule edits (US-08): move, cancel, add one-off visits.
-- ---------------------------------------------------------------------------
create or replace function public.add_extra_visit(p_client uuid, p_at timestamptz, p_nurse uuid default null)
returns public.visits language plpgsql security definer set search_path = public as $$
declare
  v public.visits;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  insert into public.visits (client_id, nurse_id, scheduled_at, is_extra)
  values (p_client, coalesce(p_nurse, (select primary_nurse_id from public.clients where id = p_client)), p_at, true)
  returning * into v;
  return v;
end $$;

-- Offline photo uploads retry safely (US-13, US-14).
alter table public.visit_photos add constraint visit_photos_path_unique unique (storage_path);

-- ===== 20261130000005_scheduled_jobs.sql =====
-- Scheduled jobs (Supabase pg_cron). Skipped where pg_cron isn't available (plain Postgres tests).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    -- US-15: missed visits, every 10 minutes.
    perform cron.schedule('check-missed-visits', '*/10 * * * *', 'select public.check_missed_visits()');
    -- US-08: keep 4 weeks of visits scheduled. 00:30 IST = 19:00 UTC.
    perform cron.schedule('generate-visits', '0 19 * * *', 'select public.generate_all_visits(4)');
    -- US-03: expire old invitations.
    perform cron.schedule('expire-invitations', '15 19 * * *', 'select public.expire_invitations()');
  else
    raise notice 'pg_cron not available; scheduled jobs not created';
  end if;
end $$;

-- ===== 20261130000006_alerts_and_messages.sql =====
-- Milestone 3: alert fan-out, escalation, emergency button, doctor handling, messages.
-- Stories: US-20, US-21, US-22, US-26, US-28.

create type public.notify_channel as enum ('in_app', 'push', 'sms', 'whatsapp', 'call');
create type public.notify_status as enum ('pending', 'sent', 'failed', 'skipped');

-- One row per person per channel. The app shows in_app rows; the `notify` edge function
-- delivers the rest (push, SMS, WhatsApp, phone call) and records the result.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  client_id uuid references public.clients (id) on delete cascade,
  alert_id uuid references public.alerts (id) on delete cascade,
  message_id uuid references public.messages (id) on delete cascade,
  channel public.notify_channel not null,
  title text not null,
  body text not null default '',
  link text,
  status public.notify_status not null default 'pending',
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  read_at timestamptz
);
create index notifications_recipient on public.notifications (recipient_id, created_at desc);
create index notifications_pending on public.notifications (status, created_at) where status = 'pending';

alter table public.notifications enable row level security;
create policy notifications_own on public.notifications for select using (recipient_id = auth.uid());
create policy notifications_mark_read on public.notifications for update using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Queue a notification on each channel for a person.
create or replace function public.queue_notification(
  p_recipient uuid, p_channels public.notify_channel[], p_title text, p_body text,
  p_client uuid default null, p_alert uuid default null, p_message uuid default null, p_link text default null
) returns void language sql security definer set search_path = public as $$
  insert into public.notifications (recipient_id, client_id, alert_id, message_id, channel, title, body, link, status)
  select p_recipient, p_client, p_alert, p_message, ch, p_title, p_body, p_link,
         case when ch = 'in_app' then 'sent'::public.notify_status else 'pending' end
    from unnest(p_channels) ch
$$;

-- Who hears about an alert (US-20):
--   Watch  -> family + admins (in-app, push, WhatsApp for family)
--   Urgent -> doctors + admins + family (in-app, push, SMS; WhatsApp for family)
create or replace function public.fan_out_alert() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cname text;
  r record;
  title text;
begin
  select full_name into cname from public.clients where id = new.client_id;
  title := cname || ': ' || new.title;

  for r in select id from public.profiles where role = 'admin' and is_active loop
    perform public.queue_notification(r.id,
      case when new.severity = 'urgent' then array['in_app', 'push', 'sms']::public.notify_channel[]
           else array['in_app', 'push']::public.notify_channel[] end,
      title, coalesce(new.details, ''), new.client_id, new.id, null, '/admin/alerts/' || new.id);
  end loop;

  -- Low-stock and missed-visit alerts are operational: admin first, family gets low-stock only.
  if new.kind <> 'missed_visit' then
    for r in select f.family_member_id as id from public.family_links f
              join public.profiles p on p.id = f.family_member_id and p.is_active
             where f.client_id = new.client_id loop
      perform public.queue_notification(r.id,
        case when new.severity = 'urgent' then array['in_app', 'push', 'sms', 'whatsapp']::public.notify_channel[]
             else array['in_app', 'push', 'whatsapp']::public.notify_channel[] end,
        title, coalesce(new.details, ''), new.client_id, new.id, null, '/family/alerts/' || new.id);
    end loop;
  end if;

  if new.severity = 'urgent' then
    for r in select d.doctor_id as id from public.client_doctors d
              join public.profiles p on p.id = d.doctor_id and p.is_active
             where d.client_id = new.client_id loop
      perform public.queue_notification(r.id, array['in_app', 'push', 'sms']::public.notify_channel[],
        title, coalesce(new.details, ''), new.client_id, new.id, null, '/doctor/alerts/' || new.id);
    end loop;
  end if;
  return new;
end $$;

create trigger alerts_fan_out after insert on public.alerts
  for each row execute function public.fan_out_alert();

-- ---------------------------------------------------------------------------
-- Escalation (US-20): an Urgent alert nobody acknowledged in 15 minutes rings the owner.
-- Run every minute or two from pg_cron.
-- ---------------------------------------------------------------------------
create or replace function public.escalate_alerts() returns int
language plpgsql security definer set search_path = public as $$
declare
  a record;
  r record;
  n int := 0;
begin
  for a in
    update public.alerts set escalated_at = now()
     where severity = 'urgent' and status = 'open' and escalated_at is null
       and raised_at < now() - interval '15 minutes'
    returning id, client_id, title
  loop
    for r in select id from public.profiles where role = 'admin' and is_active loop
      perform public.queue_notification(r.id, array['call', 'sms']::public.notify_channel[],
        'ESCALATED: ' || (select full_name from public.clients where id = a.client_id) || ': ' || a.title,
        'No one has acknowledged this urgent alert for 15 minutes.', a.client_id, a.id, null, '/admin/alerts/' || a.id);
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------------
-- Emergency button (US-21)
-- ---------------------------------------------------------------------------
create or replace function public.raise_emergency(p_client uuid, p_lat double precision default null,
                                                  p_lng double precision default null, p_note text default null)
returns public.alerts language plpgsql security definer set search_path = public as $$
declare
  a public.alerts;
  v uuid;
begin
  if not public.is_care_team_of(p_client) then raise exception 'not allowed'; end if;
  select id into v from public.visits
   where client_id = p_client and nurse_id = auth.uid() and status = 'in_progress'
   order by check_in_at desc limit 1;
  insert into public.alerts (client_id, visit_id, kind, severity, title, details, latitude, longitude, raised_by)
  values (p_client, v, 'emergency', 'urgent', 'EMERGENCY raised by nurse',
          coalesce(nullif(p_note, ''), 'Nurse pressed the emergency button.')
            || case when p_lat is not null then ' Location: https://maps.google.com/?q=' || p_lat || ',' || p_lng else '' end,
          p_lat, p_lng, auth.uid())
  returning * into a;
  return a;
end $$;

-- ---------------------------------------------------------------------------
-- Handle an alert (US-22, US-28): admin or the client's doctor.
-- ---------------------------------------------------------------------------
create or replace function public.handle_alert(p_alert uuid, p_outcome text, p_advice text default null,
                                               p_prescription_change text default null)
returns public.alerts language plpgsql security definer set search_path = public as $$
declare
  a public.alerts;
begin
  select * into a from public.alerts where id = p_alert;
  if a.id is null or not (public.is_admin() or public.is_doctor_of(a.client_id)) then raise exception 'not allowed'; end if;
  if coalesce(trim(p_outcome), '') = '' then raise exception 'outcome is required'; end if;
  if coalesce(trim(p_advice), '') <> '' then
    insert into public.doctor_notes (client_id, alert_id, doctor_id, advice, prescription_change)
    values (a.client_id, a.id, auth.uid(), trim(p_advice), nullif(trim(coalesce(p_prescription_change, '')), ''));
  end if;
  update public.alerts set
    status = 'handled', handled_by = auth.uid(), handled_at = now(), outcome = trim(p_outcome),
    acknowledged_by = coalesce(acknowledged_by, auth.uid()), acknowledged_at = coalesce(acknowledged_at, now())
  where id = p_alert returning * into a;

  -- Tell the family and the nurse what happened.
  perform public.queue_notification(f.family_member_id, array['in_app', 'push']::public.notify_channel[],
          'Update: ' || a.title, a.outcome, a.client_id, a.id, null, '/family/alerts/' || a.id)
     from public.family_links f where f.client_id = a.client_id;
  if a.raised_by is not null and a.raised_by <> auth.uid() then
    perform public.queue_notification(a.raised_by, array['in_app', 'push']::public.notify_channel[],
            'Handled: ' || a.title, a.outcome || coalesce(' Advice: ' || p_advice, ''), a.client_id, a.id, null, null);
  end if;
  return a;
end $$;

-- ---------------------------------------------------------------------------
-- Messages (US-26): family <-> care team, per client.
-- ---------------------------------------------------------------------------
create or replace function public.fan_out_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender public.profiles;
  cname text;
  r record;
begin
  select * into sender from public.profiles where id = new.sender_id;
  select full_name into cname from public.clients where id = new.client_id;
  if sender.role = 'family' then
    for r in select id from public.profiles where role = 'admin' and is_active loop
      perform public.queue_notification(r.id, array['in_app', 'push']::public.notify_channel[],
        'Message from ' || coalesce(nullif(sender.full_name, ''), 'family') || ' about ' || cname,
        left(new.body, 200), new.client_id, null, new.id, '/admin/messages?client=' || new.client_id);
    end loop;
  else
    for r in select f.family_member_id as id from public.family_links f where f.client_id = new.client_id loop
      perform public.queue_notification(r.id, array['in_app', 'push', 'whatsapp']::public.notify_channel[],
        'Reply from the care team about ' || cname, left(new.body, 200), new.client_id, null, new.id, '/family/messages');
    end loop;
  end if;
  return new;
end $$;

create trigger messages_fan_out after insert on public.messages
  for each row execute function public.fan_out_message();

-- Family can't send on behalf of staff, and staff messages mark the thread read.
create or replace function public.mark_messages_read(p_client uuid) returns void
language sql security definer set search_path = public as $$
  update public.messages set read_by_admin_at = now()
   where client_id = p_client and read_by_admin_at is null and public.is_admin()
$$;

-- ---------------------------------------------------------------------------
-- Notification delivery bookkeeping for the edge function (service role only).
-- ---------------------------------------------------------------------------
create or replace view public.pending_notifications with (security_invoker = true) as
  select n.*, p.phone, p.email, p.full_name as recipient_name, p.timezone
    from public.notifications n join public.profiles p on p.id = n.recipient_id
   where n.status = 'pending' and n.attempts < 5;
revoke all on public.pending_notifications from anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    perform cron.schedule('escalate-alerts', '* * * * *', 'select public.escalate_alerts()');
  end if;
end $$;

-- ===== 20261130000007_reports_and_billing.sql =====
-- Milestone 4: monthly reports, invoices, payment reminders. Stories US-29, US-30, US-31.

-- ---------------------------------------------------------------------------
-- Monthly report (US-29). Builds (or rebuilds while still draft) the summary for one client.
-- p_month is any date in the month; times are grouped by IST month.
-- ---------------------------------------------------------------------------
create or replace function public.build_monthly_report(p_client uuid, p_month date)
returns public.monthly_reports language plpgsql security definer set search_path = public as $$
declare
  m_start date := date_trunc('month', p_month)::date;
  m_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  t_from timestamptz := m_start::timestamp at time zone 'Asia/Kolkata';
  t_to timestamptz := m_end::timestamp at time zone 'Asia/Kolkata';
  s jsonb;
  r public.monthly_reports;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;

  select jsonb_build_object(
    'month', to_char(m_start, 'YYYY-MM'),
    'visits', (select jsonb_build_object(
        'planned', count(*) filter (where status <> 'cancelled'),
        'completed', count(*) filter (where status = 'completed'),
        'missed', count(*) filter (where status = 'missed'),
        'extra', count(*) filter (where is_extra and status = 'completed'),
        'avg_minutes', round(avg(extract(epoch from (check_out_at - check_in_at)) / 60) filter (where status = 'completed'))::int)
      from public.visits where client_id = p_client and scheduled_at >= t_from and scheduled_at < t_to),
    'adherence', (select jsonb_build_object(
        'taken', count(*) filter (where mc.status = 'taken'),
        'missed', count(*) filter (where mc.status = 'missed'),
        'refused', count(*) filter (where mc.status = 'refused'),
        'percent', case when count(*) > 0 then round(100.0 * count(*) filter (where mc.status = 'taken') / count(*)) end)
      from public.medicine_checks mc join public.visits v on v.id = mc.visit_id
      where mc.client_id = p_client and v.scheduled_at >= t_from and v.scheduled_at < t_to),
    'adherence_by_medicine', coalesce((select jsonb_agg(x order by x ->> 'name') from (
        select jsonb_build_object('name', m.name,
          'percent', round(100.0 * count(*) filter (where mc.status = 'taken') / count(*))) as x
          from public.medicine_checks mc join public.medicines m on m.id = mc.medicine_id
          join public.visits v on v.id = mc.visit_id
         where mc.client_id = p_client and v.scheduled_at >= t_from and v.scheduled_at < t_to
         group by m.name) q), '[]'::jsonb),
    'vitals', (select jsonb_build_object(
        'readings', count(*),
        'bp_systolic', jsonb_build_object('avg', round(avg(bp_systolic)), 'min', min(bp_systolic), 'max', max(bp_systolic)),
        'bp_diastolic', jsonb_build_object('avg', round(avg(bp_diastolic)), 'min', min(bp_diastolic), 'max', max(bp_diastolic)),
        'pulse', jsonb_build_object('avg', round(avg(pulse)), 'min', min(pulse), 'max', max(pulse)),
        'spo2', jsonb_build_object('avg', round(avg(spo2)), 'min', min(spo2), 'max', max(spo2)),
        'blood_sugar', jsonb_build_object('avg', round(avg(blood_sugar)), 'min', min(blood_sugar), 'max', max(blood_sugar)),
        'weight_kg', jsonb_build_object('first', (array_agg(weight_kg order by recorded_at) filter (where weight_kg is not null))[1],
                                        'last', (array_agg(weight_kg order by recorded_at desc) filter (where weight_kg is not null))[1]),
        'out_of_range', count(*) filter (where cardinality(out_of_range) > 0))
      from public.vitals where client_id = p_client and recorded_at >= t_from and recorded_at < t_to),
    'alerts', coalesce((select jsonb_agg(jsonb_build_object('raised_at', raised_at, 'title', title, 'severity', severity,
                          'status', status, 'outcome', outcome) order by raised_at)
      from public.alerts where client_id = p_client and kind <> 'missed_visit' and raised_at >= t_from and raised_at < t_to), '[]'::jsonb),
    'doctor_notes', coalesce((select jsonb_agg(jsonb_build_object('at', dn.created_at, 'doctor', p.full_name,
                          'advice', dn.advice, 'prescription_change', dn.prescription_change) order by dn.created_at)
      from public.doctor_notes dn left join public.profiles p on p.id = dn.doctor_id
      where dn.client_id = p_client and dn.created_at >= t_from and dn.created_at < t_to), '[]'::jsonb),
    'nurse_summaries', coalesce((select jsonb_agg(jsonb_build_object('at', check_in_at, 'summary', nurse_summary) order by check_in_at)
      from public.visits where client_id = p_client and status = 'completed' and nullif(nurse_summary, '') is not null
        and scheduled_at >= t_from and scheduled_at < t_to), '[]'::jsonb)
  ) into s;

  insert into public.monthly_reports (client_id, month, summary)
  values (p_client, m_start, s)
  on conflict (client_id, month) do update set summary = excluded.summary
    where public.monthly_reports.status = 'draft'
  returning * into r;
  if r.id is null then select * into r from public.monthly_reports where client_id = p_client and month = m_start; end if;
  return r;
end $$;

-- Admin approves and sends; the family is notified (US-29).
create or replace function public.send_monthly_report(p_report uuid, p_nurse_summary text default null)
returns public.monthly_reports language plpgsql security definer set search_path = public as $$
declare
  r public.monthly_reports;
  cname text;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.monthly_reports set
    nurse_summary = coalesce(nullif(trim(p_nurse_summary), ''), nurse_summary),
    status = 'sent', approved_by = auth.uid(), approved_at = coalesce(approved_at, now()), sent_at = now()
  where id = p_report returning * into r;
  if r.id is null then raise exception 'report not found'; end if;
  select full_name into cname from public.clients where id = r.client_id;
  perform public.queue_notification(f.family_member_id, array['in_app', 'push', 'whatsapp']::public.notify_channel[],
          'Monthly care report for ' || cname || ' (' || to_char(r.month, 'Mon YYYY') || ')',
          'The report is ready to view.', r.client_id, null, null, '/family/reports/' || r.id)
     from public.family_links f where f.client_id = r.client_id;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Invoices (US-30)
-- ---------------------------------------------------------------------------
create sequence if not exists public.invoice_seq;

-- Raise this month's invoice for a client: plan fee + extra visits done last month, plus GST.
-- p_month is the billing month (any date in it). Idempotent while draft.
create or replace function public.build_invoice(p_client uuid, p_month date)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  m_start date := date_trunc('month', p_month)::date;
  prev_from timestamptz := (m_start - interval '1 month')::timestamp at time zone 'Asia/Kolkata';
  prev_to timestamptz := m_start::timestamp at time zone 'Asia/Kolkata';
  extras int;
  inv public.invoices;
  sub numeric;
  payer uuid;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.plan_id is null then return null; end if;
  select * into p from public.plans where id = c.plan_id;
  select family_member_id into payer from public.family_links where client_id = p_client and is_billing_contact limit 1;

  select * into inv from public.invoices where client_id = p_client and period_month = m_start;
  if inv.id is not null and inv.status <> 'draft' then return inv; end if;
  if inv.id is null then
    insert into public.invoices (number, client_id, billed_to, period_month, due_on)
    values ('INV-' || to_char(m_start, 'YYMM') || '-' || lpad(nextval('public.invoice_seq')::text, 4, '0'),
            p_client, payer, m_start, m_start + 7)
    returning * into inv;
  end if;

  delete from public.invoice_lines where invoice_id = inv.id;
  insert into public.invoice_lines (invoice_id, description, quantity, unit_price_inr)
  values (inv.id, p.name || ' (' || to_char(m_start, 'Mon YYYY') || ')', 1, p.monthly_price_inr);

  select count(*) into extras from public.visits
   where client_id = p_client and is_extra and status = 'completed' and scheduled_at >= prev_from and scheduled_at < prev_to;
  if extras > 0 and p.extra_visit_price_inr > 0 then
    insert into public.invoice_lines (invoice_id, description, quantity, unit_price_inr)
    values (inv.id, 'Extra visits in ' || to_char(m_start - interval '1 month', 'Mon YYYY'), extras, p.extra_visit_price_inr);
  end if;

  select coalesce(sum(amount_inr), 0) into sub from public.invoice_lines where invoice_id = inv.id;
  update public.invoices set subtotal_inr = sub, gst_inr = round(sub * p.gst_percent / 100, 2),
         total_inr = sub + round(sub * p.gst_percent / 100, 2), billed_to = payer
   where id = inv.id returning * into inv;
  return inv;
end $$;

-- Mark an invoice sent (after the payment link is created) and tell the billing contact.
create or replace function public.mark_invoice_sent(p_invoice uuid, p_link_id text default null, p_link_url text default null)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.invoices set status = 'sent',
         razorpay_payment_link_id = coalesce(p_link_id, razorpay_payment_link_id),
         razorpay_payment_link_url = coalesce(p_link_url, razorpay_payment_link_url)
   where id = p_invoice and status in ('draft', 'sent') returning * into inv;
  if inv.id is null then raise exception 'invoice not found or already paid'; end if;
  if inv.billed_to is not null then
    perform public.queue_notification(inv.billed_to, array['in_app', 'whatsapp']::public.notify_channel[],
      'Invoice ' || inv.number || ': ₹' || to_char(inv.total_inr, 'FM99,99,999.00'),
      'Due ' || to_char(inv.due_on, 'DD Mon') || '. ' || coalesce('Pay here: ' || inv.razorpay_payment_link_url, 'Open the portal to pay.'),
      inv.client_id, null, null, '/family/invoices');
  end if;
  return inv;
end $$;

-- Payment confirmed (Razorpay webhook, server side) or recorded by admin.
create or replace function public.mark_invoice_paid(p_invoice uuid, p_paid_at timestamptz default now())
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  update public.invoices set status = 'paid', paid_at = coalesce(paid_at, p_paid_at)
   where id = p_invoice and status in ('sent', 'overdue', 'draft') returning * into inv;
  if inv.id is null then select * into inv from public.invoices where id = p_invoice; end if;
  return inv;
end $$;

-- Reminders on day 5 and day 10 after sending (counted from the 1st), overdue after the due date.
-- Run daily.
create or replace function public.invoice_reminders(p_today date default (now() at time zone 'Asia/Kolkata')::date)
returns int language plpgsql security definer set search_path = public as $$
declare
  inv record;
  n int := 0;
  day int;
begin
  update public.invoices set status = 'overdue' where status = 'sent' and due_on < p_today;
  for inv in select * from public.invoices where status in ('sent', 'overdue') and billed_to is not null loop
    day := p_today - inv.period_month + 1;
    if (day >= 5 and inv.reminders_sent = 0) or (day >= 10 and inv.reminders_sent = 1) then
      perform public.queue_notification(inv.billed_to, array['in_app', 'whatsapp', 'sms']::public.notify_channel[],
        'Reminder: invoice ' || inv.number || ' is unpaid',
        '₹' || to_char(inv.total_inr, 'FM99,99,999.00') || ' was due ' || to_char(inv.due_on, 'DD Mon') || '. '
          || coalesce('Pay here: ' || inv.razorpay_payment_link_url, 'Open the portal to pay.'),
        inv.client_id, null, null, '/family/invoices');
      update public.invoices set reminders_sent = reminders_sent + 1 where id = inv.id;
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

-- 1st of the month: reports for last month and invoices for this month, for every active client.
create or replace function public.run_month_start(p_today date default (now() at time zone 'Asia/Kolkata')::date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cid uuid;
  reports int := 0;
  invoices int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  for cid in select id from public.clients where status in ('active', 'paused') loop
    perform public.build_monthly_report(cid, (date_trunc('month', p_today) - interval '1 day')::date);
    reports := reports + 1;
    if (select status from public.clients where id = cid) = 'active' and (public.build_invoice(cid, p_today)).id is not null then
      invoices := invoices + 1;
    end if;
  end loop;
  return jsonb_build_object('reports', reports, 'invoices', invoices);
end $$;

-- ---------------------------------------------------------------------------
-- Owner dashboard (US-31)
-- ---------------------------------------------------------------------------
create or replace function public.owner_dashboard()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  d0 timestamptz := ((now() at time zone 'Asia/Kolkata')::date)::timestamp at time zone 'Asia/Kolkata';
  d1 timestamptz := d0 + interval '1 day';
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'today', (select jsonb_build_object(
        'total', count(*), 'completed', count(*) filter (where status = 'completed'),
        'in_progress', count(*) filter (where status = 'in_progress'),
        'late', count(*) filter (where status = 'scheduled' and scheduled_at < now() - interval '60 minutes'),
        'upcoming', count(*) filter (where status = 'scheduled' and scheduled_at >= now() - interval '60 minutes'))
      from public.visits where scheduled_at >= d0 and scheduled_at < d1 and status <> 'cancelled'),
    'missed_7d', (select count(*) from public.visits where status = 'missed' and scheduled_at >= d0 - interval '7 days'),
    'alerts', (select jsonb_build_object(
        'urgent_open', count(*) filter (where severity = 'urgent' and status <> 'handled'),
        'open', count(*) filter (where status <> 'handled'),
        'escalated_open', count(*) filter (where escalated_at is not null and status <> 'handled'))
      from public.alerts),
    'invoices', (select jsonb_build_object(
        'overdue_count', count(*) filter (where status = 'overdue'),
        'overdue_inr', coalesce(sum(total_inr) filter (where status = 'overdue'), 0),
        'unpaid_inr', coalesce(sum(total_inr) filter (where status in ('sent', 'overdue')), 0),
        'paid_this_month_inr', coalesce(sum(total_inr) filter (where status = 'paid' and paid_at >= date_trunc('month', d0)), 0))
      from public.invoices),
    'clients', (select jsonb_build_object('active', count(*) filter (where status = 'active'),
                                          'draft', count(*) filter (where status = 'draft'))
      from public.clients),
    'nurses', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.nurse_id, 'name', l.full_name, 'active_clients', l.active_clients, 'cap', l.max_active_clients,
        'today_total', (select count(*) from public.visits v where v.nurse_id = l.nurse_id and v.scheduled_at >= d0 and v.scheduled_at < d1 and v.status <> 'cancelled'),
        'today_done', (select count(*) from public.visits v where v.nurse_id = l.nurse_id and v.scheduled_at >= d0 and v.scheduled_at < d1 and v.status = 'completed'))
        order by l.full_name)
      from public.nurse_load l join public.profiles p on p.id = l.nurse_id and p.is_active), '[]'::jsonb),
    'unread_messages', (select count(*) from public.messages m join public.profiles p on p.id = m.sender_id
                         where m.read_by_admin_at is null and p.role = 'family')
  );
end $$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    -- 06:00 IST on the 1st = 00:30 UTC.
    perform cron.schedule('month-start', '30 0 1 * *', 'select public.run_month_start()');
    -- 09:00 IST daily = 03:30 UTC.
    perform cron.schedule('invoice-reminders', '30 3 * * *', 'select public.invoice_reminders()');
  end if;
end $$;

-- ===== 20261130000008_fasting_sugar.sql =====
-- Fasting blood sugar is judged on a tighter range than a random reading (found in end-to-end
-- testing: a fasting 182 mg/dL raised no flag). PLACEHOLDER range for the doctor to confirm.
-- Kept identical to FASTING_SUGAR_RANGE in packages/shared/src/vitals.ts.
create or replace function public.fasting_sugar_range() returns jsonb
language sql immutable as $$
  select '{"min": 70, "max": 130, "urgentMin": 60, "urgentMax": 300}'::jsonb
$$;

create or replace function public.evaluate_vitals(p_reading jsonb, p_custom jsonb default null)
returns table (key text, value numeric, severity public.alert_severity, direction text)
language plpgsql immutable as $$
declare
  k text;
  r jsonb;
  v numeric;
begin
  for k, r in select * from jsonb_each(public.default_vital_ranges()) loop
    if k = 'blood_sugar' and coalesce((p_reading ->> 'blood_sugar_fasting')::boolean, false) then
      r := public.fasting_sugar_range();
    else
      r := r || coalesce(p_custom -> k, '{}'::jsonb);
    end if;
    if p_reading ? k and jsonb_typeof(p_reading -> k) = 'number' then
      v := (p_reading ->> k)::numeric;
      key := k; value := v;
      if r ? 'urgentMin' and v < (r ->> 'urgentMin')::numeric then severity := 'urgent'; direction := 'low'; return next;
      elsif r ? 'urgentMax' and v > (r ->> 'urgentMax')::numeric then severity := 'urgent'; direction := 'high'; return next;
      elsif r ? 'min' and v < (r ->> 'min')::numeric then severity := 'watch'; direction := 'low'; return next;
      elsif r ? 'max' and v > (r ->> 'max')::numeric then severity := 'watch'; direction := 'high'; return next;
      end if;
    end if;
  end loop;
end $$;

-- ===== 20261130000009_family_timezone.sql =====
-- New accounts start in a time zone guessed from the phone's country code, so a son in Dubai
-- sees Dubai times without visiting Settings (found in end-to-end testing). Countries that span
-- several zones (US, Canada) keep India time until the person picks theirs in Settings.
create or replace function public.timezone_for_phone(p_phone text) returns text
language sql immutable as $$
  select case
    when d like '91%'  then 'Asia/Kolkata'
    when d like '971%' then 'Asia/Dubai'
    when d like '966%' then 'Asia/Riyadh'
    when d like '974%' then 'Asia/Qatar'
    when d like '965%' then 'Asia/Kuwait'
    when d like '968%' then 'Asia/Muscat'
    when d like '973%' then 'Asia/Bahrain'
    when d like '65%'  then 'Asia/Singapore'
    when d like '44%'  then 'Europe/London'
    when d like '353%' then 'Europe/Dublin'
    when d like '49%'  then 'Europe/Berlin'
    when d like '64%'  then 'Pacific/Auckland'
    else null end
  from (select regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') as d) x
$$;

create or replace function public.guess_profile_timezone() returns trigger
language plpgsql as $$
begin
  if new.timezone = 'Asia/Kolkata' then
    new.timezone := coalesce(public.timezone_for_phone(new.phone), new.timezone);
  end if;
  return new;
end $$;

create trigger profiles_guess_timezone before insert on public.profiles
  for each row execute function public.guess_profile_timezone();

-- ===== 20261130000010_ensure_profile.sql =====
-- A person who signed in before the database was set up (or before a reset) has a login but no
-- profile, and was sent back to the sign-in page in a loop. ensure_profile() creates the missing
-- profile on the next sign-in, with the same invitation matching as handle_new_user().

create or replace function public.create_profile_for(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  u auth.users;
  inv public.invitations;
begin
  if exists (select 1 from public.profiles where id = p_user) then return; end if;
  select * into u from auth.users where id = p_user;
  if u.id is null then return; end if;

  select * into inv from public.invitations i
   where i.status = 'pending' and i.expires_at > now()
     and ((u.phone is not null and u.phone <> '' and public.normalize_phone(i.phone) = public.normalize_phone(u.phone))
       or (u.email is not null and u.email <> '' and lower(i.email) = lower(u.email)))
   order by i.created_at desc limit 1;

  insert into public.profiles (id, role, full_name, phone, email)
  values (u.id, coalesce(inv.role, 'family'), coalesce(inv.full_name, ''),
          coalesce(nullif(u.phone, ''), inv.phone), coalesce(nullif(u.email, ''), inv.email))
  on conflict (id) do nothing;

  if inv.id is not null then
    update public.invitations set status = 'accepted', accepted_by = u.id, accepted_at = now() where id = inv.id;
    if inv.role = 'family' and inv.client_id is not null then
      insert into public.family_links (client_id, family_member_id, is_billing_contact)
      values (inv.client_id, u.id, inv.is_billing_contact) on conflict do nothing;
    end if;
  end if;
end $$;
revoke all on function public.create_profile_for(uuid) from public, anon, authenticated;

-- Called by the app right after sign-in when the profile is missing.
create or replace function public.ensure_profile() returns void
language sql security definer set search_path = public as $$
  select public.create_profile_for(auth.uid()) where auth.uid() is not null
$$;
revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated;

-- Fix anyone already stuck.
select public.create_profile_for(u.id) from auth.users u
 where not exists (select 1 from public.profiles p where p.id = u.id);

-- ===== 20261130000011_table_grants.sql =====
-- New Supabase projects no longer give the API roles access to tables created in SQL.
-- Without this, every signed-in page fails with "permission denied for table profiles" and the
-- app sends people back to the sign-in page. Row level security still decides which rows anyone sees.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated, service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;

-- Keep the column limits set by earlier migrations.
revoke update on public.profiles from authenticated, anon;
grant update (full_name, email, timezone) on public.profiles to authenticated;
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
revoke all on public.pending_notifications from anon, authenticated;


-- ===== 20261130000012_admin_profile_name.sql =====
-- Lets the admin fill in the name of someone who signed in before they were invited
-- (their account was created without a name).
create or replace function public.admin_set_profile_name(p_id uuid, p_full_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.profiles set full_name = left(trim(p_full_name), 120) where id = p_id and trim(p_full_name) <> '';
end $$;
revoke all on function public.admin_set_profile_name(uuid, text) from public, anon;
grant execute on function public.admin_set_profile_name(uuid, text) to authenticated;


-- ===== 20261130000013_resume_after_pause.sql =====
-- Re-activating a paused client scheduled no visits: the visits cancelled by the pause still
-- "took" those days. Days whose visit was cancelled because the client was paused/ended are free again.
create or replace function public.generate_visits(p_client uuid, p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  days int[];
  d date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  created int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.id is null or c.status <> 'active' or c.plan_id is null then return 0; end if;
  select * into p from public.plans where id = c.plan_id;
  days := case when cardinality(c.preferred_days) > 0 then c.preferred_days
               else public.default_visit_days(p.visits_per_week) end;

  for d in select generate_series(today + 1, today + p_weeks * 7, interval '1 day')::date loop
    if extract(isodow from d)::int = any (days)
       and not exists (select 1 from public.visits v
                        where v.client_id = c.id and not v.is_extra
                          and (v.scheduled_at at time zone 'Asia/Kolkata')::date = d
                          and not (v.status = 'cancelled' and v.cancelled_reason like 'Client %')) then
      insert into public.visits (client_id, nurse_id, scheduled_at)
      values (c.id, c.primary_nurse_id, (d + c.preferred_time) at time zone 'Asia/Kolkata');
      created := created + 1;
    end if;
  end loop;
  return created;
end $$;


-- ===== seed.sql (plans) =====
-- Starter data for a fresh project. Safe to run more than once.
insert into public.plans (name, visits_per_week, monthly_price_inr, extra_visit_price_inr)
select * from (values
  ('Basic: 1 visit a week', 1, 4999.00, 900.00),
  ('Standard: 2 visits a week', 2, 7999.00, 900.00),
  ('Plus: 3 visits a week', 3, 10999.00, 900.00)
) as v(name, visits_per_week, monthly_price_inr, extra_visit_price_inr)
where not exists (select 1 from public.plans);

-- First admin: replace the phone number below with the owner's mobile, then sign in with it.
-- insert into public.invitations (role, full_name, phone) values ('admin', 'Owner', '+919800000000');

-- ===== First admin: CHANGE the mobile number and email below to your own before running =====
-- You can then sign in with either. Email sign-in works straight away; phone OTP needs an SMS provider.
insert into public.invitations (role, full_name, phone, email) values ('admin', 'Erickson', '+91XXXXXXXXXX', 'you@example.com');

select 'Setup finished. ZELFX Nursly is ready.' as result;

-- ZELFX Nursly: database update 3 (1 Dec 2026). Safe to run more than once. Deletes nothing.
-- Adds lab results (report uploads with key values) and family questions that the nurse answers.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.

-- Lab results can raise alerts. Added in its own migration: a new enum value can only be used
-- after the transaction that adds it has committed.
alter type public.alert_kind add value if not exists 'lab_result';

-- Lab results with report uploads, and family questions about a visit or a result that the
-- assigned nurse and the admin answer in the client's message thread.

-- ---------------------------------------------------------------------------
-- Lab results
-- ---------------------------------------------------------------------------
create table if not exists public.lab_results (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  visit_id uuid references public.visits (id) on delete set null,
  title text not null check (length(trim(title)) between 1 and 200),   -- e.g. "Blood test", "Kidney function"
  lab_name text,
  tested_on date not null,
  notes text,
  abnormal_count int not null default 0,
  uploaded_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  client_ref text unique                                                -- makes nurse-app resends safe
);
create index if not exists lab_results_client_date on public.lab_results (client_id, tested_on desc);

create table if not exists public.lab_result_files (
  id uuid primary key default gen_random_uuid(),
  lab_result_id uuid not null references public.lab_results (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  storage_path text not null unique,
  file_name text,
  mime_type text,
  created_at timestamptz not null default now()
);

create table if not exists public.lab_result_values (
  id uuid primary key default gen_random_uuid(),
  lab_result_id uuid not null references public.lab_results (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  position int not null default 0,
  test_key text,
  test_name text not null,
  value numeric not null,
  unit text,
  ref_min numeric,
  ref_max numeric,
  flag text not null default 'normal' check (flag in ('normal', 'low', 'high')),
  severity public.alert_severity
);
create index if not exists lab_result_values_result on public.lab_result_values (lab_result_id, position);

alter table public.lab_results enable row level security;
alter table public.lab_result_files enable row level security;
alter table public.lab_result_values enable row level security;

-- Everyone who can see the client can read; writes go through save_lab_result(); admin can delete.
drop policy if exists lab_results_select on public.lab_results;
create policy lab_results_select on public.lab_results for select using (public.can_see_client(client_id));
drop policy if exists lab_results_delete on public.lab_results;
create policy lab_results_delete on public.lab_results for delete using (public.is_admin());
drop policy if exists lab_result_files_select on public.lab_result_files;
create policy lab_result_files_select on public.lab_result_files for select using (public.can_see_client(client_id));
drop policy if exists lab_result_values_select on public.lab_result_values;
create policy lab_result_values_select on public.lab_result_values for select using (public.can_see_client(client_id));
grant select, delete on public.lab_results to authenticated;
grant select on public.lab_result_files, public.lab_result_values to authenticated;
revoke insert, update on public.lab_results from authenticated;
revoke insert, update, delete on public.lab_result_files, public.lab_result_values from authenticated;

drop trigger if exists lab_results_audit on public.lab_results;
create trigger lab_results_audit after insert or update or delete on public.lab_results
  for each row execute function public.audit_row();

-- Private bucket; paths start with the client id like the others.
insert into storage.buckets (id, name, public) values ('lab-reports', 'lab-reports', false)
on conflict (id) do nothing;
drop policy if exists lab_reports_read on storage.objects;
create policy lab_reports_read on storage.objects for select using (
  bucket_id = 'lab-reports' and public.can_see_client(public.path_client_id(name)));
drop policy if exists lab_reports_insert on storage.objects;
create policy lab_reports_insert on storage.objects for insert with check (
  bucket_id = 'lab-reports' and public.is_care_team_of(public.path_client_id(name)));
drop policy if exists lab_reports_delete on storage.objects;
create policy lab_reports_delete on storage.objects for delete using (
  bucket_id = 'lab-reports' and public.is_admin());

-- PLACEHOLDER ranges for the doctor to confirm. Kept identical to LAB_TESTS in
-- packages/shared/src/labs.ts.
create or replace function public.lab_test_catalogue() returns jsonb
language sql immutable as $$
  select '{
    "hba1c": {"name": "HbA1c", "unit": "%", "min": 4, "max": 7, "urgentMax": 10},
    "fasting_glucose": {"name": "Fasting blood sugar", "unit": "mg/dL", "min": 70, "max": 110, "urgentMin": 60, "urgentMax": 300},
    "pp_glucose": {"name": "Post-meal blood sugar", "unit": "mg/dL", "min": 70, "max": 180, "urgentMin": 60, "urgentMax": 350},
    "hemoglobin": {"name": "Haemoglobin", "unit": "g/dL", "min": 11.5, "max": 16.5, "urgentMin": 7},
    "wbc": {"name": "White cell count", "unit": "x10³/µL", "min": 4, "max": 11, "urgentMin": 2, "urgentMax": 25},
    "platelets": {"name": "Platelets", "unit": "x10³/µL", "min": 150, "max": 450, "urgentMin": 50},
    "creatinine": {"name": "Creatinine", "unit": "mg/dL", "min": 0.6, "max": 1.3, "urgentMax": 4},
    "urea": {"name": "Urea", "unit": "mg/dL", "min": 15, "max": 45, "urgentMax": 150},
    "sodium": {"name": "Sodium", "unit": "mmol/L", "min": 135, "max": 145, "urgentMin": 125, "urgentMax": 155},
    "potassium": {"name": "Potassium", "unit": "mmol/L", "min": 3.5, "max": 5.1, "urgentMin": 3, "urgentMax": 6},
    "total_cholesterol": {"name": "Total cholesterol", "unit": "mg/dL", "max": 200},
    "ldl": {"name": "LDL cholesterol", "unit": "mg/dL", "max": 130},
    "hdl": {"name": "HDL cholesterol", "unit": "mg/dL", "min": 40},
    "triglycerides": {"name": "Triglycerides", "unit": "mg/dL", "max": 150},
    "tsh": {"name": "TSH (thyroid)", "unit": "mIU/L", "min": 0.4, "max": 4.5},
    "vitamin_d": {"name": "Vitamin D", "unit": "ng/mL", "min": 30, "max": 100},
    "vitamin_b12": {"name": "Vitamin B12", "unit": "pg/mL", "min": 200, "max": 900}
  }'::jsonb
$$;

-- Mirrors evaluateLabValue() in packages/shared/src/labs.ts.
create or replace function public.evaluate_lab_value(p_key text, p_value numeric, p_ref_min numeric, p_ref_max numeric,
  out flag text, out severity public.alert_severity)
language plpgsql immutable as $$
declare
  t jsonb := public.lab_test_catalogue() -> p_key;
  lo numeric := coalesce(p_ref_min, (t ->> 'min')::numeric);
  hi numeric := coalesce(p_ref_max, (t ->> 'max')::numeric);
begin
  flag := 'normal'; severity := null;
  if t ? 'urgentMin' and p_value < (t ->> 'urgentMin')::numeric then flag := 'low'; severity := 'urgent';
  elsif t ? 'urgentMax' and p_value > (t ->> 'urgentMax')::numeric then flag := 'high'; severity := 'urgent';
  elsif lo is not null and p_value < lo then flag := 'low'; severity := 'watch';
  elsif hi is not null and p_value > hi then flag := 'high'; severity := 'watch';
  end if;
end $$;

-- Save a lab result with its files and key values (nurse app, admin and doctor web).
-- p: {ref?, client_id, visit_id?, title, lab_name?, tested_on, notes?,
--     files: [{path, name?, mime?}], values: [{key?, name?, value, unit?, ref_min?, ref_max?}]}
-- Files must already be uploaded to the lab-reports bucket under "<client_id>/".
-- Sending the same ref again returns the saved result unchanged.
create or replace function public.save_lab_result(p jsonb)
returns public.lab_results language plpgsql security definer set search_path = public as $$
declare
  cid uuid := (p ->> 'client_id')::uuid;
  vid uuid := nullif(p ->> 'visit_id', '')::uuid;
  r public.lab_results;
  f jsonb;
  v jsonb;
  t jsonb;
  ev record;
  i int := 0;
  n_abn int := 0;
  worst public.alert_severity;
  details text := '';
begin
  if cid is null or not public.is_care_team_of(cid) then raise exception 'not allowed'; end if;
  if nullif(p ->> 'ref', '') is not null then
    select * into r from public.lab_results where client_ref = p ->> 'ref';
    if r.id is not null then
      if r.client_id <> cid then raise exception 'not allowed'; end if;
      return r;
    end if;
  end if;
  if vid is not null and not exists (select 1 from public.visits where id = vid and client_id = cid) then
    raise exception 'visit is for another client';
  end if;
  if coalesce(trim(p ->> 'title'), '') = '' then raise exception 'Give the result a title, for example Blood test.'; end if;
  if nullif(p ->> 'tested_on', '') is null then raise exception 'Enter the date the test was done.'; end if;
  if (p ->> 'tested_on')::date > (now() at time zone 'Asia/Kolkata')::date + 1 then raise exception 'The test date is in the future.'; end if;
  if jsonb_array_length(coalesce(p -> 'files', '[]')) = 0 and jsonb_array_length(coalesce(p -> 'values', '[]')) = 0 then
    raise exception 'Attach the report or enter at least one value.';
  end if;
  if jsonb_array_length(coalesce(p -> 'files', '[]')) > 5 then raise exception 'At most 5 files per result.'; end if;

  insert into public.lab_results (client_id, visit_id, title, lab_name, tested_on, notes, uploaded_by, client_ref)
  values (cid, vid, left(trim(p ->> 'title'), 200), nullif(trim(coalesce(p ->> 'lab_name', '')), ''), (p ->> 'tested_on')::date,
          nullif(trim(coalesce(p ->> 'notes', '')), ''), auth.uid(), nullif(p ->> 'ref', ''))
  returning * into r;

  for f in select * from jsonb_array_elements(coalesce(p -> 'files', '[]')) loop
    if public.path_client_id(f ->> 'path') is distinct from cid then raise exception 'file is not in this client''s folder'; end if;
    insert into public.lab_result_files (lab_result_id, client_id, storage_path, file_name, mime_type)
    values (r.id, cid, f ->> 'path', left(f ->> 'name', 200), f ->> 'mime');
  end loop;

  for v in select * from jsonb_array_elements(coalesce(p -> 'values', '[]')) loop
    if jsonb_typeof(v -> 'value') <> 'number' then raise exception 'Every value must be a number.'; end if;
    t := public.lab_test_catalogue() -> (v ->> 'key');
    select * into ev from public.evaluate_lab_value(v ->> 'key', (v ->> 'value')::numeric,
      (v ->> 'ref_min')::numeric, (v ->> 'ref_max')::numeric);
    insert into public.lab_result_values (lab_result_id, client_id, position, test_key, test_name, value, unit,
                                          ref_min, ref_max, flag, severity)
    values (r.id, cid, i, case when t is null then null else v ->> 'key' end,
            coalesce(nullif(trim(coalesce(v ->> 'name', '')), ''), t ->> 'name', 'Test'),
            (v ->> 'value')::numeric, coalesce(nullif(v ->> 'unit', ''), t ->> 'unit'),
            coalesce((v ->> 'ref_min')::numeric, (t ->> 'min')::numeric),
            coalesce((v ->> 'ref_max')::numeric, (t ->> 'max')::numeric), ev.flag, ev.severity);
    if ev.flag <> 'normal' then
      n_abn := n_abn + 1;
      details := details || case when details = '' then '' else ', ' end
        || coalesce(nullif(trim(coalesce(v ->> 'name', '')), ''), t ->> 'name', 'Test') || ' ' || (v ->> 'value')
        || coalesce(' ' || coalesce(nullif(v ->> 'unit', ''), t ->> 'unit'), '') || ' (' || ev.flag || ')';
      if ev.severity = 'urgent' then worst := 'urgent'; elsif worst is null then worst := 'watch'; end if;
    end if;
    i := i + 1;
  end loop;

  update public.lab_results set abnormal_count = n_abn where id = r.id returning * into r;

  if n_abn > 0 then
    insert into public.alerts (client_id, visit_id, kind, severity, title, details, raised_by)
    values (cid, vid, 'lab_result', worst, 'Lab result outside normal range: ' || r.title, details, auth.uid());
  end if;
  return r;
end $$;

-- ---------------------------------------------------------------------------
-- Questions about a visit or a lab result (US-26 extended)
-- ---------------------------------------------------------------------------
alter table public.messages
  add column if not exists visit_id uuid references public.visits (id) on delete set null,
  add column if not exists lab_result_id uuid references public.lab_results (id) on delete set null,
  add column if not exists read_by_nurse_at timestamptz;

-- A question can only point at a visit or result of the same client.
create or replace function public.check_message_topic() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.visit_id is not null and not exists (select 1 from public.visits where id = new.visit_id and client_id = new.client_id) then
    raise exception 'visit is for another client';
  end if;
  if new.lab_result_id is not null and not exists (select 1 from public.lab_results where id = new.lab_result_id and client_id = new.client_id) then
    raise exception 'lab result is for another client';
  end if;
  return new;
end $$;
drop trigger if exists messages_topic on public.messages;
create trigger messages_topic before insert on public.messages
  for each row execute function public.check_message_topic();

-- Family questions now reach the client's nurse as well as the admins.
create or replace function public.fan_out_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  sender public.profiles;
  cname text;
  nurse uuid;
  about text := '';
  r record;
begin
  select * into sender from public.profiles where id = new.sender_id;
  select full_name, primary_nurse_id into cname, nurse from public.clients where id = new.client_id;
  if new.lab_result_id is not null then
    select ' (about lab result: ' || title || ')' into about from public.lab_results where id = new.lab_result_id;
  elsif new.visit_id is not null then
    about := ' (about a visit)';
  end if;
  if sender.role = 'family' then
    for r in select id from public.profiles where role = 'admin' and is_active loop
      perform public.queue_notification(r.id, array['in_app', 'push']::public.notify_channel[],
        'Question from ' || coalesce(nullif(sender.full_name, ''), 'family') || ' about ' || cname || about,
        left(new.body, 200), new.client_id, null, new.id, '/admin/messages?client=' || new.client_id);
    end loop;
    if nurse is not null and exists (select 1 from public.profiles where id = nurse and is_active) then
      perform public.queue_notification(nurse, array['in_app', 'push']::public.notify_channel[],
        'Question from ' || coalesce(nullif(sender.full_name, ''), 'family') || ' about ' || cname || about,
        left(new.body, 200), new.client_id, null, new.id, '/nurse/messages?client=' || new.client_id);
    end if;
  else
    for r in select f.family_member_id as id from public.family_links f where f.client_id = new.client_id loop
      perform public.queue_notification(r.id, array['in_app', 'push', 'whatsapp']::public.notify_channel[],
        'Reply from the care team about ' || cname, left(new.body, 200), new.client_id, null, new.id,
        '/family/messages?client=' || new.client_id);
    end loop;
  end if;
  return new;
end $$;

-- Opening a thread marks it read for the admin or the client's nurse.
create or replace function public.mark_messages_read(p_client uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() then
    update public.messages set read_by_admin_at = now() where client_id = p_client and read_by_admin_at is null;
  elsif public.is_nurse_of(p_client) then
    update public.messages set read_by_nurse_at = now() where client_id = p_client and read_by_nurse_at is null;
  end if;
end $$;

-- Thread list for a nurse: their clients, last message, and unread family questions.
create or replace function public.nurse_message_threads()
returns table (client_id uuid, full_name text, last_at timestamptz, last_body text, unread int)
language sql stable security definer set search_path = public as $$
  select c.id, c.full_name, lm.created_at, lm.body,
         (select count(*)::int from public.messages m join public.profiles p on p.id = m.sender_id
           where m.client_id = c.id and p.role = 'family' and m.read_by_nurse_at is null)
    from public.clients c
    left join lateral (select created_at, body from public.messages m where m.client_id = c.id
                        order by created_at desc limit 1) lm on true
   where public.my_role() = 'nurse' and c.primary_nurse_id = auth.uid() and c.status <> 'ended'
   order by lm.created_at desc nulls last, c.full_name
$$;

-- ---------------------------------------------------------------------------
-- Monthly report now lists the month's lab results (US-29)
-- ---------------------------------------------------------------------------
create or replace function public.build_monthly_report(p_client uuid, p_month date)
returns public.monthly_reports language plpgsql security definer set search_path = public as $$
declare
  m_start date := date_trunc('month', p_month)::date;
  m_end date := (date_trunc('month', p_month) + interval '1 month')::date;
  t_from timestamptz := m_start::timestamp at time zone 'Asia/Kolkata';
  t_to timestamptz := m_end::timestamp at time zone 'Asia/Kolkata';
  s jsonb;
  r public.monthly_reports;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;

  select jsonb_build_object(
    'month', to_char(m_start, 'YYYY-MM'),
    'visits', (select jsonb_build_object(
        'planned', count(*) filter (where status <> 'cancelled'),
        'completed', count(*) filter (where status = 'completed'),
        'missed', count(*) filter (where status = 'missed'),
        'extra', count(*) filter (where is_extra and status = 'completed'),
        'avg_minutes', round(avg(extract(epoch from (check_out_at - check_in_at)) / 60) filter (where status = 'completed'))::int)
      from public.visits where client_id = p_client and scheduled_at >= t_from and scheduled_at < t_to),
    'adherence', (select jsonb_build_object(
        'taken', count(*) filter (where mc.status = 'taken'),
        'missed', count(*) filter (where mc.status = 'missed'),
        'refused', count(*) filter (where mc.status = 'refused'),
        'percent', case when count(*) > 0 then round(100.0 * count(*) filter (where mc.status = 'taken') / count(*)) end)
      from public.medicine_checks mc join public.visits v on v.id = mc.visit_id
      where mc.client_id = p_client and v.scheduled_at >= t_from and v.scheduled_at < t_to),
    'adherence_by_medicine', coalesce((select jsonb_agg(x order by x ->> 'name') from (
        select jsonb_build_object('name', m.name,
          'percent', round(100.0 * count(*) filter (where mc.status = 'taken') / count(*))) as x
          from public.medicine_checks mc join public.medicines m on m.id = mc.medicine_id
          join public.visits v on v.id = mc.visit_id
         where mc.client_id = p_client and v.scheduled_at >= t_from and v.scheduled_at < t_to
         group by m.name) q), '[]'::jsonb),
    'vitals', (select jsonb_build_object(
        'readings', count(*),
        'bp_systolic', jsonb_build_object('avg', round(avg(bp_systolic)), 'min', min(bp_systolic), 'max', max(bp_systolic)),
        'bp_diastolic', jsonb_build_object('avg', round(avg(bp_diastolic)), 'min', min(bp_diastolic), 'max', max(bp_diastolic)),
        'pulse', jsonb_build_object('avg', round(avg(pulse)), 'min', min(pulse), 'max', max(pulse)),
        'spo2', jsonb_build_object('avg', round(avg(spo2)), 'min', min(spo2), 'max', max(spo2)),
        'blood_sugar', jsonb_build_object('avg', round(avg(blood_sugar)), 'min', min(blood_sugar), 'max', max(blood_sugar)),
        'weight_kg', jsonb_build_object('first', (array_agg(weight_kg order by recorded_at) filter (where weight_kg is not null))[1],
                                        'last', (array_agg(weight_kg order by recorded_at desc) filter (where weight_kg is not null))[1]),
        'out_of_range', count(*) filter (where cardinality(out_of_range) > 0))
      from public.vitals where client_id = p_client and recorded_at >= t_from and recorded_at < t_to),
    'alerts', coalesce((select jsonb_agg(jsonb_build_object('raised_at', raised_at, 'title', title, 'severity', severity,
                          'status', status, 'outcome', outcome) order by raised_at)
      from public.alerts where client_id = p_client and kind <> 'missed_visit' and raised_at >= t_from and raised_at < t_to), '[]'::jsonb),
    'doctor_notes', coalesce((select jsonb_agg(jsonb_build_object('at', dn.created_at, 'doctor', p.full_name,
                          'advice', dn.advice, 'prescription_change', dn.prescription_change) order by dn.created_at)
      from public.doctor_notes dn left join public.profiles p on p.id = dn.doctor_id
      where dn.client_id = p_client and dn.created_at >= t_from and dn.created_at < t_to), '[]'::jsonb),
    'nurse_summaries', coalesce((select jsonb_agg(jsonb_build_object('at', check_in_at, 'summary', nurse_summary) order by check_in_at)
      from public.visits where client_id = p_client and status = 'completed' and nullif(nurse_summary, '') is not null
        and scheduled_at >= t_from and scheduled_at < t_to), '[]'::jsonb),
    'lab_results', coalesce((select jsonb_agg(jsonb_build_object(
          'tested_on', lr.tested_on, 'title', lr.title, 'lab_name', lr.lab_name, 'abnormal', lr.abnormal_count,
          'values', coalesce((select jsonb_agg(jsonb_build_object('name', lv.test_name, 'value', lv.value, 'unit', lv.unit,
                       'ref_min', lv.ref_min, 'ref_max', lv.ref_max, 'flag', lv.flag) order by lv.position)
                     from public.lab_result_values lv where lv.lab_result_id = lr.id), '[]'::jsonb))
        order by lr.tested_on, lr.created_at)
      from public.lab_results lr
      where lr.client_id = p_client and lr.tested_on >= m_start and lr.tested_on < m_end), '[]'::jsonb)
  ) into s;

  insert into public.monthly_reports (client_id, month, summary)
  values (p_client, m_start, s)
  on conflict (client_id, month) do update set summary = excluded.summary
    where public.monthly_reports.status = 'draft'
  returning * into r;
  if r.id is null then select * into r from public.monthly_reports where client_id = p_client and month = m_start; end if;
  return r;
end $$;

-- Bug fixes from the full QA sweep (1 Dec 2026).

-- ---------------------------------------------------------------------------
-- 1. Changing an active client's visit days, visit time or plan left the old visits in place:
--    the nurse kept going on the old days (and on the new ones once the schedule was filled
--    again), at the old time. Now the regular visits from tomorrow on are cancelled and the
--    next 4 weeks are scheduled again with the new days, time and plan. One-off visits stay.
-- ---------------------------------------------------------------------------
create or replace function public.follow_primary_nurse() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tomorrow timestamptz := (((now() at time zone 'Asia/Kolkata')::date + 1)::timestamp) at time zone 'Asia/Kolkata';
begin
  if new.primary_nurse_id is distinct from old.primary_nurse_id then
    update public.visits set nurse_id = new.primary_nurse_id
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  if new.status in ('paused', 'ended') and old.status = 'active' then
    update public.visits set status = 'cancelled', cancelled_reason = 'Client ' || new.status
     where client_id = new.id and status = 'scheduled' and scheduled_at > now();
  end if;
  if new.status = 'active' and old.status = 'active'
     and (new.preferred_days is distinct from old.preferred_days
          or new.preferred_time is distinct from old.preferred_time
          or new.plan_id is distinct from old.plan_id) then
    -- "Client ..." reasons free the day again for generate_visits().
    update public.visits set status = 'cancelled', cancelled_reason = 'Client schedule changed'
     where client_id = new.id and status = 'scheduled' and not is_extra and scheduled_at >= tomorrow;
    perform public.generate_visits(new.id, 4);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. A late check-in left the "Visit not started" alert open for ever, so the dashboard kept
--    counting it. It now closes itself with the time the nurse arrived.
-- ---------------------------------------------------------------------------
create or replace function public.close_missed_visit_alert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.check_in_at is not null and old.check_in_at is null then
    update public.alerts set
      status = 'handled', handled_at = now(),
      outcome = 'The nurse checked in at ' || to_char(new.check_in_at at time zone 'Asia/Kolkata', 'HH24:MI') || ' IST.',
      acknowledged_at = coalesce(acknowledged_at, now())
     where visit_id = new.id and kind = 'missed_visit' and status <> 'handled';
  end if;
  return new;
end $$;

drop trigger if exists visits_close_missed_alert on public.visits;
create trigger visits_close_missed_alert after update of check_in_at on public.visits
  for each row execute function public.close_missed_visit_alert();

-- ---------------------------------------------------------------------------
-- 3. An invoice raised or sent after the 7th was already past its due date (due = 8th of the
--    month), so it went straight to "overdue" and the family got a reminder the next morning.
--    When an invoice is first sent, the family now gets at least 7 days to pay.
-- ---------------------------------------------------------------------------
create or replace function public.mark_invoice_sent(p_invoice uuid, p_link_id text default null, p_link_url text default null)
returns public.invoices language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.invoices set
         due_on = case when status = 'draft' then greatest(due_on, today + 7) else due_on end,
         status = 'sent',
         razorpay_payment_link_id = coalesce(p_link_id, razorpay_payment_link_id),
         razorpay_payment_link_url = coalesce(p_link_url, razorpay_payment_link_url)
   where id = p_invoice and status in ('draft', 'sent') returning * into inv;
  if inv.id is null then raise exception 'invoice not found or already paid'; end if;
  if inv.billed_to is not null then
    perform public.queue_notification(inv.billed_to, array['in_app', 'whatsapp']::public.notify_channel[],
      'Invoice ' || inv.number || ': ₹' || to_char(inv.total_inr, 'FM99,99,999.00'),
      'Due ' || to_char(inv.due_on, 'DD Mon') || '. ' || coalesce('Pay here: ' || inv.razorpay_payment_link_url, 'Open the portal to pay.'),
      inv.client_id, null, null, '/family/invoices');
  end if;
  return inv;
end $$;


-- ZELFX Nursly: database update 5 (1 Dec 2026). Safe to run more than once. Deletes nothing.
-- Invite links: the sign-in code goes to the invited email (no email box), only invited people
-- can sign in, and an invite sent to someone who already has an account is accepted when they sign in.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.


-- The full email of a pending invite, for its own invite page. Whoever has the link was sent it
-- at that address, so showing it there tells them nothing new. Nothing for a used or old link.
create or replace function public.invitation_email(p_token text) returns text
language sql stable security definer set search_path = public as $$
  select i.email from public.invitations i
   where i.token = p_token and i.status = 'pending' and i.expires_at > now() and i.email is not null
$$;
revoke all on function public.invitation_email(text) from public;
grant execute on function public.invitation_email(text) to anon, authenticated;

-- Before sending a sign-in code: is this email (or mobile) someone the care team knows?
-- True for an existing account or a pending invite. Anyone else is told to ask for an invite,
-- instead of getting an empty account.
create or replace function public.can_sign_in(p_email text default null, p_phone text default null) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when nullif(trim(p_email), '') is not null then
      exists (select 1 from public.profiles p where lower(p.email) = lower(trim(p_email)))
      or exists (select 1 from auth.users u where lower(u.email) = lower(trim(p_email)))
      or exists (select 1 from public.invitations i where lower(i.email) = lower(trim(p_email))
                   and i.status = 'pending' and i.expires_at > now())
    when public.normalize_phone(p_phone) is not null then
      exists (select 1 from public.profiles p where public.normalize_phone(p.phone) = public.normalize_phone(p_phone))
      or exists (select 1 from auth.users u where public.normalize_phone(u.phone) = public.normalize_phone(p_phone))
      or exists (select 1 from public.invitations i where public.normalize_phone(i.phone) = public.normalize_phone(p_phone)
                   and i.status = 'pending' and i.expires_at > now())
    else false
  end
$$;
revoke all on function public.can_sign_in(text, text) from public;
grant execute on function public.can_sign_in(text, text) to anon, authenticated;

-- After sign-in: accept pending invites for this person's email or mobile that were sent after
-- their account already existed (a family member invited for a second parent, or someone who
-- tried to sign in before being invited). A family invite links the client. A staff invite
-- sets the role only on an account that has never been used for anything: a family account
-- with no client linked. Returns how many invites were accepted.
create or replace function public.claim_invitations() returns int
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles;
  u auth.users;
  inv public.invitations;
  n int := 0;
begin
  if auth.uid() is null then return 0; end if;
  perform public.create_profile_for(auth.uid());
  select * into me from public.profiles where id = auth.uid();
  select * into u from auth.users where id = auth.uid();
  if me.id is null or u.id is null then return 0; end if;

  for inv in
    select * from public.invitations i
     where i.status = 'pending' and i.expires_at > now()
       and ((nullif(u.email, '') is not null and lower(i.email) = lower(u.email))
         or (nullif(u.phone, '') is not null and public.normalize_phone(i.phone) = public.normalize_phone(u.phone)))
     order by i.created_at
  loop
    if inv.role = 'family' then
      if me.role <> 'family' then continue; end if;
      if inv.client_id is not null then
        insert into public.family_links (client_id, family_member_id, is_billing_contact)
        values (inv.client_id, me.id, inv.is_billing_contact) on conflict do nothing;
      end if;
    elsif me.role <> inv.role then
      -- Never change the role of an account that is in use.
      if me.role <> 'family' or exists (select 1 from public.family_links where family_member_id = me.id) then continue; end if;
      update public.profiles set role = inv.role where id = me.id;
      me.role := inv.role;
    end if;
    update public.profiles set full_name = inv.full_name where id = me.id and coalesce(full_name, '') = '';
    update public.invitations set status = 'accepted', accepted_by = me.id, accepted_at = now() where id = inv.id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.claim_invitations() from public, anon;
grant execute on function public.claim_invitations() to authenticated;

select 'Update 5 finished.' as result;

-- A client activated (or resumed) in the morning had nothing in the nurse's app until tomorrow,
-- because the schedule always started the next day. If today is a visit day and the visit time is
-- still more than 30 minutes away, today's visit is booked too.
create or replace function public.generate_visits(p_client uuid, p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  days int[];
  d date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  first_day date;
  created int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.id is null or c.status <> 'active' or c.plan_id is null then return 0; end if;
  select * into p from public.plans where id = c.plan_id;
  days := case when cardinality(c.preferred_days) > 0 then c.preferred_days
               else public.default_visit_days(p.visits_per_week) end;
  first_day := case when ((today + c.preferred_time) at time zone 'Asia/Kolkata') > now() + interval '30 minutes'
                    then today else today + 1 end;

  for d in select generate_series(first_day, today + p_weeks * 7, interval '1 day')::date loop
    if extract(isodow from d)::int = any (days)
       and not exists (select 1 from public.visits v
                        where v.client_id = c.id and not v.is_extra
                          and (v.scheduled_at at time zone 'Asia/Kolkata')::date = d
                          and not (v.status = 'cancelled' and v.cancelled_reason like 'Client %')) then
      insert into public.visits (client_id, nurse_id, scheduled_at)
      values (c.id, c.primary_nurse_id, (d + c.preferred_time) at time zone 'Asia/Kolkata');
      created := created + 1;
    end if;
  end loop;
  return created;
end $$;

-- Close internal database functions to people who are not signed in.
-- PostgreSQL lets everyone run a new function unless told otherwise, and Supabase offers every
-- function in "public" on the internet. So background jobs and internal helpers (raise the month's
-- invoices, mark an invoice paid, build a monthly report, queue a message) could be run without
-- signing in, using only the public key that ships in the website.
-- Now: signed-out visitors can run only the few functions listed below; signed-in people only what
-- the apps call (each of those checks the person's role itself); everything else is for the server
-- and the scheduled jobs.
-- A new function must be added to one of these lists; supabase/tests/function_access_test.sql
-- fails when a function is left open by mistake.
do $$
declare
  f record;
  for_visitors text[] := array['get_invitation', 'invitation_email', 'can_sign_in', 'submit_enquiry'];
  for_signed_in text[] := array[
    -- used by the access rules on every table
    'my_role', 'is_admin', 'is_nurse_of', 'is_family_of', 'is_doctor_of', 'is_care_team_of', 'can_see_client',
    -- called by the website and the nurse app
    'acknowledge_alert', 'add_extra_visit', 'admin_set_profile_name', 'admin_update_profile', 'build_invoice',
    'build_monthly_report', 'claim_invitations', 'ensure_profile', 'generate_all_visits', 'generate_visits', 'handle_alert',
    'log_client_view', 'mark_invoice_paid', 'mark_invoice_sent', 'mark_messages_read', 'nurse_message_threads',
    'owner_dashboard', 'raise_emergency', 'resend_invitation', 'save_lab_result', 'send_monthly_report',
    'set_vital_ranges', 'submit_visit'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname::text as name, p.prosecdef as runs_as_owner
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.name = any (for_visitors) then
      execute format('grant execute on function %s to anon, authenticated', f.sig);
    elsif f.name = any (for_signed_in) or not f.runs_as_owner then
      -- Functions that run with the caller's own rights can't reach anything the caller couldn't.
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- Enquiries from the public page.
create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  phone text not null,
  place text not null,                                  -- where in Kerala the parent lives
  message text,
  source text,                                          -- utm_source of the link, e.g. "instagram"
  language text not null default 'ml',
  status text not null default 'new' check (status in ('new', 'contacted', 'customer', 'closed')),
  handled_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
create index if not exists enquiries_status on public.enquiries (status, created_at desc);

-- Only admins read or change enquiries. Visitors can't touch the table: they go through
-- submit_enquiry(), which returns nothing about what is stored.
alter table public.enquiries enable row level security;
drop policy if exists enquiries_admin on public.enquiries;
create policy enquiries_admin on public.enquiries for all using (public.is_admin()) with check (public.is_admin());
revoke all on public.enquiries from anon, authenticated;
grant select, delete, update (status, handled_by) on public.enquiries to authenticated;
grant all on public.enquiries to service_role;
drop trigger if exists enquiries_touch on public.enquiries;
create trigger enquiries_touch before update on public.enquiries
  for each row execute function public.touch_updated_at();

create or replace function public.submit_enquiry(
  p_name text, p_phone text, p_place text, p_message text default null, p_source text default null, p_language text default 'ml'
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_phone text := public.normalize_phone(p_phone);
  v_place text := trim(coalesce(p_place, ''));
begin
  if length(v_name) not between 2 and 120 then raise exception 'invalid name'; end if;
  if v_phone is null or length(v_phone) not between 8 and 15 then raise exception 'invalid phone'; end if;
  if length(v_place) not between 2 and 120 then raise exception 'invalid place'; end if;
  if length(coalesce(p_message, '')) > 1000 then raise exception 'message too long'; end if;
  -- Sending twice in ten minutes (a double tap, or going back) is the same enquiry.
  if exists (select 1 from public.enquiries where phone = '+' || v_phone and created_at > now() - interval '10 minutes') then
    return;
  end if;
  -- A flood of fake enquiries stops here instead of filling the database.
  if (select count(*) from public.enquiries where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'too many enquiries, try later';
  end if;
  insert into public.enquiries (name, phone, place, message, source, language)
  values (v_name, '+' || v_phone, v_place, nullif(trim(coalesce(p_message, '')), ''),
          nullif(left(trim(coalesce(p_source, '')), 60), ''), case when p_language = 'en' then 'en' else 'ml' end);
end $$;
revoke all on function public.submit_enquiry(text, text, text, text, text, text) from public;
grant execute on function public.submit_enquiry(text, text, text, text, text, text) to anon, authenticated, service_role;

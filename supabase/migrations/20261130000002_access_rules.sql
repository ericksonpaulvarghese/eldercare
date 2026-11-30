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

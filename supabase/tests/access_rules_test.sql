-- Access-rule tests (US-02, US-03, US-04, US-11, US-16). Runs in one transaction and rolls back.
begin;

-- Helpers -------------------------------------------------------------------
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', p_user::text, true);
end $$;

create function pg_temp.act_as_system() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

create function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

-- Fixtures: invitations first, then sign-ups (as Supabase Auth would insert them) -------
insert into public.invitations (role, full_name, phone) values
  ('admin', 'Owner', '+91 98470 00001'),
  ('nurse', 'Nurse Anu', '+919847000002'),
  ('nurse', 'Nurse Bindu', '+919847000003'),
  ('doctor', 'Dr. Thomas', '+919847000004');

insert into public.clients (id, full_name, status) values
  ('c0000000-0000-0000-0000-000000000001', 'Mary Joseph', 'draft'),
  ('c0000000-0000-0000-0000-000000000002', 'George Varghese', 'draft');

insert into public.invitations (role, full_name, email, client_id, is_billing_contact) values
  ('family', 'Son in Dubai', 'son@example.com', 'c0000000-0000-0000-0000-000000000001', true);

-- Supabase stores phones without "+".
insert into auth.users (id, phone, email) values
  ('a0000000-0000-0000-0000-000000000001', '919847000001', null),
  ('a0000000-0000-0000-0000-000000000002', '919847000002', null),
  ('a0000000-0000-0000-0000-000000000003', '919847000003', null),
  ('a0000000-0000-0000-0000-000000000004', '919847000004', null),
  ('a0000000-0000-0000-0000-000000000005', null, 'SON@example.com'),
  ('a0000000-0000-0000-0000-000000000006', '971500000000', null);  -- stranger, no invite

select pg_temp.expect((select role from public.profiles where id = 'a0000000-0000-0000-0000-000000000001') = 'admin',
  'invited phone becomes admin even with different formatting');
select pg_temp.expect((select role from public.profiles where id = 'a0000000-0000-0000-0000-000000000006') = 'family',
  'uninvited sign-up gets the family role with no links');
select pg_temp.expect(exists (select 1 from public.family_links where family_member_id = 'a0000000-0000-0000-0000-000000000005'
  and client_id = 'c0000000-0000-0000-0000-000000000001' and is_billing_contact),
  'family invite links the member to the client as billing contact');
select pg_temp.expect((select count(*) from public.invitations where status = 'accepted') = 5, 'invitations marked accepted');

update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000002'
 where id = 'c0000000-0000-0000-0000-000000000001';
update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000003'
 where id = 'c0000000-0000-0000-0000-000000000002';
insert into public.client_doctors values ('c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000004');
insert into public.visits (id, client_id, nurse_id, scheduled_at) values
  ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', now()),
  ('d0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', now());

-- US-04: active needs consent ----------------------------------------------------
do $$ begin
  update public.clients set status = 'active' where id = 'c0000000-0000-0000-0000-000000000001';
  raise exception 'FAILED: client activated without consent';
exception when check_violation then raise notice 'ok - client cannot be activated without consent form';
end $$;

-- US-02: who sees what -----------------------------------------------------------
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) from public.clients) = 2, 'admin sees all clients');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
select pg_temp.expect((select count(*) from public.clients) = 1, 'nurse sees only assigned client');
select pg_temp.expect((select full_name from public.clients) = 'Mary Joseph', 'nurse sees the right client');
select pg_temp.expect((select count(*) from public.visits) = 1, 'nurse sees only own client visits');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select pg_temp.expect((select count(*) from public.clients) = 1, 'family sees only linked parent');
select pg_temp.expect((select count(*) from public.invitations) = 0, 'family cannot read invitations');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000006');
select pg_temp.expect((select count(*) from public.clients) = 0, 'stranger sees no clients');
select pg_temp.expect((select count(*) from public.profiles) = 1, 'stranger sees only own profile');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000004');
select pg_temp.expect((select count(*) from public.clients) = 1, 'doctor sees consulted client only');

-- Family cannot write clinical data
select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
do $$ begin
  insert into public.vitals (client_id, pulse) values ('c0000000-0000-0000-0000-000000000001', 80);
  raise exception 'FAILED: family inserted vitals';
exception when insufficient_privilege then raise notice 'ok - family cannot record vitals';
end $$;

-- Users cannot promote themselves
do $$ begin
  update public.profiles set role = 'admin' where id = auth.uid();
  raise exception 'FAILED: user changed own role';
exception when insufficient_privilege then raise notice 'ok - users cannot change their own role';
end $$;
update public.profiles set timezone = 'Asia/Dubai' where id = auth.uid();
select pg_temp.expect((select timezone from public.profiles where id = auth.uid()) = 'Asia/Dubai',
  'users can set their own time zone (US-05)');

-- Nurse cannot record for another nurse's client, but can for own
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
do $$ begin
  insert into public.vitals (client_id, pulse) values ('c0000000-0000-0000-0000-000000000002', 80);
  raise exception 'FAILED: nurse recorded vitals for unassigned client';
exception when insufficient_privilege then raise notice 'ok - nurse cannot record for unassigned client';
end $$;
insert into public.vitals (client_id, visit_id, pulse, recorded_by)
values ('c0000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001', 78, auth.uid());
select pg_temp.expect((select count(*) from public.vitals) = 1, 'nurse records vitals for own client');

-- US-11: nurse checks in; far check-in needs a reason; cannot reschedule
update public.visits set status = 'in_progress', check_in_at = now(), check_in_distance_m = 50
 where id = 'd0000000-0000-0000-0000-000000000001';
select pg_temp.expect((select status from public.visits where id = 'd0000000-0000-0000-0000-000000000001') = 'in_progress',
  'nurse can check in to own visit');
do $$ begin
  update public.visits set check_in_distance_m = 450 where id = 'd0000000-0000-0000-0000-000000000001';
  raise exception 'FAILED: far check-in without reason';
exception when check_violation then raise notice 'ok - check-in over 200 m needs a reason';
end $$;
do $$ begin
  update public.visits set scheduled_at = now() + interval '1 day' where id = 'd0000000-0000-0000-0000-000000000001';
  raise exception 'FAILED: nurse rescheduled';
exception when raise_exception then raise notice 'ok - nurse cannot reschedule a visit';
end $$;

-- US-02: audit log
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
select public.log_client_view('c0000000-0000-0000-0000-000000000001');
do $$ begin
  perform public.log_client_view('c0000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: logged view of unassigned client';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - cannot view unassigned client record';
end $$;
select pg_temp.expect((select count(*) from public.audit_log) = 0, 'nurse cannot read the audit log');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select pg_temp.expect(exists (select 1 from public.audit_log where action = 'view'
  and actor_id = 'a0000000-0000-0000-0000-000000000002'), 'client view written to audit log');
select pg_temp.expect(exists (select 1 from public.audit_log where entity = 'vitals' and action = 'insert'),
  'vitals insert written to audit log');

-- US-16: medicine history with reason; nurse limited to stock
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select (public.save_medicine('{"client_id":"c0000000-0000-0000-0000-000000000001","name":"Metformin","dose":"500 mg","timing":"1-0-1","current_stock":60}'::jsonb, 'Started by Dr. Thomas')).id as med_id \gset
select public.save_medicine(jsonb_build_object('id', :'med_id', 'dose', '1000 mg'), 'Sugar high');
select pg_temp.expect((select count(*) from public.medicine_changes where medicine_id = :'med_id') = 2,
  'medicine changes keep history');
select pg_temp.expect((select reason from public.medicine_changes where medicine_id = :'med_id' and change_kind = 'updated') = 'Sugar high',
  'history records the reason');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
update public.medicines set current_stock = 40 where id = :'med_id';
select pg_temp.expect((select current_stock from public.medicines where id = :'med_id') = 40, 'nurse updates stock count');
do $$ begin
  update public.medicines set dose = '2000 mg' where name = 'Metformin';
  raise exception 'FAILED: nurse changed dose';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - nurse cannot change the dose';
end $$;

-- Admin role management
select pg_temp.act_as('a0000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.admin_update_profile('a0000000-0000-0000-0000-000000000006', 'admin', true);
  raise exception 'FAILED: non-admin used admin_update_profile';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - only admins change roles';
end $$;

-- Alerts: family can acknowledge but not handle
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
insert into public.alerts (id, client_id, kind, severity, title, raised_by)
values ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'vitals', 'urgent', 'BP 190/110', auth.uid());
select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select public.acknowledge_alert('e0000000-0000-0000-0000-000000000001');
select pg_temp.expect((select status from public.alerts where id = 'e0000000-0000-0000-0000-000000000001') = 'acknowledged',
  'family can acknowledge an alert');
update public.alerts set status = 'handled' where id = 'e0000000-0000-0000-0000-000000000001';
select pg_temp.expect((select status from public.alerts where id = 'e0000000-0000-0000-0000-000000000001') = 'acknowledged',
  'family cannot mark an alert handled');

-- Storage: visit photos scoped by client folder
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
insert into storage.objects (bucket_id, name) values ('visit-photos', 'c0000000-0000-0000-0000-000000000001/v1.jpg');
do $$ begin
  insert into storage.objects (bucket_id, name) values ('visit-photos', 'c0000000-0000-0000-0000-000000000002/v1.jpg');
  raise exception 'FAILED: nurse uploaded to unassigned client folder';
exception when insufficient_privilege then raise notice 'ok - nurse uploads only to own client folders';
end $$;
select pg_temp.act_as('a0000000-0000-0000-0000-000000000006');
select pg_temp.expect((select count(*) from storage.objects) = 0, 'stranger cannot see photos');

-- US-03: admin resends an expired invite with a fresh token
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
insert into public.invitations (id, role, full_name, phone, expires_at, status)
values ('f0000000-0000-0000-0000-000000000001', 'nurse', 'Late Nurse', '+919800000009', now() - interval '1 day', 'pending');
select token as old_token from public.invitations where id = 'f0000000-0000-0000-0000-000000000001' \gset
select pg_temp.act_as_system();
select pg_temp.expect(public.expire_invitations() >= 1, 'stale invitations expire');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select public.resend_invitation('f0000000-0000-0000-0000-000000000001');
select pg_temp.expect((select status = 'pending' and token <> :'old_token' and expires_at > now() + interval '6 days'
  from public.invitations where id = 'f0000000-0000-0000-0000-000000000001'), 'resend gives a new 7-day token');
select pg_temp.act_as(null::uuid);
select pg_temp.expect((select count(*) from public.get_invitation(:'old_token')) = 0, 'old invite token no longer works');

select pg_temp.act_as_system();

-- A login made before the database existed has no profile; ensure_profile() repairs it.
insert into public.invitations (role, full_name, email) values ('doctor', 'Late Doctor', 'late@example.com');
alter table auth.users disable trigger on_auth_user_created;
insert into auth.users (id, email) values ('a0000000-0000-0000-0000-0000000000ee', 'Late@Example.com');
alter table auth.users enable trigger on_auth_user_created;
select pg_temp.expect(not exists (select 1 from public.profiles where id = 'a0000000-0000-0000-0000-0000000000ee'), 'stuck login has no profile');
select pg_temp.act_as('a0000000-0000-0000-0000-0000000000ee');
select public.ensure_profile();
select pg_temp.expect((select role from public.profiles where id = auth.uid()) = 'doctor', 'ensure_profile creates it from the invitation');
select public.ensure_profile();
select pg_temp.act_as_system();
select pg_temp.expect((select status from public.invitations where email = 'late@example.com') = 'accepted', 'invitation accepted once');
rollback;

-- Alerts, escalation, emergency, doctor handling and messages (US-20, 21, 22, 26, 28).
begin;

create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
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

insert into public.invitations (role, full_name, phone) values
  ('admin', 'Owner', '+919800000001'), ('nurse', 'Nurse Anu', '+919800000002'), ('doctor', 'Dr. Thomas', '+919800000004');
insert into public.clients (id, full_name, status, consent_document_path, primary_nurse_id)
values ('c0000000-0000-0000-0000-000000000001', 'Mary Joseph', 'draft', null, null);
insert into public.invitations (role, full_name, phone, client_id) values ('family', 'Son', '+971500000005', 'c0000000-0000-0000-0000-000000000001');
insert into auth.users (id, phone) values
  ('a0000000-0000-0000-0000-000000000001', '919800000001'),
  ('a0000000-0000-0000-0000-000000000002', '919800000002'),
  ('a0000000-0000-0000-0000-000000000004', '919800000004'),
  ('a0000000-0000-0000-0000-000000000005', '971500000005'),
  ('a0000000-0000-0000-0000-000000000009', '971500000009');  -- unrelated family
update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000002' where id = 'c0000000-0000-0000-0000-000000000001';
insert into public.client_doctors values ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004');
select pg_temp.expect((select timezone from public.profiles where id = 'a0000000-0000-0000-0000-000000000005') = 'Asia/Dubai',
  'a family member with a +971 number starts in Dubai time');
select pg_temp.expect((select timezone from public.profiles where id = 'a0000000-0000-0000-0000-000000000002') = 'Asia/Kolkata',
  'a Kochi nurse stays in India time');

-- Watch alert: admin + family, not doctor
insert into public.alerts (id, client_id, kind, severity, title) values
  ('e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'vitals', 'watch', 'Vitals outside normal range');
select pg_temp.expect((select count(distinct recipient_id) from public.notifications where alert_id = 'e0000000-0000-0000-0000-000000000001') = 2,
  'watch alert notifies admin and family only');
select pg_temp.expect(exists (select 1 from public.notifications where alert_id = 'e0000000-0000-0000-0000-000000000001'
  and recipient_id = 'a0000000-0000-0000-0000-000000000005' and channel = 'whatsapp'), 'family gets WhatsApp');

-- Missed visit: family not told
insert into public.alerts (client_id, kind, severity, title) values ('c0000000-0000-0000-0000-000000000001', 'missed_visit', 'watch', 'Visit not started');
select pg_temp.expect(not exists (select 1 from public.notifications n join public.alerts a on a.id = n.alert_id
  where a.kind = 'missed_visit' and n.recipient_id = 'a0000000-0000-0000-0000-000000000005'), 'missed-visit alert is not sent to family');

-- US-21 emergency by the nurse
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
select (public.raise_emergency('c0000000-0000-0000-0000-000000000001', 9.93, 76.26)).id as emer \gset
select pg_temp.act_as_system();
select pg_temp.expect((select severity = 'urgent' and kind = 'emergency' and details like '%maps.google.com/?q=9.93,76.26%'
  from public.alerts where id = :'emer'), 'emergency is urgent with a map link');
select pg_temp.expect((select count(distinct recipient_id) from public.notifications where alert_id = :'emer') = 3,
  'emergency notifies admin, family and doctor');
select pg_temp.expect(exists (select 1 from public.notifications where alert_id = :'emer'
  and recipient_id = 'a0000000-0000-0000-0000-000000000004' and channel = 'sms'), 'doctor gets an SMS for urgent');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000009');
do $$ begin
  perform public.raise_emergency('c0000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: stranger raised emergency';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - only the care team can raise an emergency';
end $$;

-- Notifications are private
select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select pg_temp.expect((select bool_and(recipient_id = auth.uid()) from public.notifications), 'users see only their own notifications');
update public.notifications set read_at = now() where alert_id = :'emer';
select pg_temp.expect((select count(*) from public.notifications where alert_id = :'emer' and read_at is not null) > 0,
  'users can mark their notifications read');
do $$ begin
  update public.notifications set status = 'failed' where recipient_id = auth.uid();
  raise exception 'FAILED: user changed status';
exception when insufficient_privilege then raise notice 'ok - users cannot change delivery status';
end $$;

-- Escalation after 15 minutes
select pg_temp.act_as_system();
update public.alerts set raised_at = now() - interval '20 minutes' where id = :'emer';
select pg_temp.expect(public.escalate_alerts() = 1, 'unacknowledged urgent alert escalates');
select pg_temp.expect(exists (select 1 from public.notifications where alert_id = :'emer' and channel = 'call'
  and recipient_id = 'a0000000-0000-0000-0000-000000000001'), 'owner gets a phone call');
select pg_temp.expect(public.escalate_alerts() = 0, 'escalation happens once');

-- US-28 doctor handles with advice
select pg_temp.act_as('a0000000-0000-0000-0000-000000000004');
select public.handle_alert(:'emer', 'Shifted to Lakeshore hospital by ambulance', 'Check BP twice daily for a week', 'Amlodipine 5 mg');
select pg_temp.expect((select status = 'handled' and acknowledged_at is not null from public.alerts where id = :'emer'),
  'doctor marks the alert handled');
select pg_temp.expect((select advice from public.doctor_notes where alert_id = :'emer') = 'Check BP twice daily for a week',
  'doctor advice saved as a note');
select pg_temp.act_as_system();
select pg_temp.expect(exists (select 1 from public.notifications where alert_id = :'emer' and title like 'Handled:%'
  and recipient_id = 'a0000000-0000-0000-0000-000000000002'), 'nurse is told the outcome');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
do $$ begin
  perform public.handle_alert('e0000000-0000-0000-0000-000000000001', 'ok');
  raise exception 'FAILED: family handled alert';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - family cannot handle alerts';
end $$;

-- US-26 messages
insert into public.messages (client_id, sender_id, body) values ('c0000000-0000-0000-0000-000000000001', auth.uid(), 'How was Amma today?');
select pg_temp.act_as_system();
select pg_temp.expect(exists (select 1 from public.notifications where message_id is not null
  and recipient_id = 'a0000000-0000-0000-0000-000000000001'), 'family message notifies admin');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
insert into public.messages (client_id, sender_id, body) values ('c0000000-0000-0000-0000-000000000001', auth.uid(), 'She is well, BP normal.');
select public.mark_messages_read('c0000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) from public.messages where read_by_admin_at is null) = 0, 'admin marks the thread read');
select pg_temp.act_as_system();
select pg_temp.expect(exists (select 1 from public.notifications where message_id is not null and channel = 'whatsapp'
  and recipient_id = 'a0000000-0000-0000-0000-000000000005'), 'admin reply reaches family on WhatsApp');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000009');
do $$ begin
  insert into public.messages (client_id, sender_id, body) values ('c0000000-0000-0000-0000-000000000001', auth.uid(), 'hi');
  raise exception 'FAILED: stranger messaged';
exception when insufficient_privilege then raise notice 'ok - unrelated family cannot message about this client';
end $$;

rollback;

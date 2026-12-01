-- Lab results, report uploads and family questions answered by the nurse and admin.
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
  ('admin', 'Owner', '+919800000001'), ('nurse', 'Nurse Anu', '+919800000002'),
  ('nurse', 'Nurse Bindu', '+919800000003'), ('doctor', 'Dr. Thomas', '+919800000004');
insert into public.clients (id, full_name, status) values
  ('c0000000-0000-0000-0000-000000000001', 'Mary Joseph', 'draft'),
  ('c0000000-0000-0000-0000-000000000002', 'Other Client', 'draft');
insert into public.invitations (role, full_name, phone, client_id) values ('family', 'Son', '+971500000005', 'c0000000-0000-0000-0000-000000000001');
insert into auth.users (id, phone) values
  ('a0000000-0000-0000-0000-000000000001', '919800000001'),
  ('a0000000-0000-0000-0000-000000000002', '919800000002'),
  ('a0000000-0000-0000-0000-000000000003', '919800000003'),
  ('a0000000-0000-0000-0000-000000000004', '919800000004'),
  ('a0000000-0000-0000-0000-000000000005', '971500000005'),
  ('a0000000-0000-0000-0000-000000000009', '971500000009');  -- unrelated family
update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000002' where id = 'c0000000-0000-0000-0000-000000000001';
update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000003' where id = 'c0000000-0000-0000-0000-000000000002';
insert into public.client_doctors values ('c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000004');
insert into public.visits (id, client_id, nurse_id, scheduled_at, status) values
  ('b0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002', now(), 'in_progress'),
  ('b0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', now(), 'scheduled');

-- Ranges match the shared catalogue
select pg_temp.expect((select flag = 'high' and severity = 'urgent' from public.evaluate_lab_value('potassium', 6.4, null, null)),
  'potassium 6.4 is urgent');
select pg_temp.expect((select flag = 'high' and severity = 'watch' from public.evaluate_lab_value('fasting_glucose', 105, 70, 100)),
  'the lab''s printed range wins over the catalogue');
select pg_temp.expect((select flag = 'normal' from public.evaluate_lab_value(null, 3, null, null)), 'an unknown test with no range is normal');

-- Nurse uploads a blood test at the visit
insert into storage.buckets (id, name) values ('lab-reports', 'lab-reports') on conflict do nothing;
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
insert into storage.objects (bucket_id, name) values ('lab-reports', 'c0000000-0000-0000-0000-000000000001/b1/lab1/report.pdf');
select pg_temp.expect(true, 'nurse can upload a report file into the client''s folder');
do $$ begin
  insert into storage.objects (bucket_id, name) values ('lab-reports', 'c0000000-0000-0000-0000-000000000002/x.pdf');
  raise exception 'FAILED: nurse uploaded for another nurse''s client';
exception when insufficient_privilege then raise notice 'ok - nurse cannot upload for someone else''s client';
end $$;

select (public.save_lab_result(jsonb_build_object(
  'ref', 'b0000000-0000-0000-0000-000000000001:lab:1',
  'client_id', 'c0000000-0000-0000-0000-000000000001', 'visit_id', 'b0000000-0000-0000-0000-000000000001',
  'title', 'Blood test', 'lab_name', 'DDRC Kochi', 'tested_on', current_date,
  'files', jsonb_build_array(jsonb_build_object('path', 'c0000000-0000-0000-0000-000000000001/b1/lab1/report.pdf', 'name', 'report.pdf', 'mime', 'application/pdf')),
  'values', jsonb_build_array(
    jsonb_build_object('key', 'hba1c', 'value', 8.1),
    jsonb_build_object('key', 'creatinine', 'value', 1.0),
    jsonb_build_object('name', 'ESR', 'value', 40, 'unit', 'mm/hr', 'ref_max', 20))))).id as lab \gset
select pg_temp.act_as_system();
select pg_temp.expect((select abnormal_count = 2 and visit_id is not null from public.lab_results where id = :'lab'),
  'two values out of range (HbA1c high, ESR above the printed range)');
select pg_temp.expect((select string_agg(test_name || ':' || flag || ':' || coalesce(unit, ''), ',' order by position)
  from public.lab_result_values where lab_result_id = :'lab') = 'HbA1c:high:%,Creatinine:normal:mg/dL,ESR:high:mm/hr',
  'names and units come from the catalogue when not typed');
select pg_temp.expect((select count(*) = 1 from public.alerts where kind = 'lab_result' and severity = 'watch'
  and details like '%HbA1c 8.1%' and details like '%ESR 40%'), 'one watch alert lists the abnormal values');
select pg_temp.expect(exists (select 1 from public.notifications n join public.alerts a on a.id = n.alert_id
  where a.kind = 'lab_result' and n.recipient_id = 'a0000000-0000-0000-0000-000000000005'), 'family is told about the abnormal result');

-- Sending again (offline resend) changes nothing
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
select pg_temp.expect((public.save_lab_result(jsonb_build_object('ref', 'b0000000-0000-0000-0000-000000000001:lab:1',
  'client_id', 'c0000000-0000-0000-0000-000000000001', 'title', 'x', 'tested_on', current_date))).id = :'lab', 'resend returns the same result');
select pg_temp.act_as_system();
select pg_temp.expect((select count(*) from public.lab_results) = 1 and (select count(*) from public.alerts where kind = 'lab_result') = 1,
  'resend adds no rows or alerts');

-- Urgent value alerts the doctor
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select (public.save_lab_result(jsonb_build_object('client_id', 'c0000000-0000-0000-0000-000000000001',
  'title', 'Electrolytes', 'tested_on', current_date, 'values', jsonb_build_array(jsonb_build_object('key', 'potassium', 'value', 6.4))))).id as lab2 \gset
select pg_temp.act_as_system();
select pg_temp.expect(exists (select 1 from public.notifications n join public.alerts a on a.id = n.alert_id
  where a.kind = 'lab_result' and a.severity = 'urgent' and n.recipient_id = 'a0000000-0000-0000-0000-000000000004'),
  'urgent lab value alerts the doctor');

-- Guard rails
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.save_lab_result(jsonb_build_object('client_id', 'c0000000-0000-0000-0000-000000000001',
    'title', 'Bad', 'tested_on', current_date, 'files', jsonb_build_array(jsonb_build_object('path', 'c0000000-0000-0000-0000-000000000002/x.pdf'))));
  raise exception 'FAILED: file from another client accepted';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - files must be in the client''s own folder';
end $$;
do $$ begin
  perform public.save_lab_result(jsonb_build_object('client_id', 'c0000000-0000-0000-0000-000000000001', 'title', 'Empty', 'tested_on', current_date));
  raise exception 'FAILED: empty result accepted';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - a result needs a file or a value';
end $$;
do $$ begin
  insert into public.lab_results (client_id, title, tested_on) values ('c0000000-0000-0000-0000-000000000001', 'direct', current_date);
  raise exception 'FAILED: direct insert';
exception when insufficient_privilege then raise notice 'ok - results are only saved through save_lab_result';
end $$;

select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
do $$ begin
  perform public.save_lab_result(jsonb_build_object('client_id', 'c0000000-0000-0000-0000-000000000001',
    'title', 'Family', 'tested_on', current_date, 'values', '[{"key":"hba1c","value":6}]'::jsonb));
  raise exception 'FAILED: family saved a result';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - family cannot add results';
end $$;
select pg_temp.expect((select count(*) from public.lab_results) = 2 and (select count(*) from public.lab_result_values) = 4
  and (select count(*) from public.lab_result_files) = 1, 'family sees results, values and files');
select pg_temp.expect((select count(*) from storage.objects where bucket_id = 'lab-reports') = 1, 'family can open the report file');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000009');
select pg_temp.expect((select count(*) from public.lab_results) = 0 and (select count(*) from storage.objects where bucket_id = 'lab-reports') = 0,
  'unrelated family sees no results or files');
select pg_temp.act_as('a0000000-0000-0000-0000-000000000003');
select pg_temp.expect((select count(*) from public.lab_results) = 0, 'another nurse''s client results stay hidden');

-- Family asks about the result; nurse and admin are told; nurse replies
select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
insert into public.messages (client_id, sender_id, body, lab_result_id)
values ('c0000000-0000-0000-0000-000000000001', auth.uid(), 'Is the HbA1c worrying?', :'lab');
do $$ begin
  insert into public.messages (client_id, sender_id, body, visit_id)
  values ('c0000000-0000-0000-0000-000000000001', auth.uid(), 'wrong visit', 'b0000000-0000-0000-0000-000000000002');
  raise exception 'FAILED: question about another client''s visit';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - a question can only be about this client''s visit';
end $$;
select pg_temp.act_as_system();
select pg_temp.expect(exists (select 1 from public.notifications where message_id is not null
  and recipient_id = 'a0000000-0000-0000-0000-000000000002' and title like '%about lab result: Blood test%'
  and link = '/nurse/messages?client=c0000000-0000-0000-0000-000000000001'), 'the client''s nurse is told about the question');
select pg_temp.expect(exists (select 1 from public.notifications where message_id is not null
  and recipient_id = 'a0000000-0000-0000-0000-000000000001'), 'admin is told too');
select pg_temp.expect(not exists (select 1 from public.notifications where message_id is not null
  and recipient_id = 'a0000000-0000-0000-0000-000000000003'), 'other nurses are not told');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
select pg_temp.expect((select unread = 1 and full_name = 'Mary Joseph' from public.nurse_message_threads()), 'nurse sees one unread question');
select pg_temp.expect((select count(*) = 1 from public.nurse_message_threads()), 'nurse lists only their own clients');
insert into public.messages (client_id, sender_id, body) values ('c0000000-0000-0000-0000-000000000001', auth.uid(), 'It is a bit high. Doctor will review.');
select public.mark_messages_read('c0000000-0000-0000-0000-000000000001');
select pg_temp.expect((select unread = 0 from public.nurse_message_threads()), 'opening the thread marks it read for the nurse');
select pg_temp.act_as_system();
select pg_temp.expect((select count(*) from public.messages where read_by_admin_at is null) = 2, 'admin still sees them as new');
select pg_temp.expect(exists (select 1 from public.notifications where message_id is not null and channel = 'whatsapp'
  and recipient_id = 'a0000000-0000-0000-0000-000000000005' and body like 'It is a bit high%'), 'nurse reply reaches family');

-- Monthly report lists the month's lab results
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select (public.build_monthly_report('c0000000-0000-0000-0000-000000000001', current_date)).summary as s \gset
select pg_temp.expect(jsonb_array_length((:'s'::jsonb) -> 'lab_results') = 2, 'report has both lab results');
select pg_temp.expect((select bool_or((x ->> 'title') = 'Blood test' and (x ->> 'abnormal')::int = 2
  and jsonb_array_length(x -> 'values') = 3) from jsonb_array_elements((:'s'::jsonb) -> 'lab_results') x), 'report shows values and flags');

-- Admin can delete a result
delete from public.lab_results where id = :'lab2';
select pg_temp.expect((select count(*) from public.lab_results) = 1, 'admin can delete a wrong result');

rollback;

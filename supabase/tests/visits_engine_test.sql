-- Visits engine tests (US-08, 11, 12, 14, 15, 17, 18, 20).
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

-- Ranges parity with packages/shared (DEFAULT_VITAL_RANGES): spot checks
select pg_temp.expect((select count(*) from public.evaluate_vitals('{"bp_systolic":128,"bp_diastolic":82,"pulse":76,"spo2":97}')) = 0,
  'normal vitals raise nothing');
select pg_temp.expect((select severity from public.evaluate_vitals('{"bp_systolic":160}')) = 'watch', 'BP 160 is watch');
select pg_temp.expect((select severity from public.evaluate_vitals('{"spo2":88}')) = 'urgent', 'SpO2 88 is urgent');
select pg_temp.expect((select count(*) from public.evaluate_vitals('{"blood_sugar":182}')) = 0, 'random sugar 182 is fine');
select pg_temp.expect((select severity from public.evaluate_vitals('{"blood_sugar":182,"blood_sugar_fasting":true}')) = 'watch', 'fasting sugar 182 is watch');
select pg_temp.expect((select count(*) from public.evaluate_vitals('{"blood_sugar":230}', '{"blood_sugar":{"max":250}}')) = 0,
  'custom range overrides default');
select pg_temp.expect((select direction from public.evaluate_vitals('{"temperature_c":34.5}')) = 'low', 'low temperature flagged low');

-- Fixtures
insert into public.invitations (role, full_name, phone) values
  ('admin', 'Owner', '+919800000001'), ('nurse', 'Nurse Anu', '+919800000002'), ('nurse', 'Nurse Bindu', '+919800000003');
insert into auth.users (id, phone) values
  ('a0000000-0000-0000-0000-000000000001', '919800000001'),
  ('a0000000-0000-0000-0000-000000000002', '919800000002'),
  ('a0000000-0000-0000-0000-000000000003', '919800000003');
insert into public.clients (id, full_name, status, consent_document_path, plan_id, primary_nurse_id, preferred_days, preferred_time)
select 'c0000000-0000-0000-0000-000000000001', 'Mary Joseph', 'active', 'x/consent.pdf', p.id,
       'a0000000-0000-0000-0000-000000000002', '{1,4}', '09:30'
  from public.plans p where p.visits_per_week = 2;
insert into public.clients (id, full_name, status, consent_document_path, plan_id, primary_nurse_id)
select 'c0000000-0000-0000-0000-000000000002', 'George', 'active', 'x/consent.pdf', p.id, 'a0000000-0000-0000-0000-000000000003'
  from public.plans p where p.visits_per_week = 3;

-- US-08 schedule
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.generate_visits('c0000000-0000-0000-0000-000000000001');
  raise exception 'FAILED: nurse generated schedule';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - only admins generate schedules';
end $$;

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select pg_temp.expect(public.generate_visits('c0000000-0000-0000-0000-000000000001') = 8, '2 visits/week for 4 weeks = 8 visits');
select pg_temp.expect(public.generate_visits('c0000000-0000-0000-0000-000000000001') = 0, 'running again creates no duplicates');
select pg_temp.expect((select bool_and(extract(isodow from scheduled_at at time zone 'Asia/Kolkata') in (1, 4)
                              and to_char(scheduled_at at time zone 'Asia/Kolkata', 'HH24:MI') = '09:30')
                         from public.visits where client_id = 'c0000000-0000-0000-0000-000000000001'),
  'visits fall on preferred days at 09:30 IST');
select pg_temp.expect(public.generate_all_visits() = 12, 'client without preferred days gets 3/week spread (12)');
select pg_temp.expect((select bool_and(nurse_id = 'a0000000-0000-0000-0000-000000000002') from public.visits
                        where client_id = 'c0000000-0000-0000-0000-000000000001'), 'visits go to the primary nurse');

-- Nurse change moves future visits
update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000003' where id = 'c0000000-0000-0000-0000-000000000001';
select pg_temp.expect((select bool_and(nurse_id = 'a0000000-0000-0000-0000-000000000003') from public.visits
                        where client_id = 'c0000000-0000-0000-0000-000000000001'), 'changing nurse moves future visits');
update public.clients set primary_nurse_id = 'a0000000-0000-0000-0000-000000000002' where id = 'c0000000-0000-0000-0000-000000000001';

-- One-off visit today for submission tests
select (public.add_extra_visit('c0000000-0000-0000-0000-000000000001', now() - interval '10 minutes')).id as vid \gset
select (public.save_medicine('{"client_id":"c0000000-0000-0000-0000-000000000001","name":"Metformin","dose":"500 mg","timing":"1-0-1","doses_per_day":2,"current_stock":60}'::jsonb)).id as med \gset

-- US-11/12/17/18 submission by the nurse
select pg_temp.act_as('a0000000-0000-0000-0000-000000000003');
do $$ begin
  perform public.submit_visit(jsonb_build_object('visit_id',
    (select id from public.visits where is_extra and client_id = 'c0000000-0000-0000-0000-000000000001' limit 1)));
  raise exception 'FAILED: other nurse submitted';
exception when raise_exception then
  if sqlerrm like 'FAILED%' then raise; end if;
  raise notice 'ok - another nurse cannot submit this visit';
end $$;

select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
select public.submit_visit(jsonb_build_object(
  'visit_id', :'vid',
  'check_in', jsonb_build_object('lat', 9.93, 'lng', 76.26, 'distance_m', 40),
  'vitals', jsonb_build_object('ref', 'phone-1-vitals', 'bp_systolic', 185, 'bp_diastolic', 100, 'pulse', 80, 'spo2', 96),
  'medicines', jsonb_build_array(jsonb_build_object('medicine_id', :'med', 'status', 'taken', 'remaining_count', 10)),
  'notes', 'Ate well. Mild knee pain.'
)) as r1 \gset
select pg_temp.expect((:'r1'::jsonb ->> 'status') = 'in_progress', 'check-in without check-out leaves visit in progress');
select pg_temp.expect((select severity from public.alerts where visit_id = :'vid' and kind = 'vitals') = 'urgent',
  'BP 185 raises an urgent vitals alert');
select pg_temp.expect((select out_of_range from public.vitals where client_ref = 'phone-1-vitals') @> '{bp_systolic,bp_diastolic}',
  'vitals row records which values were flagged');
select pg_temp.expect((select current_stock from public.medicines where id = :'med') = 10, 'stock count updated');
select pg_temp.expect(exists (select 1 from public.alerts where kind = 'low_stock' and details like 'Metformin: about 5 day%'),
  '10 tablets at 2/day raises a low-stock alert');

-- Offline retry: same payload again plus check-out; nothing duplicated
select public.submit_visit(jsonb_build_object(
  'visit_id', :'vid',
  'check_in', jsonb_build_object('lat', 1, 'lng', 1, 'distance_m', 999, 'reason', 'x'),
  'vitals', jsonb_build_object('ref', 'phone-1-vitals', 'bp_systolic', 185),
  'medicines', jsonb_build_array(jsonb_build_object('medicine_id', :'med', 'status', 'taken', 'remaining_count', 10)),
  'check_out', jsonb_build_object('at', now()),
  'nurse_summary', 'Stable'
)) as r2 \gset
select pg_temp.expect((:'r2'::jsonb ->> 'status') = 'completed', 'check-out completes the visit');
select pg_temp.expect((select count(*) from public.vitals where visit_id = :'vid') = 1, 'retry does not duplicate vitals');
select pg_temp.expect((select count(*) from public.alerts where visit_id = :'vid') = 2, 'retry does not duplicate alerts');
select pg_temp.expect((select check_in_distance_m from public.visits where id = :'vid') = 40, 'retry does not move the check-in');
select pg_temp.expect((select count(*) from public.medicine_checks where visit_id = :'vid') = 1, 'one adherence row per medicine');

-- Far check-in without reason is rejected
select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select (public.add_extra_visit('c0000000-0000-0000-0000-000000000001', now())).id as vid2 \gset
select pg_temp.act_as('a0000000-0000-0000-0000-000000000002');
do $$ begin
  perform public.submit_visit(jsonb_build_object('visit_id', (select id from public.visits where is_extra and check_in_at is null limit 1),
                                                 'check_in', jsonb_build_object('distance_m', 450)));
  raise exception 'FAILED: far check-in accepted';
exception when check_violation then raise notice 'ok - check-in over 200 m without a reason is rejected';
end $$;

-- US-15 missed visits
select pg_temp.act_as_system();
insert into public.visits (id, client_id, nurse_id, scheduled_at) values
  ('d0000000-0000-0000-0000-000000000009', 'c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', now() - interval '2 hours'),
  ('d0000000-0000-0000-0000-000000000010', 'c0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000003', now() - interval '2 days');
select * from public.check_missed_visits() \gset
select pg_temp.expect(:alerts_raised >= 2, 'late visits raise missed-visit alerts');
select pg_temp.expect((select status from public.visits where id = 'd0000000-0000-0000-0000-000000000010') = 'missed',
  'visit from an earlier day is marked missed');
select * from public.check_missed_visits() \gset
select pg_temp.expect(:alerts_raised = 0, 'missed-visit alert is raised only once');

-- Pausing a client cancels future visits
update public.clients set status = 'paused' where id = 'c0000000-0000-0000-0000-000000000002';
select pg_temp.expect(not exists (select 1 from public.visits where client_id = 'c0000000-0000-0000-0000-000000000002'
                                   and status = 'scheduled' and scheduled_at > now()), 'pausing cancels future visits');

-- Activating again schedules the paused days again
update public.clients set status = 'active' where id = 'c0000000-0000-0000-0000-000000000002';
select pg_temp.expect(public.generate_visits('c0000000-0000-0000-0000-000000000002', 4) > 0, 're-activating after a pause schedules visits again');

rollback;

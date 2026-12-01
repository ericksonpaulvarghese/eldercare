-- A client activated in the morning gets today's visit if the visit time is still ahead.
begin;

create function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

insert into auth.users (id, phone) values ('a0000000-0000-0000-0000-000000000002', '919800000002');
insert into public.profiles (id, role, full_name) values ('a0000000-0000-0000-0000-000000000002', 'nurse', 'Anu')
  on conflict (id) do update set role = 'nurse';

-- Every day is a visit day, so "today" is always one of them.
insert into public.clients (id, full_name, status, consent_document_path, plan_id, primary_nurse_id, preferred_days, preferred_time)
select v.id, v.name, 'active', 'x/consent.pdf', p.id, 'a0000000-0000-0000-0000-000000000002', '{1,2,3,4,5,6,7}', v.t
  from public.plans p,
       (values ('c0000000-0000-0000-0000-0000000000a1'::uuid, 'Later today', ((now() at time zone 'Asia/Kolkata') + interval '2 hours')::time),
               ('c0000000-0000-0000-0000-0000000000a2'::uuid, 'Already passed', ((now() at time zone 'Asia/Kolkata') - interval '1 hour')::time)) v(id, name, t)
 where p.visits_per_week = 3;

select public.generate_visits(id, 1) from public.clients where id in ('c0000000-0000-0000-0000-0000000000a1', 'c0000000-0000-0000-0000-0000000000a2');

create function pg_temp.today_visits(p uuid) returns bigint language sql as $$
  select count(*) from public.visits where client_id = p and status = 'scheduled'
     and (scheduled_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date
$$;

-- Near midnight "two hours from now" is tomorrow, so only check that case before 21:30 IST.
select pg_temp.expect(
  (now() at time zone 'Asia/Kolkata')::time > '21:30' or pg_temp.today_visits('c0000000-0000-0000-0000-0000000000a1') = 1,
  'a visit time still ahead today is booked for today');
select pg_temp.expect(pg_temp.today_visits('c0000000-0000-0000-0000-0000000000a2') = 0,
  'a visit time that has passed is not booked for today');
select pg_temp.expect((select count(*) from public.visits where client_id = 'c0000000-0000-0000-0000-0000000000a2'
     and scheduled_at > now()) >= 6, 'the rest of the week is booked as usual');
-- Running it again books nothing twice.
select pg_temp.expect(public.generate_visits('c0000000-0000-0000-0000-0000000000a1', 1) = 0, 'filling the schedule again adds nothing');

rollback;

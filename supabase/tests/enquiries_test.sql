-- Enquiries: anyone can send one, only admins can read them.
begin;
create function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('role', case when p_user is null then 'anon' else 'authenticated' end, true);
end $$;
create function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;
create function pg_temp.refused(p_sql text, p_msg text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then raise notice 'ok - % (%)', p_msg, sqlerrm; return;
  end;
  raise exception 'FAILED: %', p_msg;
end $$;

insert into public.invitations (role, full_name, phone) values ('admin', 'Owner', '+919800000001');
insert into auth.users (id, phone) values
  ('a0000000-0000-0000-0000-000000000001', '919800000001'), ('a0000000-0000-0000-0000-000000000005', '971500000004');

select pg_temp.act_as(null);
select public.submit_enquiry(' Rahul ', '+971 50 000 0009', 'Thrissur', '', 'instagram', 'en');
select public.submit_enquiry('Rahul', '+971500000009', 'Thrissur');
select pg_temp.refused('select public.submit_enquiry('''', ''+971500000009'', ''Thrissur'')', 'a name is needed');
select pg_temp.refused('select public.submit_enquiry(''Rahul'', ''123'', ''Thrissur'')', 'a real phone number is needed');
select pg_temp.refused('select * from public.enquiries', 'a visitor cannot read enquiries');
select pg_temp.refused('insert into public.enquiries (name, phone, place) values (''a'', ''b'', ''c'')', 'a visitor cannot write to the table directly');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000005');
select pg_temp.expect((select count(*) from public.enquiries) = 0, 'a signed-in person who is not an admin sees none');

select pg_temp.act_as('a0000000-0000-0000-0000-000000000001');
select pg_temp.expect((select count(*) from public.enquiries) = 1, 'sending twice makes one enquiry');
select pg_temp.expect((select name = 'Rahul' and phone = '+971500000009' and message is null and source = 'instagram' and status = 'new'
                         from public.enquiries), 'the admin sees it, cleaned up');
update public.enquiries set status = 'contacted';
select pg_temp.expect((select status from public.enquiries) = 'contacted', 'the admin can mark it contacted');
rollback;

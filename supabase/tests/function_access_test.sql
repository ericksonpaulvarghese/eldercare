-- Who may run which database function. Supabase puts every function in "public" on the internet.
begin;

create function pg_temp.expect(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

create temp view fn as
  select p.proname::text as name, p.prosecdef as runs_as_owner,
         has_function_privilege('anon', p.oid, 'execute') as visitor,
         has_function_privilege('authenticated', p.oid, 'execute') as signed_in,
         has_function_privilege('service_role', p.oid, 'execute') as server
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
     and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');

do $$
declare open_to_all text;
begin
  select string_agg(name, ', ') into open_to_all from fn
   where visitor and name not in ('get_invitation', 'invitation_email', 'can_sign_in', 'submit_enquiry');
  if open_to_all is not null then
    raise exception 'FAILED: these functions can be run without signing in: %. Revoke them from public and anon.', open_to_all;
  end if;
end $$;

select pg_temp.expect((select visitor from fn where name = 'get_invitation'), 'the invite page still works before sign-in');
select pg_temp.expect(not exists (select 1 from fn where signed_in and name in
  ('queue_notification', 'create_profile_for', 'run_month_start', 'invoice_reminders',
   'check_missed_visits', 'escalate_alerts', 'expire_invitations')),
  'background jobs and the message queue are closed to signed-in people too');
select pg_temp.expect((select count(*) from fn where signed_in and name in
  ('my_role', 'is_admin', 'can_see_client', 'path_client_id', 'save_medicine', 'submit_visit', 'save_lab_result', 'owner_dashboard')) = 8,
  'the apps can still run what they need');
select pg_temp.expect((select server from fn where name = 'mark_invoice_paid'), 'the payment webhook can still mark an invoice paid');

-- The real thing: a signed-out caller is refused.
set local role anon;
do $$
begin
  perform public.run_month_start();
  raise exception 'FAILED: a visitor could raise invoices';
exception when insufficient_privilege then raise notice 'ok - a visitor cannot raise invoices';
end $$;
do $$
begin
  perform public.build_monthly_report('00000000-0000-0000-0000-0000000000c1', current_date);
  raise exception 'FAILED: a visitor could read a health report';
exception when insufficient_privilege then raise notice 'ok - a visitor cannot read a health report';
end $$;
reset role;

rollback;

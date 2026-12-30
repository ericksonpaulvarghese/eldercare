-- ZELFX Nursly: database update 7 (30 Dec 2026). Safe to run more than once. Deletes nothing.
-- Security fix: internal functions can no longer be run by people who are not signed in.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.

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

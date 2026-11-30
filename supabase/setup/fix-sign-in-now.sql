-- ZELFX Evergreen: FIX SIGN-IN (run once). Safe to run again. Deletes nothing.
-- 1) Change YOUR@EMAIL.COM below to the email you sign in with.  2) Click Run.

-- Part 1: let the app read its tables (new Supabase projects don't allow this by default).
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

-- Part 2: make your email the admin.
do $$
declare
  my_email text := 'YOUR@EMAIL.COM';
  uid uuid;
begin
  -- Make sure an admin invitation exists for this email (used if you haven't signed in yet).
  if not exists (select 1 from public.invitations where lower(email) = lower(my_email) and role = 'admin') then
    insert into public.invitations (role, full_name, email) values ('admin', 'Owner', my_email);
  end if;
  update public.invitations set status = 'pending', expires_at = now() + interval '7 days'
   where lower(email) = lower(my_email) and role = 'admin' and status <> 'accepted';

  -- If you have already signed in once, fix your profile directly.
  select id into uid from auth.users where lower(email) = lower(my_email) limit 1;
  if uid is not null then
    perform public.create_profile_for(uid);
    update public.profiles set role = 'admin', is_active = true where id = uid;
    update public.invitations set status = 'accepted', accepted_by = uid, accepted_at = now()
     where lower(email) = lower(my_email) and role = 'admin';
    raise notice 'Done: % is now the admin. Sign in again.', my_email;
  else
    raise notice 'Done: % will become the admin the first time you sign in.', my_email;
  end if;
end $$;

select p.email, p.role, p.is_active from public.profiles p where p.role = 'admin';

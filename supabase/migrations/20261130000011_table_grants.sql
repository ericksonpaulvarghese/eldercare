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

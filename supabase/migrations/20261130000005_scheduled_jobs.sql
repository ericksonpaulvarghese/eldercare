-- Scheduled jobs (Supabase pg_cron). Skipped where pg_cron isn't available (plain Postgres tests).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    -- US-15: missed visits, every 10 minutes.
    perform cron.schedule('check-missed-visits', '*/10 * * * *', 'select public.check_missed_visits()');
    -- US-08: keep 4 weeks of visits scheduled. 00:30 IST = 19:00 UTC.
    perform cron.schedule('generate-visits', '0 19 * * *', 'select public.generate_all_visits(4)');
    -- US-03: expire old invitations.
    perform cron.schedule('expire-invitations', '15 19 * * *', 'select public.expire_invitations()');
  else
    raise notice 'pg_cron not available; scheduled jobs not created';
  end if;
end $$;

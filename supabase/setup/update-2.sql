-- ZELFX Evergreen: database update 2 (30 Nov 2026). Safe to run more than once. Deletes nothing.
-- Open Supabase > SQL Editor > New query, paste all of this, click Run.

-- Lets the admin fill in the name of someone who signed in before they were invited
-- (their account was created without a name).
create or replace function public.admin_set_profile_name(p_id uuid, p_full_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not allowed'; end if;
  update public.profiles set full_name = left(trim(p_full_name), 120) where id = p_id and trim(p_full_name) <> '';
end $$;
revoke all on function public.admin_set_profile_name(uuid, text) from public, anon;
grant execute on function public.admin_set_profile_name(uuid, text) to authenticated;

-- Re-activating a paused client scheduled no visits: the visits cancelled by the pause still
-- "took" those days. Days whose visit was cancelled because the client was paused/ended are free again.
create or replace function public.generate_visits(p_client uuid, p_weeks int default 4)
returns int language plpgsql security definer set search_path = public as $$
declare
  c public.clients;
  p public.plans;
  days int[];
  d date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  created int := 0;
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'not allowed'; end if;
  select * into c from public.clients where id = p_client;
  if c.id is null or c.status <> 'active' or c.plan_id is null then return 0; end if;
  select * into p from public.plans where id = c.plan_id;
  days := case when cardinality(c.preferred_days) > 0 then c.preferred_days
               else public.default_visit_days(p.visits_per_week) end;

  for d in select generate_series(today + 1, today + p_weeks * 7, interval '1 day')::date loop
    if extract(isodow from d)::int = any (days)
       and not exists (select 1 from public.visits v
                        where v.client_id = c.id and not v.is_extra
                          and (v.scheduled_at at time zone 'Asia/Kolkata')::date = d
                          and not (v.status = 'cancelled' and v.cancelled_reason like 'Client %')) then
      insert into public.visits (client_id, nurse_id, scheduled_at)
      values (c.id, c.primary_nurse_id, (d + c.preferred_time) at time zone 'Asia/Kolkata');
      created := created + 1;
    end if;
  end loop;
  return created;
end $$;

select 'Update 2 applied.' as result;
